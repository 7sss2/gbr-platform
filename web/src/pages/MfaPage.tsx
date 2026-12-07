import { Alert, Button, Center, Code, Group, Image, Paper, PinInput, Stack, Text, Title } from '@mantine/core';
import type { MfaState } from '@shared/staff/mfa';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '../lib/errors';
import { signOut } from '../lib/session';
import { startEnroll, verifyCode, type Enrollment } from '../lib/staff';
import { Logo } from '../components/Logo';

export function MfaPage({ state, onDone }: { state: MfaState; onDone: () => void }) {
  const { t } = useTranslation();
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const factorId = state.step === 'verify' ? state.factorId : enrollment?.factorId ?? null;
  const enrolling = state.step === 'enroll';

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
      setCode('');
    } finally {
      setBusy(false);
    }
  };
  const verify = (value: string) => {
    if (!factorId || busy) return;
    void run(async () => {
      await verifyCode(factorId, value);
      onDone();
    });
  };

  return (
    <Center mih="100vh" p="md">
      <Paper withBorder p="xl" radius="lg" w={440}>
        <Stack>
          <Logo variant="full" height={56} />
          <Title order={3}>{t(enrolling ? 'mfa.enrollTitle' : 'mfa.verifyTitle')}</Title>
          <Text size="sm" c="dimmed">{t(enrolling ? 'mfa.enrollBody' : 'mfa.verifyBody')}</Text>
          {enrolling && !enrollment ? (
            <Button loading={busy} onClick={() => void run(async () => setEnrollment(await startEnroll()))}>{t('mfa.start')}</Button>
          ) : null}
          {enrollment ? (
            <Stack align="center" gap="xs">
              <Image src={enrollment.qr} alt={t('mfa.qrAlt')} w={200} h={200} />
              <Text size="xs" c="dimmed">{t('mfa.key')}</Text>
              <Code>{enrollment.secret}</Code>
            </Stack>
          ) : null}
          {factorId ? (
            <Stack align="center">
              <PinInput length={6} type="number" oneTimeCode autoFocus value={code} onChange={setCode} onComplete={verify} disabled={busy} />
              <Button fullWidth loading={busy} disabled={code.length < 6} onClick={() => verify(code)}>{t('mfa.submit')}</Button>
            </Stack>
          ) : null}
          {error ? <Alert color="danger" variant="light">{errorMessage(error)}</Alert> : null}
          <Group justify="flex-end">
            <Button variant="subtle" color="gray" onClick={() => void signOut()}>{t('auth.signOut')}</Button>
          </Group>
        </Stack>
      </Paper>
    </Center>
  );
}
