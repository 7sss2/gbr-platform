import type { Database } from '@shared/database.types';
import { supabase } from '../supabase';
import { clampPage, isIsoDate } from './query';

export const AUDIT_PAGE_SIZE = 50;

export interface AuditEntry {
  id: number; createdAt: string; actorId: string | null; actorName: string | null; actorEmail: string | null; action: string;
  entity: string; entityId: string | null; oldValue: Record<string, unknown> | null; newValue: Record<string, unknown> | null;
  reason: string | null; ip: string | null;
}

export interface AuditQuery { entity: string; entityId: string; actor: string; action: string; from: string; to: string; page: number }

// URL name ↔ query field ↔ RPC filter key
const KEYS = [
  ['entity', 'entity', 'entity'], ['entity_id', 'entityId', 'entity_id'], ['actor', 'actor', 'actor'],
  ['action', 'action', 'action'], ['from', 'from', 'from'], ['to', 'to', 'to'],
] as const;

export function parseAuditQuery(sp: URLSearchParams): AuditQuery {
  const q = { entity: '', entityId: '', actor: '', action: '', from: '', to: '', page: clampPage(sp.get('page')) };
  for (const [url, field] of KEYS) q[field] = sp.get(url)?.trim() ?? '';
  return { ...q, from: isIsoDate(q.from) ? q.from : '', to: isIsoDate(q.to) ? q.to : '' };
}

export function toAuditSearch(q: AuditQuery): URLSearchParams {
  const sp = new URLSearchParams();
  for (const [url, field] of KEYS) if (q[field]) sp.set(url, q[field]);
  if (q.page > 1) sp.set('page', String(q.page));
  return sp;
}

export function toAuditFilter(q: AuditQuery): Record<string, string> {
  const f: Record<string, string> = {};
  for (const [, field, rpc] of KEYS) if (q[field]) f[rpc] = q[field];
  return f;
}

export function historyLink(entity: string, id: string): string {
  return `/admin/audit?${new URLSearchParams({ entity, entity_id: id }).toString()}`;
}

// an update always touches updated_at; inserts and deletes show it as part of the snapshot
const IGNORED_ON_UPDATE = ['updated_at'];

export function auditChanges(e: AuditEntry): { field: string; before: unknown; after: unknown }[] {
  const before = e.oldValue ?? {};
  const after = e.newValue ?? {};
  const ignored = e.oldValue && e.newValue ? IGNORED_ON_UPDATE : [];
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((k) => !ignored.includes(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k]))
    .sort()
    .map((field) => ({ field, before: before[field], after: after[field] }));
}

export function formatValue(v: unknown): string {
  if (v === undefined || v === null) return '—';
  return typeof v === 'object' ? JSON.stringify(v, null, 2) : String(v);
}

type RpcRow = Database['public']['Functions']['audit_log_list']['Returns'][number];
const asObject = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

export async function loadAudit(q: AuditQuery): Promise<{ rows: AuditEntry[]; total: number }> {
  const { data, error } = await supabase.rpc('audit_log_list', {
    p_filter: toAuditFilter(q), p_limit: AUDIT_PAGE_SIZE, p_offset: (q.page - 1) * AUDIT_PAGE_SIZE,
  });
  if (error) throw error;
  const list = (data ?? []) as RpcRow[];
  return {
    rows: list.map((r) => ({
      id: r.id, createdAt: r.created_at, actorId: r.actor_id, actorName: r.actor_name?.trim() || null, actorEmail: r.actor_email,
      action: r.action, entity: r.entity, entityId: r.entity_id, oldValue: asObject(r.old_value), newValue: asObject(r.new_value),
      reason: r.reason, ip: r.ip,
    })),
    total: Number(list[0]?.total_count ?? 0),
  };
}

export async function loadAuditEntities(): Promise<string[]> {
  const { data, error } = await supabase.rpc('audit_log_entities');
  if (error) throw error;
  return (data ?? []) as string[];
}
