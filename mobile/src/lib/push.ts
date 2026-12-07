import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { notificationTarget, type NotificationTarget } from './notifications';
import { useStaffKind, type StaffKind } from './staff/roles';
import { supabase } from './supabase';

export type PushResult = 'registered' | 'denied' | 'unsupported';

// Show the system banner (and keep it in the notification centre) while the app is open.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

function projectId(): string | null {
  const id = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  return typeof id === 'string' && id ? id : null;
}

/**
 * Registers this device for pushes. `prompt: false` is the silent app-start mode:
 * it only registers when permission is already granted and never shows the system dialog.
 * A permission the user already denied is not asked again.
 */
export async function registerForPush({ prompt = true }: { prompt?: boolean } = {}): Promise<PushResult> {
  const id = projectId();
  if (!Device.isDevice || !id) return 'unsupported';

  let perm = await Notifications.getPermissionsAsync();
  if (!perm.granted && prompt && perm.canAskAgain !== false && perm.status !== 'denied') {
    perm = await Notifications.requestPermissionsAsync();
  }
  if (!perm.granted) return 'denied';

  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
  const platform = Platform.OS === 'ios' ? 'ios' : 'android';
  const { error } = await supabase.rpc('register_push_token', { p_token: token, p_platform: platform });
  if (error) throw error;
  registeredToken = token;
  return 'registered';
}

/** The token this app run registered, so sign-out can remove it even if the permission was revoked since. */
let registeredToken: string | null = null;

/**
 * Removes this device's token for the signed-in user; call before sign-out so the next user of the device
 * does not get the previous user's pushes. Best effort: a failure is logged and never blocks the sign-out.
 */
export async function unregisterPush(): Promise<void> {
  try {
    const id = projectId();
    if (!Device.isDevice || !id) return;
    const token = registeredToken ?? (await Notifications.getExpoPushTokenAsync({ projectId: id })).data;
    const { error } = await supabase.from('push_tokens').delete().eq('token', token);
    if (error) throw error;
    registeredToken = null;
  } catch (e) {
    console.warn('push unregistration failed', e);
  }
}

/** Where a tapped push leads: the admin lands on the request card, the applicant in the cabinet. */
export function pushTarget(data: Record<string, unknown> | null | undefined, staff: StaffKind | null): NotificationTarget | null {
  const requestId = data?.request_id;
  if (typeof requestId !== 'string') return null;
  const type = staff ? 'request_new' : 'request_status_changed';
  return notificationTarget({ id: '', type, payload: { request_id: requestId }, created_at: '', read_at: null }, staff);
}

/** Background registration: a failure is logged, never thrown (there is no UI to show it in). */
export async function registerForPushQuietly(prompt: boolean): Promise<PushResult | null> {
  try {
    return await registerForPush({ prompt });
  } catch (e) {
    console.warn('push registration failed', e);
    return null;
  }
}

/** Registers on sign-in (asks permission once); on a restored session registers only if already allowed. */
export function usePushRegistration() {
  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (!session || (event !== 'SIGNED_IN' && event !== 'INITIAL_SESSION')) return;
      // not awaited inside the auth callback (supabase-js deadlocks on awaited calls there)
      setTimeout(() => { registerForPushQuietly(event === 'SIGNED_IN'); }, 0);
    });
    return () => sub.subscription.unsubscribe();
  }, []);
}

/** Routes a tapped push (also the one that launched the app) to the matching screen. */
export function useNotificationTaps() {
  const router = useRouter();
  const { kind, loading } = useStaffKind();
  const launchHandled = useRef(false);

  useEffect(() => {
    // no push on web: getLastNotificationResponse() throws there and takes the whole app down
    if (loading || Platform.OS === 'web') return;
    const open = (response: Notifications.NotificationResponse) => {
      const target = pushTarget(response.notification.request.content.data, kind);
      if (target) router.push(target as never);
    };
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    if (!launchHandled.current) {
      launchHandled.current = true;
      const last = Notifications.getLastNotificationResponse();
      if (last) open(last);
    }
    return () => sub.remove();
  }, [loading, kind, router]);
}
