import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Platform, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LanguagePicker } from '../components/LanguagePicker';
import { ScreenHeader } from '../components/ScreenHeader';
import { CountryPicker } from '../components/CountryPicker';
import { Button, Checkbox, ErrorText, Field, InfoBox } from '../components/ui';
import { deleteAccount, loadProfile, saveProfile, signOut as signOutAccount, type Profile } from '../lib/account';
import { getConsentStatus, giveConsent, withdrawConsent } from '../lib/consent';
import { errorMessage } from '../lib/errors';
import { type CountryOption } from '../lib/records';
import { safeReturnTo } from '../lib/returnTo';
import { useSession } from '../lib/session';
import { supabase } from '../lib/supabase';
import { colors, fonts, radii } from '../theme';

export default function ProfileScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const { session, loading } = useSession();
  const { returnTo } = useLocalSearchParams<{ returnTo?: string }>();
  // Set when a new user was heading somewhere (the application form) and stopped here to enter a name.
  const destination = safeReturnTo(returnTo) === '/' ? null : safeReturnTo(returnTo);
  const userId = session?.user.id;
  const [profile, setProfile] = useState<Profile | null>(null);
  const [countries, setCountries] = useState<CountryOption[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [needsName, setNeedsName] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmWord, setConfirmWord] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [registry, setRegistry] = useState<{ on: boolean; version: string } | null>(null);

  useEffect(() => {
    if (!userId) return;
    loadProfile(userId).then(setProfile).catch((e) => setError(errorMessage(e)));
    getConsentStatus().then((c) => setRegistry({ on: c.publicRegistry, version: c.currentVersion })).catch((e) => setError(errorMessage(e)));
    supabase.from('countries').select('code, name').then(({ data }) => setCountries(data ?? []));
  }, [userId]);

  useEffect(() => { if (!loading && !session) router.replace('/(tabs)/cabinet'); }, [loading, session, router]);

  if (!profile || !userId) {
    return <SafeAreaView style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={colors.navy} /><ErrorText>{error}</ErrorText></SafeAreaView>;
  }

  const save = async () => {
    setError(null); setMessage(null);
    const nameMissing = !!destination && !profile.full_name?.trim();
    setNeedsName(nameMissing);
    if (nameMissing) return;
    setSaving(true);
    try {
      await saveProfile(userId, profile);
      if (destination && profile.full_name?.trim()) router.replace(destination as Parameters<typeof router.replace>[0]);
      else setMessage('profile.saved');
    } catch (e) { setError(errorMessage(e)); } finally { setSaving(false); }
  };

  const doDelete = async () => {
    setDeleting(true); setError(null);
    try {
      const out = await deleteAccount();
      const text = t('profile.deletedText', { drafts: out.deleted_drafts, kept: out.kept_applications, requests: out.anonymised_requests });
      if (Platform.OS === 'web') window.alert(text); else Alert.alert(t('profile.deletedTitle'), text);
      router.replace('/');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setDeleting(false);
    }
  };

  const toggleRegistry = async (on: boolean) => {
    if (!registry) return;
    setError(null);
    try {
      if (on) await giveConsent('public_registry', registry.version); else await withdrawConsent('public_registry');
      setRegistry({ ...registry, on });
    } catch (e) { setError(errorMessage(e)); }
  };

  const signOut = async () => {
    try { await signOutAccount(); router.replace('/(tabs)/cabinet'); } catch (e) { setError(errorMessage(e)); }
  };
  const word = t('profile.deleteWord');

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.white }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 18 }} keyboardShouldPersistTaps="handled">
        <ScreenHeader title={t('profile.title')} />
        <Text style={{ fontFamily: fonts.regular, fontSize: 14, color: colors.muted }}>{session?.user.email}</Text>
        <Field label={t('profile.fullName')} value={profile.full_name ?? ''} onChangeText={(v) => setProfile({ ...profile, full_name: v })} autoComplete="name" />
        <InfoBox>{t('profile.fullNameHint')}</InfoBox>
        <CountryPicker countries={countries} value={profile.country_code} onChange={(code) => setProfile({ ...profile, country_code: code })} />
        <Field label={t('profile.phone')} value={profile.phone ?? ''} onChangeText={(v) => setProfile({ ...profile, phone: v })} keyboardType="phone-pad" autoComplete="tel" />
        <Button title={t(destination ? 'profile.saveContinue' : 'common.save')} onPress={save} loading={saving} />
        {needsName && <ErrorText>{t('profile.nameRequired')}</ErrorText>}
        {message && <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: colors.success }}>{t(message)}</Text>}

        {registry && (
          <View style={{ gap: 8 }}>
            <Checkbox checked={registry.on} onChange={toggleRegistry}>{t('profile.publicRegistry')}</Checkbox>
            <Text style={{ fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, color: colors.muted }}>{t('profile.publicRegistryHint')}</Text>
          </View>
        )}

        <View style={{ gap: 8 }}>
          <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: colors.navy }}>{t('profile.language')}</Text>
          <LanguagePicker userId={userId} />
        </View>

        <Button title={t('profile.signOut')} kind="ghost" onPress={signOut} />

        <View style={{ borderWidth: 1, borderColor: colors.dangerBorder, borderRadius: radii.card, padding: 16, gap: 12 }}>
          <Text style={{ fontFamily: fonts.heading, fontSize: 16, color: colors.danger }}>{t('profile.deleteTitle')}</Text>
          <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.navy }}>{t('profile.deleteExplain')}</Text>
          <Field label={t('profile.deleteTypeWord', { word })} value={confirmWord} onChangeText={setConfirmWord} autoCapitalize="characters" />
          <Button title={t('profile.deleteButton')} kind="danger" onPress={doDelete} loading={deleting} disabled={confirmWord.trim().toUpperCase() !== word.toUpperCase()} />
        </View>
        <ErrorText>{error}</ErrorText>
      </ScrollView>
    </SafeAreaView>
  );
}
