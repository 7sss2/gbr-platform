import type { Database } from '../../../shared/database.types';
import { guardianRole, type RequestForm, type RequestStatus } from '../../../shared/requests';
import { supabase } from './supabase';

export type { RequestForm, RequestStatus };

type RequestRow = Database['public']['Tables']['record_requests']['Row'];

/** What an applicant sees of their own request: no staff note, no inbox bookkeeping. */
export type MyRequest = Omit<RequestRow, 'staff_note' | 'inbox_emailed_at'>;
/** The full row, for the admin. */
export type AdminRequest = RequestRow;

/** Pass to errorMessage() so RATE_LIMITED reads as the daily request limit. */
export const REQUEST_ERROR_OVERRIDES = { RATE_LIMITED: 'requests.rateLimited' } as const;

const MY_COLUMNS =
  'id, applicant_id, first_name, last_name, age, phone, email, description, guardian_name, guardian_phone, guardian_consent, status, created_at, updated_at, anonymised_at';

export async function submitRequest(f: RequestForm): Promise<{ id: string }> {
  const minor = guardianRole(f.age) !== 'none';
  const { data, error } = await supabase.rpc('submit_record_request', {
    p_first_name: f.firstName.trim(),
    p_last_name: f.lastName.trim(),
    p_age: Number(f.age.trim()),
    p_phone: f.phone.trim(),
    p_email: f.email.trim(),
    p_description: f.description.trim(),
    p_guardian_name: minor ? f.guardianName.trim() : undefined,
    p_guardian_phone: minor ? f.guardianPhone.trim() : undefined,
    p_guardian_consent: minor && f.guardianConsent,
  });
  if (error) throw error;
  return { id: data.id };
}

export async function listMyRequests(): Promise<MyRequest[]> {
  const { data, error } = await supabase.from('record_requests').select(MY_COLUMNS).order('created_at', { ascending: false });
  if (error) throw error;
  return data as MyRequest[];
}

/** Admin only (aal2): the RPC returns every column, newest first; applicants cannot read staff-only columns. */
export async function listAllRequests(status?: RequestStatus): Promise<AdminRequest[]> {
  let q = supabase.rpc('list_record_requests');
  if (status) q = q.eq('status', status);
  const { data, error } = await q;
  if (error) throw error;
  return data;
}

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
