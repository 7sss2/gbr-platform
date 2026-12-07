import { requireUser } from "../_shared/auth.ts";
import { serviceClient, userClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { fromDbError, handle, HttpError, json, requireMethod } from "../_shared/http.ts";
import { enforceRateLimit } from "../_shared/ratelimit.ts";

export interface SiteRebuildDeps extends BaseDeps {
  /** The site repository as owner/name; empty = not configured. */
  siteRepo: string;
  /** Token with Actions write on the site repository only; empty = not configured. */
  dispatchToken: string;
  fetch?: typeof fetch;
}

const DISPATCH_TIMEOUT_MS = 10_000;
const DEPLOY_WORKFLOW = "deploy.yml";
const DEPLOY_BRANCH = "main";
const LIMIT_PER_HOUR = 30;

export function makeHandler(deps: SiteRebuildDeps) {
  const doFetch = deps.fetch ?? fetch;
  return handle(async (req) => {
    requireMethod(req, "POST");
    const caller = await requireUser(deps, req);
    // has_role requires aal2, so a super admin without MFA is refused too
    const { data: isAdmin, error: roleError } = await userClient(deps, req).rpc("has_role", { r: "super_admin" });
    if (roleError) throw fromDbError(roleError);
    if (isAdmin !== true) throw new HttpError(403, "FORBIDDEN");
    await enforceRateLimit(serviceClient(deps), `site-rebuild:${caller.id}`, LIMIT_PER_HOUR, 3600);
    if (!deps.siteRepo || !deps.dispatchToken) throw new HttpError(503, "SITE_HOOK_NOT_CONFIGURED");
    let res: Response;
    try {
      res = await doFetch(`https://api.github.com/repos/${deps.siteRepo}/actions/workflows/${DEPLOY_WORKFLOW}/dispatches`, {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${deps.dispatchToken}`,
          "Content-Type": "application/json",
          "User-Agent": "gbr-site-rebuild",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        body: JSON.stringify({ ref: DEPLOY_BRANCH }),
        signal: AbortSignal.timeout(DISPATCH_TIMEOUT_MS),
      });
    } catch (e) {
      console.error("site rebuild dispatch unreachable", e instanceof Error ? e.message : "unknown");
      throw new HttpError(502, "SITE_HOOK_FAILED");
    }
    // a failed cancel must not turn a delivered dispatch into a 502
    await res.body?.cancel().catch(() => {});
    if (!res.ok) {
      console.error("site rebuild dispatch answered", res.status);
      throw new HttpError(502, "SITE_HOOK_FAILED");
    }
    // GitHub answers 204: a build is queued, the site itself is not updated yet
    return json({ ok: true });
  });
}
