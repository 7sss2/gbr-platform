import { serviceClient, userClient } from "../_shared/clients.ts";
import type { Database } from "../_shared/database.types.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { clientIp, fromDbError, handle, HttpError, json, readJson, requestId, requireMethod } from "../_shared/http.ts";
import { requireUser } from "../_shared/auth.ts";
import { enforceRateLimit } from "../_shared/ratelimit.ts";
import { renderEmail, roleLabels } from "../_shared/email-templates.ts";
import type { Mailer } from "../_shared/mailer.ts";

type Role = Database["public"]["Enums"]["staff_role"];
// Staff is three people and all are admins: super_admin is the only staff role.
const ADMIN: Role = "super_admin";
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export interface StaffInviteDeps extends BaseDeps {
  mailer: Mailer;
  portalUrl: string; // origin of the web portal, no trailing slash
}

interface Body {
  email?: string;
  roles?: string[];
  locale?: string;
}

type Status = "invited" | "reinvited" | "roles_granted";

export function makeHandler(deps: StaffInviteDeps) {
  return handle(async (req) => {
    requireMethod(req, "POST");
    const caller = await requireUser(deps, req);
    const { data: isAdmin, error: roleError } = await userClient(deps, req).rpc("has_role", { r: "super_admin" });
    if (roleError) throw fromDbError(roleError);
    if (isAdmin !== true) throw new HttpError(403, "FORBIDDEN");

    const body = await readJson<Body>(req);
    const email = body.email?.trim().toLowerCase() ?? "";
    const roles = [...new Set(body.roles ?? [])];
    if (!EMAIL.test(email) || !roles.length) throw new HttpError(400, "BAD_REQUEST");
    if (!roles.every((r) => r === ADMIN)) throw new HttpError(400, "INVALID_ROLE");
    const locale = body.locale === "ru" ? "ru" : "en";

    const svc = serviceClient(deps);
    await enforceRateLimit(svc, `staff-invite:${caller.id}`, 30, 3600);
    await enforceRateLimit(svc, `staff-invite:${email}`, 5, 86400);

    const { data: found, error: findError } = await svc.rpc("auth_user_by_email", { p_email: email });
    if (findError) throw fromDbError(findError);
    const existing = found?.[0] ?? null;

    let userId: string;
    let status: Status;
    let link: string;
    if (!existing || !existing.email_confirmed_at) {
      // invite works for a new e-mail and again for an invitee who never opened the link
      const gen = await svc.auth.admin.generateLink({ type: "invite", email, options: { data: { locale } } });
      if (gen.error || !gen.data.user) throw new HttpError(500, "INTERNAL", gen.error?.message ?? "generateLink failed");
      userId = gen.data.user.id;
      status = existing ? "reinvited" : "invited";
      link = `${deps.portalUrl}/welcome?token_hash=${encodeURIComponent(gen.data.properties.hashed_token)}&type=invite`;
    } else if (!existing.has_password) {
      // opened the invite link (confirmed, signed in) but never finished /welcome: a recovery link lets them set it
      const gen = await svc.auth.admin.generateLink({ type: "recovery", email });
      if (gen.error) throw new HttpError(500, "INTERNAL", gen.error.message);
      userId = existing.id;
      status = "reinvited";
      link = `${deps.portalUrl}/welcome?token_hash=${encodeURIComponent(gen.data.properties.hashed_token)}&type=recovery`;
    } else {
      userId = existing.id;
      status = "roles_granted";
      link = deps.portalUrl;
    }

    const { data: finalRoles, error: rolesError } = await svc.rpc("staff_apply_roles", {
      p_actor: caller.id, p_user: userId, p_roles: [ADMIN], p_country: null as unknown as string, p_add_only: true, // SQL accepts null; generated types mark it required
    });
    if (rolesError) throw fromDbError(rolesError);

    const { error: auditError } = await svc.rpc("log_action_as", {
      p_actor: caller.id,
      p_action: "staff_invite",
      p_entity: "staff_roles",
      p_entity_id: userId,
      p_data: { email, roles, status },
      p_ip: clientIp(req),
      p_request_id: requestId(req),
    });
    if (auditError) throw fromDbError(auditError);

    const { data: inviter } = await svc.from("profiles").select("full_name").eq("id", caller.id).maybeSingle();
    const mail = renderEmail(status === "roles_granted" ? "staff_roles_granted" : "staff_invite", locale, {
      inviter_name: inviter?.full_name?.trim() || caller.email || "GBR",
      roles: roleLabels(finalRoles ?? roles, locale),
      link,
    });
    try {
      await deps.mailer.send({ to: email, ...mail });
    } catch (e) {
      console.error("staff-invite mail failed", e);
      throw new HttpError(502, "MAIL_FAILED");
    }
    return json({ user_id: userId, status });
  });
}
