import type { Database } from '@shared/database.types';
import type { RequestStatus } from '@shared/requests';
import { supabase } from './supabase';

export type { RequestStatus };
export type AdminRequest = Database['public']['Tables']['record_requests']['Row'];

/** `unseen` is never settable by hand. */
export const SETTABLE_STATUSES: readonly Exclude<RequestStatus, 'unseen'>[] = ['in_review', 'accepted', 'rejected'];

/** The page the staff inbox e-mail links to (supabase/functions/notify/handler.ts). */
export const requestPath = (id: string) => `/requests/${id}`;

/** `unseen` first, then newest first. */
export function sortRequests(list: readonly AdminRequest[]): AdminRequest[] {
  return [...list].sort((a, b) => {
    const au = a.status === 'unseen' ? 0 : 1;
    const bu = b.status === 'unseen' ? 0 : 1;
    return au - bu || b.created_at.localeCompare(a.created_at);
  });
}

/** Admin only (aal2): the RPC returns every column, newest first; applicants cannot read staff-only columns. */
export async function listAllRequests(): Promise<AdminRequest[]> {
  const { data, error } = await supabase.rpc('list_record_requests');
  if (error) throw error;
  return data;
}

/** Marks an unseen request as under review (server-side, once) and returns the full row. */
export async function openRequest(id: string): Promise<AdminRequest> {
  const { data, error } = await supabase.rpc('open_record_request', { p_id: id });
  if (error) throw error;
  return data;
}

/** `note`: omitted keeps the stored note, '' clears it, text sets it. */
export async function setRequestStatus(id: string, status: RequestStatus, note?: string): Promise<AdminRequest> {
  const args = { p_id: id, p_status: status, ...(note === undefined ? {} : { p_note: note }) };
  const { data, error } = await supabase.rpc('set_record_request_status', args);
  if (error) throw error;
  return data;
}
