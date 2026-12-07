import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../components/ScreenHeader';
import { Button, ErrorText } from '../../components/ui';
import { supabase } from '../../lib/supabase';
import { colors, fonts } from '../../theme';

type State = 'working' | 'signIn' | 'invalid';

// The e-mail is confirmed before the redirect, so waiting longer only blocks the user.
const EXCHANGE_TIMEOUT_MS = 5000;

// Landing for the sign-up confirmation link. GoTrue has already confirmed the e-mail
// before redirecting here; the code only signs the user in on the device that signed up.
export default function ConfirmedScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { code, error } = useLocalSearchParams<{ code?: string; error?: string }>();
  const [state, setState] = useState<State>('working');

  useEffect(() => {
    if (error || !code) return setState(error ? 'invalid' : 'signIn');
    let alive = true;
    // Seen on a device: the exchange never reached the server; fall back to signing in by hand.
    const timer = setTimeout(() => { if (alive) setState('signIn'); }, EXCHANGE_TIMEOUT_MS);
    supabase.auth.exchangeCodeForSession(code)
      .then(({ error: e }) => {
        if (!alive) return;
        clearTimeout(timer);
        if (e) setState('signIn');
        else router.replace('/(tabs)/cabinet');
      })
      .catch(() => { if (alive) { clearTimeout(timer); setState('signIn'); } });
    return () => { alive = false; clearTimeout(timer); };
  }, [code, error, router]);

  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <ScrollView contentContainerStyle={s.body}>
        <ScreenHeader title={t('auth.confirmedTitle')} onBack={() => router.replace('/(tabs)/cabinet')} />
        {state === 'working' && <ActivityIndicator color={colors.navy} accessibilityLabel={t('auth.confirmedSigningIn')} />}
        {state === 'signIn' && <Text style={s.text}>{t('auth.confirmedSignIn')}</Text>}
        {state === 'invalid' && <ErrorText>{t('auth.confirmLinkInvalid')}</ErrorText>}
        {state !== 'working' && (
          <Button title={state === 'invalid' ? t('auth.signUp') : t('auth.signIn')} onPress={() => router.replace(state === 'invalid' ? '/auth/sign-up' : '/auth/sign-in')} />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.white },
  body: { padding: 20, gap: 16 },
  text: { fontFamily: fonts.semibold, fontSize: 15, lineHeight: 22, color: colors.navy },
});
