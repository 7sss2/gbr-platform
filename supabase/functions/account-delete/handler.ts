import { type Db, serviceClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { clientIp, fromDbError, handle, HttpError, json, readJson, requestId, requireMethod } from "../_shared/http.ts";
import { requireUser } from "../_shared/auth.ts";
import { applicationObjectPaths, StorageListError } from "../_shared/storage.ts";

// Never auth.admin.deleteUser: applications, payments, records and audit rows reference auth.users
// without ON DELETE, and they are the registry's legal trail. The account is anonymised and locked instead.
const BAN_DURATION = "876000h"; // ~100 years

async function draftObjectPaths(svc: Db, appId: string): Promise<string[]> {
  try {
    return await applicationObjectPaths(svc, appId);
  } catch (e) {
    if (e instanceof StorageListError) throw new HttpError(500, "INTERNAL", e.message);
    throw e;
  }
}

function isBlockedDelete(err: { code?: string; message?: string }): boolean {
  // 23503: a payment row references the draft; IMMUTABLE_ROW: a witness already signed a statement
  return err.code === "23503" || err.message === "IMMUTABLE_ROW";
}

export type AccountDeleteDeps = BaseDeps & {
  // test hook; defaults to the real Storage call
  removeObjects?: (paths: string[]) => Promise<{ error: { message: string } | null }>;
};

export function makeHandler(deps: AccountDeleteDeps) {
  return handle(async (req) => {
    requireMethod(req, "POST");
    const user = await requireUser(deps, req);
    const { confirm } = await readJson<{ confirm?: string }>(req);
    if (confirm !== "DELETE") throw new HttpError(400, "CONFIRMATION_REQUIRED");

    const svc = serviceClient(deps);
    const { count: staffRoles, error: staffError } = await svc.from("staff_roles")
      .select("user_id", { count: "exact", head: true }).eq("user_id", user.id);
    if (staffError) throw fromDbError(staffError);
    if (staffRoles) throw new HttpError(409, "STAFF_ACCOUNT");

    // 1. drafts that were never submitted
    const { data: drafts, error: draftsError } = await svc.from("applications").select("id")
      .eq("applicant_id", user.id).eq("status", "draft").is("submitted_at", null);
    if (draftsError) throw fromDbError(draftsError);
    let deletedDrafts = 0;
    let storageCleanupFailed = 0;
    const removeObjects = deps.removeObjects ?? ((paths: string[]) => svc.storage.from("evidence").remove(paths));
    for (const draft of drafts ?? []) {
      const paths = await draftObjectPaths(svc, draft.id);
      const { error } = await svc.from("applications").delete().eq("id", draft.id);
      if (error) {
        if (isBlockedDelete(error)) continue;
        throw fromDbError(error);
      }
      deletedDrafts++;
      if (paths.length) {
        // the draft row is already gone, so a retry cannot find these objects: never fail the request here
        const { error: removeError } = await removeObjects(paths);
        if (removeError) {
          storageCleanupFailed++;
          console.error("account-delete: storage cleanup failed", { request_id: requestId(req), paths, message: removeError.message });
        }
      }
    }

    // 2. inbox and push tokens
    const { error: notesError } = await svc.from("notifications").delete().eq("user_id", user.id);
    if (notesError) throw fromDbError(notesError);
    // push tokens: no device keeps getting this account's pushes
    const { error: tokensError } = await svc.from("push_tokens").delete().eq("user_id", user.id);
    if (tokensError) throw fromDbError(tokensError);

    // 3. record requests: contacts cleared, description and status kept (spec 10)
    const { data: anonymisedRequests, error: requestsError } = await svc.rpc("anonymise_record_requests", { p_user: user.id });
    if (requestsError) throw fromDbError(requestsError);

    // 4. profile
    const { error: profileError } = await svc.from("profiles")
      .update({ full_name: null, phone: null, country_code: null, deleted_at: new Date().toISOString() })
      .eq("id", user.id);
    if (profileError) throw fromDbError(profileError);
    // every active consent ends with the account: the holder name leaves the public registry
    // and the consent log shows the withdrawal
    const { error: consentError } = await svc.from("consents").update({ withdrawn_at: new Date().toISOString() })
      .eq("user_id", user.id).is("withdrawn_at", null);
    if (consentError) throw fromDbError(consentError);

    // 5. trail (before the ban: the ban invalidates the token, so a failed audit could not be retried)
    const { count: kept, error: keptError } = await svc.from("applications")
      .select("id", { count: "exact", head: true }).eq("applicant_id", user.id);
    if (keptError) throw fromDbError(keptError);
    const { error: auditError } = await svc.rpc("log_action_as", {
      p_actor: user.id,
      p_action: "account_delete",
      p_entity: "profiles",
      p_entity_id: user.id,
      p_data: { deleted_drafts: deletedDrafts, kept_applications: kept ?? 0, anonymised_requests: anonymisedRequests ?? 0, storage_cleanup_failed: storageCleanupFailed },
      p_ip: clientIp(req),
      p_request_id: requestId(req),
    });
    if (auditError) throw fromDbError(auditError);

    // 6. auth user: unreachable e-mail, no metadata, locked, all sessions revoked
    const { error: authError } = await svc.auth.admin.updateUserById(user.id, {
      email: `deleted-${user.id}@deleted.invalid`,
      email_confirm: true,
      user_metadata: { full_name: null, locale: null },
      ban_duration: BAN_DURATION,
    });
    if (authError) throw new HttpError(500, "INTERNAL", authError.message);
    await svc.auth.admin.signOut(user.jwt, "global"); // best effort: the ban already blocks refresh

    return json({ deleted: true, deleted_drafts: deletedDrafts, kept_applications: kept ?? 0, anonymised_requests: anonymisedRequests ?? 0, storage_cleanup_failed: storageCleanupFailed });
  });
}
