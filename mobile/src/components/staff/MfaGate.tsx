import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { errorMessage } from '../../lib/errors';
import { loadMfaState, startEnroll, verifyCode, type Enrollment, type MfaState } from '../../lib/staff/mfa';
import { colors, fonts } from '../../theme';
import { Icon } from '../Icon';
import { Button, ErrorText, Field } from '../ui';

export function MfaGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [state, setState] = useState<MfaState | null>(null);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setState(await loadMfaState());
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  if (!state) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 20 }}>
        {error ? <><ErrorText>{error}</ErrorText><Button title={t('common.retry')} onPress={refresh} /></> : <ActivityIndicator color={colors.navy} />}
      </View>
    );
  }
  if (state.step === 'ready') return <>{children}</>;

  const begin = async () => {
    setBusy(true);
    setError(null);
    try { setEnrollment(await startEnroll()); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };

  const submit = async () => {
    const factorId = state.step === 'verify' ? state.factorId : enrollment?.factorId;
    if (!factorId) return;
    setBusy(true);
    setError(null);
    try {
      await verifyCode(factorId, code);
      setCode('');
      setEnrollment(null);
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const codeField = (
    <Field label={t('staff.mfa.code')} value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={7}
      autoComplete="one-time-code" textContentType="oneTimeCode" onSubmitEditing={submit} />
  );

  if (state.step === 'verify') {
    return (
      <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 20, gap: 16, justifyContent: 'center' }} keyboardShouldPersistTaps="handled">
        <View style={{ alignSelf: 'center', width: 64, height: 64, borderRadius: 32, backgroundColor: colors.chip, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="lock" size={30} color={colors.navy} />
        </View>
        <Text style={{ fontFamily: fonts.heading, fontSize: 21, color: colors.navy, textAlign: 'center' }}>{t('staff.mfa.verifyTitle')}</Text>
        <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.muted, textAlign: 'center' }}>{t('staff.mfa.verifyLead')}</Text>
        {codeField}
        <ErrorText>{error}</ErrorText>
        <Button title={t('staff.mfa.continue')} kind="navy" onPress={submit} loading={busy} disabled={code.replace(/\s/g, '').length !== 6} />
        <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted, textAlign: 'center' }}>{t('staff.mfa.lost')}</Text>
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled">
      <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.muted }}>{t('staff.mfa.enrollLead')}</Text>
      {enrollment ? (
        <>
          <View style={{ alignSelf: 'center', padding: 10, backgroundColor: colors.white, borderRadius: 8, borderWidth: 1, borderColor: colors.line2 }}>
            <SvgXml xml={enrollment.qr} width={180} height={180} />
          </View>
          <View style={{ gap: 6 }}>
            <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: colors.navy }}>{t('staff.mfa.manualKey')}</Text>
            <Text selectable style={{ fontFamily: fonts.medium, fontSize: 14, color: colors.navy, letterSpacing: 1 }}>{enrollment.secret}</Text>
          </View>
          {codeField}
          <ErrorText>{error}</ErrorText>
          <Button title={t('staff.mfa.connect')} kind="navy" onPress={submit} loading={busy} disabled={code.replace(/\s/g, '').length !== 6} />
          <Text style={{ fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, color: colors.muted }}>{t('staff.mfa.otherSessions')}</Text>
        </>
      ) : (
        <>
          <ErrorText>{error}</ErrorText>
          <Button title={t('staff.mfa.enrollStart')} kind="navy" onPress={begin} loading={busy} />
        </>
      )}
    </ScrollView>
  );
}
