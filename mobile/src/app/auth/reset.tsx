import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../components/ScreenHeader';
import { Button, ErrorText, Field } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { supabase } from '../../lib/supabase';
import { colors } from '../../theme';

export default function ResetScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { code } = useLocalSearchParams<{ code?: string }>();
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!code) return setError(t('auth.resetLinkInvalid'));
    supabase.auth.exchangeCodeForSession(code).then(({ error: e }) => (e ? setError(t('auth.resetLinkInvalid')) : setReady(true)));
  }, [code, t]);

  const save = async () => {
    if (password.length < 8) return setError(t('auth.passwordTooShort'));
    if (password !== repeat) return setError(t('auth.passwordsDiffer'));
    setBusy(true);
    setError(null);
    const { error: e } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (e) return setError(errorMessage(e));
    router.replace('/(tabs)/cabinet');
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.white }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled">
        <ScreenHeader title={t('auth.resetTitle')} onBack={() => router.replace('/(tabs)/cabinet')} />
        {!ready && !error && <ActivityIndicator color={colors.navy} />}
        {ready && (
          <>
            <Field label={t('auth.newPassword')} value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" />
            <Field label={t('auth.repeatPassword')} value={repeat} onChangeText={setRepeat} secureTextEntry autoComplete="new-password" />
            <Button title={t('auth.savePassword')} onPress={save} loading={busy} />
          </>
        )}
        <ErrorText>{error}</ErrorText>
      </ScrollView>
    </SafeAreaView>
  );
}
