import { type Db, serviceClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { fromDbError, handle, HttpError, json, requestId, requireMethod } from "../_shared/http.ts";
import { timingSafeEqual } from "../_shared/crypto.ts";
import { applicationObjectPaths } from "../_shared/storage.ts";

// Called daily by pg_cron (retention_dispatch). One listing drives both sides: the objects of the listed
// applications go first, through the Storage API, then retention_apply() gets exactly those ids. If any listing
// or removal fails, nothing is applied: the rows stay, so the next run finds the same applications and retries.
const CHUNK_SIZE = 100;

export type RetentionCounts = { drafts: number; rejected: number; ips: number; notifications: number; requests: number; skipped: number };
export type DueFile = { application_id: string; path: string | null };

export type RetentionDeps = BaseDeps & {
  // test hooks; default to the real RPCs and Storage calls
  dueFiles?: () => Promise<DueFile[]>;
  listObjects?: (appId: string) => Promise<string[]>;
  removeObjects?: (paths: string[]) => Promise<{ error: { message: string } | null }>;
  apply?: (applicationIds: string[]) => Promise<RetentionCounts>;
};

async function dueFiles(svc: Db): Promise<DueFile[]> {
  const { data, error } = await svc.rpc("retention_due_files");
  if (error) throw fromDbError(error);
  return data ?? [];
}

async function apply(svc: Db, applicationIds: string[]): Promise<RetentionCounts> {
  const { data, error } = await svc.rpc("retention_apply", { p_application_ids: applicationIds });
  if (error) throw fromDbError(error);
  return data as RetentionCounts;
}

function cleanupFailed(req: Request, step: string, message: string): HttpError {
  console.error("retention: storage cleanup failed", { request_id: requestId(req), step, message });
  return new HttpError(500, "STORAGE_CLEANUP_FAILED");
}

export function makeHandler(deps: RetentionDeps) {
  return handle(async (req) => {
    requireMethod(req, "POST");
    if (!timingSafeEqual(req.headers.get("Authorization") ?? "", `Bearer ${deps.serviceKey}`)) {
      throw new HttpError(401, "UNAUTHENTICATED");
    }
    const svc = serviceClient(deps);
    const listObjects = deps.listObjects ?? ((appId: string) => applicationObjectPaths(svc, appId));
    const removeObjects = deps.removeObjects ?? ((paths: string[]) => svc.storage.from("evidence").remove(paths));

    const due = await (deps.dueFiles ?? (() => dueFiles(svc)))();
    const ids = [...new Set(due.map((r) => r.application_id))];
    // version paths plus everything under each application's prefix (uploads never finalised)
    const paths = new Set(due.flatMap((r) => (r.path ? [r.path] : [])));
    for (const id of ids) {
      try {
        for (const p of await listObjects(id)) paths.add(p);
      } catch (e) {
        throw cleanupFailed(req, "list", (e as Error).message);
      }
    }

    const all = [...paths];
    for (let i = 0; i < all.length; i += CHUNK_SIZE) {
      const { error } = await removeObjects(all.slice(i, i + CHUNK_SIZE));
      if (error) throw cleanupFailed(req, "remove", error.message);
    }

    return json(await (deps.apply ?? ((applicationIds: string[]) => apply(svc, applicationIds)))(ids));
  });
}
