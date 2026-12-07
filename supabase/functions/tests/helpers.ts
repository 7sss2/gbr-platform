import { createClient } from "@supabase/supabase-js";
import { decodeBase32 } from "@std/encoding";
import type { BaseDeps } from "../_shared/env.ts";
import { serviceClient } from "../_shared/clients.ts";

let cached: BaseDeps | null = null;

export async function localDeps(): Promise<BaseDeps> {
  if (cached) return cached;
  const out = await new Deno.Command("supabase", { args: ["status", "-o", "env"], stdout: "piped", stderr: "null" })
    .output();
  const env: Record<string, string> = {};
  for (const line of new TextDecoder().decode(out.stdout).split("\n")) {
    const i = line.indexOf("=");
    if (i > 0) env[line.slice(0, i)] = line.slice(i + 1).replace(/^"|"$/g, "");
  }
  if (!env.API_URL || !env.ANON_KEY || !env.SERVICE_ROLE_KEY) {
    throw new Error("Local Supabase is not running: run `supabase start`");
  }
  cached = { supabaseUrl: env.API_URL, anonKey: env.ANON_KEY, serviceKey: env.SERVICE_ROLE_KEY };
  return cached;
}

const plain = { auth: { persistSession: false, autoRefreshToken: false } };

export async function createTestUser(
  d: BaseDeps,
  opts: { fullName?: string; locale?: string } = {},
): Promise<{ id: string; email: string; password: string; jwt: string }> {
  const email = `t-${crypto.randomUUID()}@test.local`;
  const password = `Pw-${crypto.randomUUID()}`;
  const admin = serviceClient(d);
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: opts.fullName ?? "Test Applicant", locale: opts.locale ?? "en" },
  });
  if (error || !data.user) throw error ?? new Error("createUser failed");
  await giveConsent(d, data.user.id);
  // Sign-up no longer copies full_name into the profile: the name is entered after consent.
  const named = await admin.from("profiles").update({ full_name: opts.fullName ?? "Test Applicant" })
    .eq("id", data.user.id);
  if (named.error) throw named.error;
  const anon = createClient(d.supabaseUrl, d.anonKey, plain);
  const signIn = await anon.auth.signInWithPassword({ email, password });
  if (signIn.error || !signIn.data.session) throw signIn.error ?? new Error("signIn failed");
  return { id: data.user.id, email, password, jwt: signIn.data.session.access_token };
}

// Active consent for the current policy version (what consent_give writes).
export async function giveConsent(
  d: BaseDeps,
  userId: string,
  purpose: "pd_processing" | "public_registry" = "pd_processing",
): Promise<void> {
  const svc = serviceClient(d);
  const { data: version, error: vErr } = await svc.rpc("current_policy_version");
  if (vErr || !version) throw vErr ?? new Error("no current policy version");
  const { error } = await svc.from("consents").insert({
    subject_kind: "user",
    user_id: userId,
    purpose,
    policy_version: version,
    granted_at: new Date().toISOString(),
  });
  if (error) throw error;
}

// Withdraws every active consent of the user (as after a withdrawal or a policy change).
export async function withdrawConsent(d: BaseDeps, userId: string): Promise<void> {
  const { error } = await serviceClient(d).from("consents").update({ withdrawn_at: new Date().toISOString() })
    .eq("user_id", userId).is("withdrawn_at", null);
  if (error) throw error;
}

// RFC 6238 TOTP (SHA-1, 6 digits, 30 s)
export async function totp(secretBase32: string, at = Date.now()): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    decodeBase32(secretBase32.replace(/=+$/, "").toUpperCase().padEnd(Math.ceil(secretBase32.length / 8) * 8, "=")),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(Math.floor(at / 30000)));
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, counter.buffer));
  const offset = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(bin % 1_000_000).padStart(6, "0");
}

// Signs in, enrolls a TOTP factor and returns an aal2 access token.
export async function signInAal2(d: BaseDeps, email: string, password: string): Promise<string> {
  const client = createClient(d.supabaseUrl, d.anonKey, plain);
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;
  const enroll = await client.auth.mfa.enroll({ factorType: "totp", friendlyName: crypto.randomUUID() });
  if (enroll.error) throw enroll.error;
  const verify = await client.auth.mfa.challengeAndVerify({
    factorId: enroll.data.id,
    code: await totp(enroll.data.totp.secret),
  });
  if (verify.error) throw verify.error;
  return verify.data.access_token;
}

export async function makeStaff(
  d: BaseDeps,
  userId: string,
  role: "super_admin",
  country: string | null = null,
): Promise<void> {
  const { error } = await serviceClient(d).from("staff_roles").insert({ user_id: userId, role, country_code: country });
  if (error) throw error;
}

export async function call(
  handler: (req: Request) => Promise<Response>,
  path: string,
  opts: { method?: string; jwt?: string; body?: unknown; query?: Record<string, string>; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const url = new URL(`http://local.test/${path}`);
  for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(opts.headers ?? {}) };
  if (opts.jwt) headers.Authorization = `Bearer ${opts.jwt}`;
  const res = await handler(
    new Request(url, {
      method: opts.method ?? "POST",
      headers,
      body: opts.body === undefined ? undefined : typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body),
    }),
  );
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : {} };
}

import type { Db } from "../_shared/clients.ts";
import type { Database } from "../_shared/database.types.ts";

export const SEED_CATEGORY = "20000000-0000-0000-0000-000000000001"; // "sport": video 1, photo 2, protocol 1, 2 witnesses

export function clientFor(d: BaseDeps, jwt: string): Db {
  return createClient<Database>(d.supabaseUrl, d.anonKey, {
    ...plain,
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
}

export async function createDraftApplication(
  d: BaseDeps,
  jwt: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  // Client-generated id and no RETURNING: can_read_application() cannot see the row being inserted.
  const id = crypto.randomUUID();
  const { error } = await clientFor(d, jwt).from("applications").insert({
    id,
    category_id: SEED_CATEGORY,
    title: "Most push-ups in one hour",
    description: "Continuous push-ups counted by two judges.",
    measurement_value: 2806,
    measurement_unit: "push-ups",
    record_date: "2026-09-01",
    city: "Astana",
    country_code: "KZ",
    venue: "Barys Arena",
    ...overrides,
  });
  if (error) throw error;
  return id;
}

// Builds a case for seed category "sport" that passes every pre-check item.
export async function completeApplication(
  d: BaseDeps,
  applicant: { id: string; jwt: string },
): Promise<string> {
  const appId = await createDraftApplication(d, applicant.jwt);
  const db = clientFor(d, applicant.jwt);
  const svc = serviceClient(d);

  for (const [type, count] of [["video", 1], ["photo", 2], ["protocol", 1]] as const) {
    for (let i = 0; i < count; i++) {
      const { data: file, error } = await db.from("evidence_files")
        .insert({ application_id: appId, evidence_type: type }).select("id").single();
      if (error) throw error;
      const path = `${appId}/${file.id}/${crypto.randomUUID()}-${type}.bin`;
      const mime = type === "video" ? "video/mp4" : type === "photo" ? "image/jpeg" : "application/pdf";
      const up = await db.storage.from("evidence").upload(path, new TextEncoder().encode(path), { contentType: mime });
      if (up.error) throw up.error;
      const reg = await svc.rpc("register_evidence_version", {
        p_file: file.id,
        p_storage_path: path,
        p_file_name: `${type}.bin`,
        p_mime: mime,
        p_size: path.length,
        p_sha256: "a".repeat(64),
        p_uploaded_by: applicant.id,
      });
      if (reg.error) throw reg.error;
    }
  }

  for (const n of [1, 2]) {
    const { error } = await db.from("witnesses")
      .insert({ application_id: appId, full_name: `Witness ${n}`, email: `w${n}-${crypto.randomUUID()}@test.local` });
    if (error) throw error;
  }

  const { data: rules } = await svc.from("rule_versions").select("id")
    .not("published_at", "is", null).order("published_at", { ascending: false }).limit(1).single();
  const now = new Date().toISOString();
  const upd = await db.from("applications")
    .update({ rules_version_id: rules!.id, rules_accepted_at: now, declaration_accepted_at: now }).eq("id", appId);
  if (upd.error) throw upd.error;

  const pay = await svc.from("payments").insert({
    application_id: appId,
    amount: 15000,
    currency: "USD",
    status: "paid",
    stripe_session_id: `cs_test_${crypto.randomUUID()}`,
  });
  if (pay.error) throw pay.error;
  return appId;
}

import { ensureCertificatePdf, type CertificateRow, type RecordRow } from "../_shared/certificate-issue.ts";
import { generateKeyPair } from "../_shared/certificate.ts";

// A complete case moved to `under_review` the way precheck does it (service role = system actor).
export async function underReviewApplication(
  d: BaseDeps,
  applicant: { id: string; jwt: string },
): Promise<string> {
  const appId = await completeApplication(d, applicant);
  const svc = serviceClient(d);
  for (const to of ["submitted", "pre_check", "under_review"] as const) {
    const { error } = await svc.rpc("transition_application", { p_app: appId, p_to: to, p_reason: "test" });
    if (error) throw error;
  }
  return appId;
}

export async function superAdmin(d: BaseDeps): Promise<{ id: string; jwt: string }> {
  const u = await createTestUser(d, { fullName: "Super Admin" });
  await makeStaff(d, u.id, "super_admin");
  return { id: u.id, jwt: await signInAal2(d, u.email, u.password) };
}

// Approves a case as the super admin and issues its record and certificate (the steps the removed `decide`
// function used to run), then returns the published record.
// registryConsent (default true): the holder agreed to show their name in the public registry.
export async function certifiedRecord(d: BaseDeps, opts: { fullName?: string; registryConsent?: boolean } = {}) {
  const applicant = await createTestUser(d, { fullName: opts.fullName ?? "Test Holder" });
  if (opts.registryConsent ?? true) await giveConsent(d, applicant.id, "public_registry");
  const appId = await underReviewApplication(d, applicant);
  const admin = await superAdmin(d);
  const keys = await generateKeyPair();
  const adminDb = clientFor(d, admin.jwt);
  const svc = serviceClient(d);
  const approve = await adminDb.rpc("transition_application", { p_app: appId, p_to: "approved", p_reason: "meets all criteria" });
  if (approve.error) throw approve.error;
  const created = await svc.rpc("create_record", { p_app: appId });
  if (created.error) throw created.error;
  const rec = created.data as RecordRow;
  const issued = await svc.rpc("issue_certificate", { p_record_pk: rec.id });
  if (issued.error) throw issued.error;
  const cert = issued.data as CertificateRow;
  await ensureCertificatePdf({ ...d, signingKey: keys.privateKey, linkBase: "https://gbr.example" }, svc, rec, cert);
  const done = await svc.rpc("transition_application", { p_app: appId, p_to: "certified", p_reason: "certificate issued" });
  if (done.error) throw done.error;
  return {
    appId,
    recordId: String(rec.record_id),
    certificateNumber: String(cert.certificate_number),
    applicant,
    keys,
  };
}

// Unique valid IPv6 address from the documentation range 2001:db8::/32 (keeps rate-limit buckets unique per test)
export function randomIp(): string {
  const group = () => Math.floor(Math.random() * 0x10000).toString(16);
  return `2001:db8:${group()}:${group()}:${group()}:${group()}:${group()}:${group()}`;
}
