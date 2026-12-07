import i18n from './i18n';
import { requestPath } from './requests';
import { supabase } from './supabase';

export interface StaffNotification { id: string; type: string; payload: Record<string, unknown>; created_at: string; read_at: string | null }

export async function loadNotifications(): Promise<StaffNotification[]> {
  const { data, error } = await supabase.from('notifications').select('id, type, payload, created_at, read_at')
    .order('created_at', { ascending: false }).limit(30);
  if (error) throw error;
  return (data ?? []) as StaffNotification[];
}

export async function unreadCount(userId: string): Promise<number> {
  const { count, error } = await supabase.from('notifications').select('id', { count: 'exact', head: true })
    .eq('user_id', userId).is('read_at', null);
  if (error) throw error;
  return count ?? 0;
}

export async function markRead(id: string): Promise<void> {
  const { error } = await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id).is('read_at', null);
  if (error) throw error;
}

const PAYMENT_TYPES = ['refund_failed', 'refund_after_decision'];

export function notificationLink(n: StaffNotification): string | null {
  if (PAYMENT_TYPES.includes(n.type) && typeof n.payload.payment_id === 'string') {
    return `/admin/payments?open=${encodeURIComponent(n.payload.payment_id)}`;
  }
  if (n.type === 'request_new' && typeof n.payload.request_id === 'string') return requestPath(n.payload.request_id);
  const id = n.payload.application_id;
  return typeof id === 'string' ? `/case/${id}` : null;
}

export function notificationText(n: StaffNotification): string {
  const t = i18n.t.bind(i18n);
  const number = String(n.payload.application_number ?? '');
  if (n.type === 'case_assigned') return t('notifications.case_assigned', { number });
  if (n.type === 'committee_review') return t('notifications.committee_review', { number });
  if (n.type === 'refund_failed') return t('notifications.refund_failed', { number });
  if (n.type === 'refund_after_decision') return t('notifications.refund_after_decision', { number });
  if (n.type === 'status_changed') return t('notifications.status_changed', { status: t(`status.${String(n.payload.to)}`) });
  if (n.type === 'message_received') return t('notifications.message_received');
  return t('notifications.generic');
}
