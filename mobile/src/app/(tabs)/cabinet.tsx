import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../../components/Icon';
import { RequestStatusBadge } from '../../components/RequestStatusBadge';
import { Button, ErrorText } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { formatDate, useLang } from '../../lib/i18n';
import { unreadNotificationCount } from '../../lib/notifications';
import { listMyRequests, type MyRequest } from '../../lib/requests';
import { useSession } from '../../lib/session';
import { supabase } from '../../lib/supabase';
import { colors, fonts, edge } from '../../theme';

export default function CabinetScreen() {
  const { t } = useTranslation();
  const lang = useLang();
  const router = useRouter();
  const { session, loading } = useSession();
  const [name, setName] = useState<string | null>(null);
  const [requests, setRequests] = useState<MyRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const userId = session?.user.id;

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      const [p, list, n] = await Promise.all([
        supabase.from('profiles').select('full_name').eq('id', userId).maybeSingle(),
        listMyRequests(),
        unreadNotificationCount(userId),
      ]);
      setName(p.data?.full_name ?? null);
      setUnread(n);
      setError(null);
      setRequests(list);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [userId]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (loading) {
    return <SafeAreaView style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={colors.navy} /></SafeAreaView>;
  }

  if (!session) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top']}>
        <View style={{ flex: 1, padding: 20, gap: 14, justifyContent: 'center' }}>
          <Text style={{ fontFamily: fonts.heading, fontSize: 24, color: colors.navy }}>{t('cabinet.title')}</Text>
          <Text style={{ fontFamily: fonts.regular, fontSize: 15, lineHeight: 22, color: colors.muted }}>
            {t('cabinet.signedOutLead')}
          </Text>
          <Button title={t('auth.signIn')} kind="navy" onPress={() => router.push('/auth/sign-in')} height={54} />
          <Button title={t('auth.signUp')} kind="ghost" onPress={() => router.push('/auth/sign-up')} height={54} />
        </View>
      </SafeAreaView>
    );
  }

  const first = (name ?? session.user.email ?? '').split(' ')[0];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 18 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ fontFamily: fonts.regular, fontSize: 14, color: colors.muted }}>{t('cabinet.hello')}</Text>
            <Text style={{ fontFamily: fonts.heading, fontSize: 24, color: colors.navy }}>{first}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('notifications.title')}
            onPress={() => router.push('/notifications')}
            style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: colors.line2, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon name="bell" size={20} color={colors.navy} />
            {unread > 0 && <View style={{ position: 'absolute', top: 9, right: 10, width: 9, height: 9, borderRadius: 5, backgroundColor: colors.navy }} />}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('profile.title')}
            onPress={() => router.push('/profile')}
            style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: colors.line2, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon name="user" size={20} color={colors.navy} />
          </Pressable>
        </View>

        <Button title={t('requests.title')} kind="navy" onPress={() => router.push('/request/new')} height={54} />
        <ErrorText>{error}</ErrorText>

        <Text style={{ fontFamily: fonts.heading, fontSize: 17, color: colors.navy, paddingTop: 4 }}>{t('cabinet.myApplications')}</Text>

        {requests === null && !error && <ActivityIndicator color={colors.navy} />}
        {requests?.length === 0 && (
          <Text style={{ fontFamily: fonts.regular, fontSize: 14, color: colors.muted }}>{t('requests.empty')}</Text>
        )}

        {requests?.map((r) => (
          <View key={r.id} style={{ backgroundColor: colors.white, borderRadius: 18, padding: 16, gap: 10, ...edge }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <Text style={{ fontFamily: fonts.bold, fontSize: 12, color: colors.muted }}>{formatDate(r.created_at, true, lang)}</Text>
              <RequestStatusBadge status={r.status} />
            </View>
            <Text numberOfLines={3} style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, color: colors.navy }}>{r.description}</Text>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}
