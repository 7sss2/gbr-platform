import { Alert, Button, Center, Paper, PasswordInput, Stack, TextInput, Title } from '@mantine/core';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useSearchParams } from 'react-router';
import { Brand, LanguageSwitch } from '../components/HeaderControls';
import { Loading } from '../components/LoadState';
import { errorMessage } from '../lib/errors';
import { safeNext, signIn, useSession } from '../lib/session';

export function LoginPage() {
  const { t } = useTranslation();
  const { session, loading } = useSession();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  if (loading) return <Loading />;
  if (session) return <Navigate to={safeNext(params.get('next'))} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Center mih="100vh" p="md">
      <Paper withBorder p="xl" radius="lg" w={400}>
        <form onSubmit={submit}>
          <Stack>
            <Brand height={72} />
            <Title order={3}>{t('auth.title')}</Title>
            <TextInput label={t('auth.email')} type="email" autoComplete="username" required
              value={email} onChange={(e) => setEmail(e.currentTarget.value)} />
            <PasswordInput label={t('auth.password')} autoComplete="current-password" required
              value={password} onChange={(e) => setPassword(e.currentTarget.value)} />
            {error ? <Alert color="danger" variant="light">{errorMessage(error)}</Alert> : null}
            <Button type="submit" loading={busy}>{t('auth.submit')}</Button>
            <LanguageSwitch />
          </Stack>
        </form>
      </Paper>
    </Center>
  );
}
