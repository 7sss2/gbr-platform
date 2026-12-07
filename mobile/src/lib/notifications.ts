import { requestStatusLabel } from './requestStatus';
import type { RequestStatus } from './requests';
import i18n from './i18n';
import type { StaffKind } from './staff/roles';
import { supabase } from './supabase';

export interface AppNotification { id: string; type: string; payload: Record<string, unknown>; created_at: string; read_at: string | null }

export async function loadNotifications(): Promise<AppNotification[]> {
  const { data, error } = await supabase.from('notifications').select('id, type, payload, created_at, read_at')
    .order('created_at', { ascending: false }).limit(100);
  if (error) throw error;
  return (data ?? []) as AppNotification[];
}

export async function unreadNotificationCount(userId: string): Promise<number> {
  const { count } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('user_id', userId).is('read_at', null);
  return count ?? 0;
}

export async function markNotificationsRead(userId: string): Promise<void> {
  await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('user_id', userId).is('read_at', null);
}

export type NotificationTarget =
  | { pathname: '/staff/request/[id]'; params: { id: string } }
  | { pathname: '/(tabs)/cabinet'; params?: undefined };

/** Where tapping a notification leads: the applicant lands in the cabinet ("my requests"), the admin on the request itself. */
export function notificationTarget(n: AppNotification, staff: StaffKind | null = null): NotificationTarget | null {
  if (n.type === 'request_received' || n.type === 'request_status_changed') return { pathname: '/(tabs)/cabinet' };
  if (n.type === 'request_new') {
    const requestId = n.payload.request_id;
    return staff && typeof requestId === 'string' ? { pathname: '/staff/request/[id]', params: { id: requestId } } : null;
  }
  return null;
}

export function notificationText(n: AppNotification): string {
  const t = i18n.t.bind(i18n);
  if (n.type === 'request_received') return t('notifications.request_received');
  if (n.type === 'request_new') return t('notifications.request_new');
  if (n.type === 'request_status_changed') {
    return t('notifications.request_status_changed', { status: requestStatusLabel(n.payload.to as RequestStatus) });
  }
  if (n.type === 'record_updated') return t('notifications.record_updated', { number: String(n.payload.certificate_number ?? '') });
  if (n.type === 'record_cancelled') return t('notifications.record_cancelled', { id: String(n.payload.record_id ?? '') });
  return t('notifications.generic');
}
