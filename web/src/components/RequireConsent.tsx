import { Alert, Anchor, Button, Center, Checkbox, Container, Paper, Stack, Title } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Outlet } from 'react-router';
import { getConsentStatus, giveConsent, type ConsentStatus } from '../lib/consent';
import { errorMessage } from '../lib/errors';
import { useLoad } from '../lib/useLoad';
import { signOut, useSession } from '../lib/session';
import { ConsentPoints } from './ConsentPoints';
import { Brand } from './HeaderControls';
import { ErrorState, Loading } from './LoadState';

/** Blocks the portal until the signed-in user has a current personal-data consent (needed before any staff role applies). */
export function RequireConsent({ children }: { children?: ReactNode }) {
  const { session, loading: sessionLoading } = useSession();
  const userId = session?.user.id ?? null;
  const status = useLoad<ConsentStatus | null>(() => (userId ? getConsentStatus() : Promise.resolve(null)), [userId]);
  const [accepted, setAccepted] = useState(false);
  const content = children ?? <Outlet />;

  if (sessionLoading) return <Loading />;
  if (!userId) return <>{content}</>; // RequireStaff sends anonymous visitors to the login page
  if (status.error && !status.data) return <Container py="xl"><ErrorState error={status.error} onRetry={status.reload} /></Container>;
  if (status.loading && !status.data) return <Loading />;
  if (accepted || !status.data || status.data.pdProcessing) return <>{content}</>;
  return <ConsentScreen version={status.data.currentVersion} onAccepted={() => setAccepted(true)} />;
}

function ConsentScreen({ version, onAccepted }: { version: string; onAccepted: () => void }) {
  const { t } = useTranslation();
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      await giveConsent('pd_processing', version);
      onAccepted();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };

  return (
    <Center mih="100vh" p="md">
      <Paper withBorder p="xl" radius="lg" maw={520}>
        <Stack>
          <Brand />
          <Title order={3}>{t('consent.title')}</Title>
          <ConsentPoints />
          <Anchor component={Link} to="/privacy" target="_blank" size="sm">{t('consent.policyLink', { version })}</Anchor>
          <Checkbox checked={checked} onChange={(e) => setChecked(e.currentTarget.checked)} label={t('consent.checkbox')} />
          {error ? <Alert color="danger" variant="light">{errorMessage(error)}</Alert> : null}
          <Button onClick={accept} disabled={!checked} loading={busy}>{t('consent.accept')}</Button>
          <Button variant="subtle" color="gray" onClick={() => void signOut()}>{t('auth.signOut')}</Button>
        </Stack>
      </Paper>
    </Center>
  );
}
