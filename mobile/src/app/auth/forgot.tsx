import * as Linking from 'expo-linking';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../components/ScreenHeader';
import { Button, ErrorText, Field, InfoBox } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { supabase } from '../../lib/supabase';
import { colors } from '../../theme';

export default function ForgotScreen() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    setBusy(true);
    setError(null);
    const { error: e } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: Linking.createURL('/auth/reset') });
    setBusy(false);
    if (e) setError(errorMessage(e));
    else setSent(true); // same message whether or not the account exists
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.white }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled">
        <ScreenHeader title={t('auth.forgotTitle')} />
        {sent ? (
          <InfoBox>{t('auth.forgotSent', { email: email.trim() })}</InfoBox>
        ) : (
          <>
            <Field label={t('auth.email')} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
            <ErrorText>{error}</ErrorText>
            <Button title={t('auth.forgotSend')} onPress={send} loading={busy} disabled={!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())} />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
