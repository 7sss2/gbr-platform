import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../components/ScreenHeader';
import { ErrorText } from '../components/ui';
import { errorMessage } from '../lib/errors';
import { formatDate, useLang } from '../lib/i18n';
import { loadNotifications, markNotificationsRead, notificationTarget, notificationText, type AppNotification } from '../lib/notifications';
import { useSession } from '../lib/session';
import { useStaffKind } from '../lib/staff/roles';
import { colors, fonts, radii, edge } from '../theme';

export default function NotificationsScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const lang = useLang();
  const { session, loading } = useSession();
  const { kind } = useStaffKind();
  const [list, setList] = useState<AppNotification[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Reached signed out from a push tap or an expired session: without this the spinner never stops.
  useEffect(() => {
    if (!loading && !session) router.replace({ pathname: '/auth/sign-in', params: { returnTo: '/notifications' } });
  }, [loading, session, router]);

  useFocusEffect(useCallback(() => {
    if (!session) return;
    loadNotifications()
      .then((items) => { setList(items); return markNotificationsRead(session.user.id); })
      .catch((e) => setError(errorMessage(e)));
  }, [session]));

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 12 }}>
        <ScreenHeader title={t('notifications.title')} />
        {list === null && !error && <ActivityIndicator color={colors.navy} />}
        <ErrorText>{error}</ErrorText>
        {list?.length === 0 && <Text style={{ fontFamily: fonts.regular, fontSize: 14, color: colors.muted }}>{t('notifications.empty')}</Text>}
        {list?.map((n) => {
          const target = notificationTarget(n, kind);
          return (
            <Pressable key={n.id} disabled={!target} accessibilityRole="button"
              onPress={() => target && router.push(target)}
              style={{ backgroundColor: colors.white, borderRadius: radii.card, padding: 16, gap: 6, borderLeftWidth: n.read_at ? 0 : 4, borderLeftColor: colors.navy, ...edge }}>
              <Text style={{ fontFamily: fonts.semibold, fontSize: 15, lineHeight: 21, color: colors.navy }}>{notificationText(n)}</Text>
              <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted }}>{formatDate(n.created_at, true, lang)}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}
