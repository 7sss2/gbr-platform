import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../components/ScreenHeader';
import { Button, Checkbox, ErrorText, Field } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { REQUEST_ERROR_OVERRIDES, submitRequest } from '../../lib/requests';
import { useSession } from '../../lib/session';
import { supabase } from '../../lib/supabase';
import { colors, fonts } from '../../theme';
import { guardianRole, REQUEST_LIMITS, splitFullName, validateRequest, type RequestErrors, type RequestForm } from '../../../../shared/requests';

const EMPTY: RequestForm = {
  firstName: '', lastName: '', age: '', phone: '', email: '', description: '', guardianName: '', guardianPhone: '', guardianConsent: false,
};

type TextKey = Exclude<keyof RequestForm, 'guardianConsent'>;

const INVALID_KEY: Record<keyof RequestForm, string> = {
  firstName: 'errors.INVALID_FIRST_NAME',
  lastName: 'errors.INVALID_LAST_NAME',
  age: 'errors.INVALID_AGE',
  phone: 'errors.INVALID_PHONE',
  email: 'errors.INVALID_EMAIL',
  description: 'errors.INVALID_DESCRIPTION',
  guardianName: 'errors.INVALID_GUARDIAN_NAME',
  guardianPhone: 'errors.INVALID_GUARDIAN_PHONE',
  guardianConsent: 'requests.guardianConsentRequired',
};

export default function RequestNewScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { session, loading } = useSession();
  const userId = session?.user.id;
  const [form, setForm] = useState<RequestForm>(EMPTY);
  const [errors, setErrors] = useState<RequestErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!loading && !session) router.replace({ pathname: '/auth/sign-in', params: { returnTo: '/request/new' } });
  }, [loading, session, router]);

  // Prefill once per user; anything the user has already typed is kept.
  useEffect(() => {
    if (!userId) return;
    let active = true;
    const email = session?.user.email ?? '';
    supabase.from('profiles').select('full_name, phone').eq('id', userId).maybeSingle().then(({ data }) => {
      if (!active) return;
      const { firstName, lastName } = splitFullName(data?.full_name ?? null);
      setForm((f) => ({
        ...f,
        firstName: f.firstName || firstName,
        lastName: f.lastName || lastName,
        phone: f.phone || (data?.phone ?? ''),
        email: f.email || email,
      }));
    });
    return () => { active = false; };
  }, [userId, session?.user.email]);

  const set = (key: TextKey) => (value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const fieldError = (key: keyof RequestForm): string | null => {
    const e = errors[key];
    if (!e) return null;
    if (key === 'guardianConsent') return t(INVALID_KEY.guardianConsent);
    return e === 'required' ? t('requests.required') : t(INVALID_KEY[key]);
  };

  const submit = async () => {
    setFormError(null);
    const found = validateRequest(form);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      await submitRequest(form);
      router.replace('/request/sent');
    } catch (e) {
      setFormError(errorMessage(e, REQUEST_ERROR_OVERRIDES));
    } finally {
      setBusy(false);
    }
  };

  if (loading || !session) {
    return <SafeAreaView style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={colors.navy} /></SafeAreaView>;
  }

  const role = guardianRole(form.age);
  const setGuardianConsent = (value: boolean) => {
    setForm((f) => ({ ...f, guardianConsent: value }));
    setErrors((e) => ({ ...e, guardianConsent: undefined }));
  };

  const field = (key: TextKey, label: string, extra: object = {}) => (
    <View style={{ gap: 4 }}>
      <Field label={label} accessibilityLabel={label} value={form[key]} onChangeText={set(key)} {...extra} />
      <ErrorText>{fieldError(key)}</ErrorText>
    </View>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }} keyboardShouldPersistTaps="handled">
          <ScreenHeader title={t('requests.title')} />
          <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.muted }}>{t('requests.lead')}</Text>
          {field('firstName', t('requests.firstName'), { autoComplete: 'given-name', textContentType: 'givenName' })}
          {field('lastName', t('requests.lastName'), { autoComplete: 'family-name', textContentType: 'familyName' })}
          {field('age', t('requests.age'), { keyboardType: 'number-pad', maxLength: 3 })}
          {role !== 'none' ? (
            <View style={{ gap: 10, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white }}>
              <Text style={{ fontFamily: fonts.bold, fontSize: 15, color: colors.navy }}>{t('requests.guardianTitle')}</Text>
              <Text style={{ fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, color: colors.muted }}>
                {t(role === 'submitsForChild' ? 'requests.guardianLeadChild' : 'requests.guardianLeadTeen')}
              </Text>
              {field('guardianName', t('requests.guardianName'), { autoComplete: 'name', textContentType: 'name' })}
              {field('guardianPhone', t('requests.guardianPhone'), { keyboardType: 'phone-pad', autoComplete: 'tel', textContentType: 'telephoneNumber' })}
              <Checkbox checked={form.guardianConsent} onChange={setGuardianConsent}>
                {t(role === 'submitsForChild' ? 'requests.guardianConsentChild' : 'requests.guardianConsentTeen')}
              </Checkbox>
              <ErrorText>{fieldError('guardianConsent')}</ErrorText>
            </View>
          ) : null}
          {field('phone', t('requests.phone'), { keyboardType: 'phone-pad', autoComplete: 'tel', textContentType: 'telephoneNumber' })}
          {field('email', t('requests.email'), { keyboardType: 'email-address', autoCapitalize: 'none', autoCorrect: false, autoComplete: 'email', textContentType: 'emailAddress' })}
          {field('description', t('requests.description'), { multiline: true, placeholder: t('requests.descriptionHint') })}
          <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted, textAlign: 'right' }}>
            {`${form.description.length} / ${REQUEST_LIMITS.descriptionMax}`}
          </Text>
          <ErrorText>{formError}</ErrorText>
          <Button title={t('requests.submit')} kind="navy" onPress={submit} loading={busy} height={54} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
