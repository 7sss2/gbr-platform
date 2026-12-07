import { useLocalSearchParams, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Platform, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Checkbox, ErrorText } from '../components/ui';
import { confirmAndDeleteAccount, loadProfile, signOut } from '../lib/account';
import { confirmAsync } from '../lib/confirm';
import { getConsentStatus, giveConsent, nextAfterConsent } from '../lib/consent';
import { errorMessage } from '../lib/errors';
import { privacyUrl } from '../lib/links';
import { safeReturnTo } from '../lib/returnTo';
import { useSession } from '../lib/session';
import { colors, fonts } from '../theme';
import { CONSENT_POINTS, consentValues } from '../../../shared/consent';

/** Shown to a signed-in user without a current personal-data consent: first sign-in and after a new policy version. */
export default function ConsentScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const { session, loading } = useSession();
  const { returnTo } = useLocalSearchParams<{ returnTo?: string }>();
  const [version, setVersion] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (!loading && !session) router.replace('/(tabs)/cabinet'); }, [loading, session, router]);
  useEffect(() => {
    if (!session) return;
    getConsentStatus().then((s) => setVersion(s.currentVersion)).catch((e) => setError(errorMessage(e)));
  }, [session]);

  const accept = async () => {
    if (!version || !session) return;
    setBusy(true); setError(null);
    try {
      await giveConsent('pd_processing', version);
      const profile = await loadProfile(session.user.id).catch(() => null);
      const destination = safeReturnTo(returnTo);
      const next = nextAfterConsent(profile?.full_name ?? null, destination === '/' ? undefined : destination);
      router.replace(next as Parameters<typeof router.replace>[0]);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  // a way out for a user who does not consent: sign out, or delete the account (account-delete needs no consent)
  const leave = async () => {
    setError(null);
    try { await signOut(); router.replace('/(tabs)/cabinet'); } catch (e) { setError(errorMessage(e)); }
  };
  const deleteMe = async () => {
    setError(null); setDeleting(true);
    try {
      const out = await confirmAndDeleteAccount(() =>
        confirmAsync(t('profile.deleteTitle'), t('profile.deleteExplain'), t('profile.deleteButton'), t('common.cancel')));
      if (!out) return;
      const text = t('profile.deletedText', { drafts: out.deleted_drafts, kept: out.kept_applications, requests: out.anonymised_requests });
      if (Platform.OS === 'web') window.alert(text); else Alert.alert(t('profile.deletedTitle'), text);
      router.replace('/');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.white }} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 18 }}>
        <Text style={{ fontFamily: fonts.heading, fontSize: 24, color: colors.navy }}>{t('consent.title')}</Text>
        {CONSENT_POINTS.map((key) => (
          <Text key={key} style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.navy }}>
            {t(`consent.points.${key}`, consentValues())}
          </Text>
        ))}
        <Text accessibilityRole="link" onPress={() => { WebBrowser.openBrowserAsync(privacyUrl()).catch(() => {}); }}
          style={{ fontFamily: fonts.bold, fontSize: 14, color: colors.navy }}>{t('consent.policyLink')}</Text>
        <Checkbox checked={checked} onChange={setChecked}>{t('consent.checkbox')}</Checkbox>
        <ErrorText>{error}</ErrorText>
        {!version && !error ? <View><ActivityIndicator color={colors.navy} /></View> : null}
        <Button title={t('consent.accept')} kind="navy" onPress={accept} loading={busy} disabled={!checked || !version} height={54} />
        <Button title={t('profile.signOut')} kind="ghost" onPress={leave} disabled={busy || deleting} />
        <Button title={t('profile.deleteButton')} kind="ghost" onPress={deleteMe} loading={deleting} disabled={busy} />
      </ScrollView>
    </SafeAreaView>
  );
}
