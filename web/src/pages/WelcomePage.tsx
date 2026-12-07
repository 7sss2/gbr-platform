import { Alert, Anchor, Button, Center, Checkbox, Paper, PasswordInput, SegmentedControl, Stack, Text, TextInput, Title } from '@mantine/core';
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Brand } from '../components/HeaderControls';
import { Loading } from '../components/LoadState';
import { ConsentPoints } from '../components/ConsentPoints';
import { getCurrentPolicy } from '../lib/consent';
import { errorMessage } from '../lib/errors';
import { setLanguage, type Lang } from '../lib/i18n';
import { completeWelcome, hasUnfinishedWelcome, verifyInvite, type WelcomeLinkType } from '../lib/welcome';

export function WelcomePage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const rawType = params.get('type');
  const linkType: WelcomeLinkType | null = rawType === 'invite' || rawType === 'recovery' ? rawType : null;
  const token = linkType ? params.get('token_hash') : null;
  const [state, setState] = useState<'verifying' | 'form' | 'failed'>(token ? 'verifying' : 'failed');
  const [failure, setFailure] = useState<unknown>(token ? null : { message: 'INVITE_EXPIRED' });
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [locale, setLocale] = useState<Lang>(i18n.language === 'ru' ? 'ru' : 'en');
  const [consent, setConsent] = useState(false);
  const [policyVersion, setPolicyVersion] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (!token || !linkType) return undefined;
    let active = true;
    verifyInvite(token, linkType).then(
      () => { if (active) setState('form'); },
      async (e: unknown) => {
        // a reload after the link was used: the token is spent, but a signed-in invitee without a password may finish
        const unfinished = await hasUnfinishedWelcome().catch(() => false);
        if (!active) return;
        if (unfinished) setState('form');
        else { setFailure(e); setState('failed'); }
      },
    );
    return () => { active = false; };
  }, [token, linkType]);

  // the profile write needs a current pd_processing consent: the invitee gives it here, before the name is saved
  useEffect(() => {
    if (state !== 'form') return undefined;
    let active = true;
    getCurrentPolicy().then((p) => { if (active) setPolicyVersion(p.version); }, (e: unknown) => { if (active) setError(e); });
    return () => { active = false; };
  }, [state]);

  const problems = {
    name: !name.trim(),
    password: password.length < 8,
    repeat: repeat !== password,
    consent: !consent,
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (problems.name || problems.password || problems.repeat || problems.consent) return;
    setBusy(true);
    setError(null);
    try {
      const version = policyVersion ?? (await getCurrentPolicy()).version;
      setPolicyVersion(version);
      await completeWelcome({ fullName: name.trim(), password, locale, policyVersion: version });
      setLanguage(locale);
      navigate('/requests', { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Center mih="100vh" p="md">
      <Paper withBorder p="xl" radius="lg" w={440}>
        <Stack>
          <Brand />
          <Title order={3}>{t('welcome.title')}</Title>
          {state === 'verifying' ? (
            <>
              <Text c="dimmed">{t('welcome.verifying')}</Text>
              <Loading />
            </>
          ) : state === 'failed' ? (
            <>
              <Alert color="danger" variant="light">{errorMessage(failure)}</Alert>
              <Anchor component={Link} to="/login">{t('welcome.toLogin')}</Anchor>
            </>
          ) : (
            <form onSubmit={submit}>
              <Stack>
                <Text size="sm" c="dimmed">{t('welcome.body')}</Text>
                <TextInput label={t('welcome.name')} autoComplete="name" value={name}
                  onChange={(e) => { const v = e.currentTarget.value; setName(v); }}
                  error={tried && problems.name ? t('welcome.nameRequired') : undefined} />
                <PasswordInput label={t('welcome.password')} autoComplete="new-password" value={password}
                  onChange={(e) => { const v = e.currentTarget.value; setPassword(v); }}
                  error={tried && problems.password ? t('welcome.passwordShort') : undefined} />
                <PasswordInput label={t('welcome.passwordRepeat')} autoComplete="new-password" value={repeat}
                  onChange={(e) => { const v = e.currentTarget.value; setRepeat(v); }}
                  error={tried && !problems.password && problems.repeat ? t('welcome.passwordMismatch') : undefined} />
                <Stack gap={4}>
                  <Text size="sm" fw={500}>{t('welcome.language')}</Text>
                  <SegmentedControl value={locale} onChange={(v) => setLocale(v as Lang)}
                    data={[{ value: 'ru', label: 'Русский' }, { value: 'en', label: 'English' }]} />
                </Stack>
                <Stack gap={4}>
                  <ConsentPoints />
                  <Anchor component={Link} to="/privacy" target="_blank" size="sm">
                    {t('consent.policyLink', { version: policyVersion ?? '…' })}
                  </Anchor>
                  <Checkbox checked={consent} onChange={(e) => { const v = e.currentTarget.checked; setConsent(v); }}
                    label={t('consent.checkbox')}
                    error={tried && problems.consent ? t('welcome.consentRequired') : undefined} />
                </Stack>
                {error ? <Alert color="danger" variant="light">{errorMessage(error)}</Alert> : null}
                <Button type="submit" loading={busy}>{t('welcome.submit')}</Button>
              </Stack>
            </form>
          )}
        </Stack>
      </Paper>
    </Center>
  );
}
