import type { Database, Json } from '@shared/database.types';
import { callFunction } from '../functions';
import { supabase } from '../supabase';
import { uploadImage } from './images';
import { triggerSiteRebuild } from './siteRebuild';
import { clampPage, isIsoDate } from './query';

export type RecordStatus = Database['public']['Enums']['record_status'];
export const RECORD_STATUSES: RecordStatus[] = ['verified', 'active', 'updated', 'superseded', 'cancelled'];
export const RECORDS_PAGE_SIZE = 50;

export interface RecordRow {
  id: string; recordId: string; applicationId: string; applicationNumber: string | null; title: unknown; holderName: string;
  countryCode: string | null; categoryName: unknown; recordDate: string | null; status: RecordStatus; statusChangedAt: string;
  registeredAt: string; certificateNumber: string | null; certificateHasPdf: boolean; published: boolean;
}

export interface RecordQuery {
  status: RecordStatus | null; published: boolean | null; country: string; category: string; q: string; from: string; to: string; page: number; open: string | null;
}

const TEXT_KEYS = ['country', 'category', 'q', 'from', 'to'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isStatus = (v: string | null): v is RecordStatus => (RECORD_STATUSES as string[]).includes(v ?? '');

export function parseRecordQuery(sp: URLSearchParams): RecordQuery {
  const status = sp.get('status');
  const text = Object.fromEntries(TEXT_KEYS.map((k) => [k, sp.get(k)?.trim() ?? ''])) as Record<(typeof TEXT_KEYS)[number], string>;
  const date = (v: string) => (isIsoDate(v) ? v : '');
  // a hand-edited category or open id that is not a uuid would make the RPC fail with an error screen
  const open = sp.get('open') ?? '';
  const published = sp.get('published');
  return {
    status: isStatus(status) ? status : null, published: published === 'true' ? true : published === 'false' ? false : null, ...text, from: date(text.from), to: date(text.to),
    category: UUID.test(text.category) ? text.category : '', page: clampPage(sp.get('page')), open: UUID.test(open) ? open : null,
  };
}

export function toRecordSearch(q: RecordQuery): URLSearchParams {
  const sp = new URLSearchParams();
  if (q.status) sp.set('status', q.status);
  if (q.published !== null) sp.set('published', String(q.published));
  for (const k of TEXT_KEYS) if (q[k]) sp.set(k, q[k]);
  if (q.page > 1) sp.set('page', String(q.page));
  if (q.open) sp.set('open', q.open);
  return sp;
}

export function toRecordFilter(q: RecordQuery): Record<string, unknown> {
  const f: Record<string, unknown> = {};
  if (q.status) f.status = [q.status];
  if (q.published !== null) f.published = q.published;
  for (const k of TEXT_KEYS) if (q[k]) f[k] = q[k];
  return f;
}

type RpcRow = Database['public']['Functions']['records_list']['Returns'][number];

function toRow(r: RpcRow): RecordRow {
  return {
    id: r.id, recordId: r.record_id, applicationId: r.application_id, applicationNumber: r.application_number, title: r.public_title,
    holderName: r.holder_name, countryCode: r.country_code, categoryName: r.category_name, recordDate: r.record_date, status: r.status,
    statusChangedAt: r.status_changed_at, registeredAt: r.registered_at, certificateNumber: r.certificate_number,
    certificateHasPdf: r.certificate_has_pdf, published: r.published,
  };
}

export async function loadRecords(q: RecordQuery): Promise<{ rows: RecordRow[]; total: number }> {
  const { data, error } = await supabase.rpc('records_list', {
    p_filter: toRecordFilter(q) as Json, p_limit: RECORDS_PAGE_SIZE, p_offset: (q.page - 1) * RECORDS_PAGE_SIZE,
  });
  if (error) throw error;
  const list = data ?? [];
  return { rows: list.map(toRow), total: Number(list[0]?.total_count ?? 0) };
}

export async function loadRecord(id: string): Promise<RecordRow | null> {
  const { data, error } = await supabase.rpc('records_list', { p_filter: { id }, p_limit: 1, p_offset: 0 });
  if (error) throw error;
  return data?.[0] ? toRow(data[0]) : null;
}

// ── record card ─────────────────────────────────────────────────────────────

export interface RecordCertificate {
  id: string; certificateNumber: string; issuedAt: string; revokedAt: string | null; revokeReason: 'reissued' | 'cancelled' | null;
  revokedByName: string | null; replacedByNumber: string | null; hasPdf: boolean;
}
export interface RecordHistoryEntry { changedAt: string; changedByName: string | null; snapshot: Record<string, unknown> }
export interface RecordDetail {
  id: string; recordId: string; applicationId: string; applicationNumber: string | null; status: RecordStatus; statusReason: string | null;
  statusChangedAt: string; holderName: string; title: Record<string, string>; summary: Record<string, string>; recordDate: string | null;
  location: string | null; result: string | null; countryCode: string | null; categoryName: unknown; registeredAt: string;
  certificates: RecordCertificate[]; history: RecordHistoryEntry[];
  published: boolean; photoPath: string | null; dateText: string | null;
}

const asText = (v: unknown): Record<string, string> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, string>) : {});

export async function loadRecordDetail(id: string): Promise<RecordDetail> {
  const { data, error } = await supabase.rpc('record_detail', { p_record: id });
  if (error) throw error;
  const d = data as {
    record: Record<string, unknown>; application_number: string | null;
    certificates: Record<string, unknown>[]; history: { changed_at: string; changed_by_name: string | null; snapshot: Record<string, unknown> }[];
  };
  const r = d.record;
  const cat = r.category_id ? await supabase.from('record_categories').select('name').eq('id', String(r.category_id)).maybeSingle() : null;
  return {
    id: String(r.id), recordId: String(r.record_id), applicationId: String(r.application_id), applicationNumber: d.application_number,
    status: r.status as RecordStatus, statusReason: (r.status_reason as string | null) ?? null, statusChangedAt: String(r.status_changed_at),
    holderName: String(r.holder_name), title: asText(r.public_title), summary: asText(r.public_summary),
    recordDate: (r.record_date as string | null) ?? null, location: (r.location as string | null) ?? null, result: (r.result as string | null) ?? null,
    countryCode: (r.country_code as string | null) ?? null, categoryName: cat?.data?.name ?? null, registeredAt: String(r.registered_at),
    certificates: d.certificates.map((c) => ({
      id: String(c.id), certificateNumber: String(c.certificate_number), issuedAt: String(c.issued_at), revokedAt: (c.revoked_at as string | null) ?? null,
      revokeReason: (c.revoke_reason as RecordCertificate['revokeReason']) ?? null, revokedByName: (c.revoked_by_name as string | null) ?? null,
      replacedByNumber: (c.replaced_by_number as string | null) ?? null, hasPdf: c.has_pdf === true,
    })),
    published: r.published !== false, photoPath: (r.photo_path as string | null) ?? null, dateText: (r.date_text as string | null) ?? null,
    history: d.history.map((h) => ({ changedAt: h.changed_at, changedByName: h.changed_by_name?.trim() || null, snapshot: h.snapshot })),
  };
}

export interface RecordForm {
  holderName: string; titleEn: string; titleRu: string; recordDate: string; location: string; result: string;
}

export function toForm(d: Pick<RecordDetail, 'holderName' | 'title' | 'recordDate' | 'location' | 'result'>): RecordForm {
  return {
    holderName: d.holderName, titleEn: d.title.en ?? '', titleRu: d.title.ru ?? '', recordDate: d.recordDate ?? '',
    location: d.location ?? '', result: d.result ?? '',
  };
}

export type RecordChanges = Partial<{
  holder_name: string; public_title: { en: string; ru: string }; record_date: string; location: string; result: string;
}>;

/** Only the fields that differ (trimmed); a language object is sent whole, an emptied language as "". */
export function changedFields(before: RecordForm, after: RecordForm): RecordChanges {
  const tr = (s: string) => s.trim();
  const out: RecordChanges = {};
  if (tr(after.holderName) !== tr(before.holderName)) out.holder_name = tr(after.holderName);
  if (tr(after.titleEn) !== tr(before.titleEn) || tr(after.titleRu) !== tr(before.titleRu)) {
    out.public_title = { en: tr(after.titleEn), ru: tr(after.titleRu) };
  }
  if (after.recordDate !== before.recordDate) out.record_date = after.recordDate;
  if (tr(after.location) !== tr(before.location)) out.location = tr(after.location);
  if (tr(after.result) !== tr(before.result)) out.result = tr(after.result);
  return out;
}

const HISTORY_FIELDS = ['holder_name', 'public_title', 'public_summary', 'record_date', 'location', 'result', 'status', 'status_reason'];

/** Each history snapshot is the state before a change; compare it with the next newer state. */
export function historyChanges(d: RecordDetail): { changedAt: string; changedByName: string | null; changes: { field: string; before: unknown; after: unknown }[] }[] {
  const current: Record<string, unknown> = {
    holder_name: d.holderName, public_title: d.title, public_summary: d.summary, record_date: d.recordDate, location: d.location,
    result: d.result, status: d.status, status_reason: d.statusReason,
  };
  return d.history.map((h, i) => {
    const newer = i === 0 ? current : d.history[i - 1].snapshot;
    const changes = HISTORY_FIELDS
      .filter((f) => f in h.snapshot && JSON.stringify(h.snapshot[f] ?? null) !== JSON.stringify(newer[f] ?? null))
      .map((field) => ({ field, before: h.snapshot[field], after: newer[field] }));
    return { changedAt: h.changedAt, changedByName: h.changedByName, changes };
  });
}

export interface UpdateResult { record_id: string; certificate_number: string; previous_certificate_number: string | null; pdf: 'ok' | 'failed' }

export async function updateRecord(id: string, changes: RecordChanges, reason: string): Promise<UpdateResult> {
  const out = await callFunction<UpdateResult>('record-manage', { body: { action: 'update', record: id, changes, reason: reason.trim() } });
  await triggerSiteRebuild();
  return out;
}

export async function cancelRecord(id: string, reason: string): Promise<void> {
  await callFunction('record-manage', { body: { action: 'cancel', record: id, reason: reason.trim() } });
  await triggerSiteRebuild();
}

export async function regeneratePdf(id: string): Promise<void> {
  await callFunction('record-manage', { body: { action: 'regenerate', record: id } });
}

/** A short-lived link to the current certificate PDF (the app's endpoint). Sent with the staff session:
 *  without the holder's registry consent only the holder and staff get the PDF. */
export async function certificateDownloadUrl(recordId: string): Promise<string> {
  const out = await callFunction<{ url: string }>('certificate-url', { method: 'GET', query: { record_id: recordId } });
  return out.url;
}

/** Characters, not UTF-16 units: the database counts the same way. */
export const reasonLength = (s: string): number => [...s.trim()].length;

// ── publishing, photo and date text, new records ────────────────────────────

export async function setRecordPublished(id: string, published: boolean, reason: string): Promise<void> {
  await callFunction('record-manage', { body: { action: 'set_published', record: id, published, reason: reason.trim() } });
  await triggerSiteRebuild();
}

export interface PresentationForm { photoPath: string | null; dateText: string | null; summaryEn: string; summaryRu: string }
export type PresentationChanges = Partial<{ photo_path: string | null; date_text: string | null; public_summary: { en: string; ru: string } }>;

export function toPresentation(d: Pick<RecordDetail, 'photoPath' | 'dateText' | 'summary'>): PresentationForm {
  return { photoPath: d.photoPath, dateText: d.dateText, summaryEn: d.summary.en ?? '', summaryRu: d.summary.ru ?? '' };
}

/**
 * What differs among the fields that are not on the certificate, so they do not reissue it. An emptied photo or
 * date text is sent as null; a summary is sent whole, an emptied language as "".
 */
export function presentationChanges(before: PresentationForm, after: PresentationForm): PresentationChanges {
  const norm = (v: string | null) => v?.trim() || null;
  const out: PresentationChanges = {};
  if (norm(after.photoPath) !== norm(before.photoPath)) out.photo_path = norm(after.photoPath);
  if (norm(after.dateText) !== norm(before.dateText)) out.date_text = norm(after.dateText);
  if (after.summaryEn.trim() !== before.summaryEn.trim() || after.summaryRu.trim() !== before.summaryRu.trim()) {
    out.public_summary = { en: after.summaryEn.trim(), ru: after.summaryRu.trim() };
  }
  return out;
}

export async function setRecordPresentation(id: string, changes: PresentationChanges, reason: string): Promise<void> {
  await callFunction('record-manage', { body: { action: 'set_presentation', record: id, changes, reason: reason.trim() } });
  await triggerSiteRebuild();
}

export interface NewRecordInput {
  title: { en?: string; ru?: string }; holder_name: string;
  summary?: { en?: string; ru?: string }; country_code?: string; category_id?: string; location?: string; result?: string;
  record_date?: string; date_text?: string; photo_path?: string;
}
export interface CreateResult { record: string; record_id: string; certificate_number: string | null; pdf: 'ok' | 'failed' }

export async function createRecord(input: NewRecordInput): Promise<CreateResult> {
  const out = await callFunction<CreateResult>('record-manage', { body: { action: 'create', input } });
  await triggerSiteRebuild();
  return out;
}

export const uploadRecordPhoto = (file: File): Promise<string> => uploadImage('record-photos', file);
