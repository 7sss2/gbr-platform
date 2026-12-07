import * as Linking from 'expo-linking';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import i18n, { currentLang } from '../lib/i18n';
import { safeReturnTo } from '../lib/returnTo';
import { supabase } from '../lib/supabase';
import { colors, fonts } from '../theme';
import { Icon } from './Icon';
import { Logo } from './Logo';
import { Button, ErrorText, Field } from './ui';

function humanError(message: string): string {
  if (/invalid login/i.test(message)) return i18n.t('auth.invalidLogin');
  // GoTrue allows one confirmation e-mail per minute; the first one is already sent.
  if (/only request this after|rate limit/i.test(message)) return i18n.t('auth.emailAlreadySent');
  if (/already registered/i.test(message)) return i18n.t('auth.alreadyRegistered');
  if (/password/i.test(message) && /6/.test(message)) return i18n.t('auth.passwordShort');
  if (/valid email|invalid.*email|validate email/i.test(message)) return i18n.t('auth.invalidEmail');
  return i18n.t('errors.UNKNOWN');
}

export function AuthForm({ mode }: { mode: 'sign-in' | 'sign-up' }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { returnTo } = useLocalSearchParams<{ returnTo?: string }>();
  // Kept across the sign-in / sign-up switch so the destination survives either path.
  const carried = safeReturnTo(returnTo) === '/' ? undefined : safeReturnTo(returnTo);
  const signUp = mode === 'sign-up';
  const switchHref = { pathname: signUp ? '/auth/sign-in' : '/auth/sign-up', params: carried ? { returnTo: carried } : {} } as const;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    if (!email.trim() || !password) return setError(t('auth.credentialsRequired'));
    setBusy(true);
    try {
      if (signUp) {
        const { data, error: e } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          // Without it the link falls back to the server's SITE_URL, which is the staff portal.
          options: { data: { locale: currentLang() }, emailRedirectTo: Linking.createURL('/auth/confirmed') },
        });
        if (e) throw e;
        if (!data.session) {
          setNotice(t('auth.confirmEmail'));
          return;
        }
      } else {
        const { error: e } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (e) throw e;
      }
      router.replace(safeReturnTo(returnTo) as Parameters<typeof router.replace>[0]);
    } catch (e) {
      setError(humanError(e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.white }} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 18 }} keyboardShouldPersistTaps="handled">
          <Pressable onPress={() => router.back()} accessibilityLabel={t('common.back')} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="back" size={20} color={colors.navy} />
          </Pressable>
          <Logo variant="wordmarkRed" height={44} centered />
          <View style={{ gap: 6 }}>
            <Text style={{ fontFamily: fonts.heading, fontSize: 24, color: colors.navy }}>{signUp ? t('auth.signUp') : t('auth.signInTitle')}</Text>
            <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.muted }}>
              {signUp ? t('auth.signUpLead') : t(carried === '/request/new' ? 'auth.signInLeadApply' : 'auth.signInLead')}
            </Text>
          </View>
          {notice ? (
            <Text accessibilityLiveRegion="polite" style={{ fontFamily: fonts.semibold, fontSize: 16, lineHeight: 23, color: colors.success }}>{notice}</Text>
          ) : (
            <>
              <Field label={t('auth.email')} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" textContentType="emailAddress" />
              <Field label={t('auth.password')} value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" textContentType="password" onSubmitEditing={submit} />
              <ErrorText>{error}</ErrorText>
              <Button title={signUp ? t('auth.createAccount') : t('auth.signIn')} kind="navy" onPress={submit} loading={busy} height={54} />
            </>
          )}
          {!signUp && (
            <Link href="/auth/forgot" style={{ textAlign: 'center', fontFamily: fonts.bold, fontSize: 14, color: colors.muted, paddingVertical: 4 }}>
              {t('auth.forgotLink')}
            </Link>
          )}
          <Link href={switchHref} replace style={{ textAlign: 'center', fontFamily: fonts.bold, fontSize: 14, color: colors.navy, paddingVertical: 8 }}>
            {signUp ? t('auth.haveAccount') : t('auth.noAccount')}
          </Link>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
