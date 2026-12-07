import { Anchor, Button, Group, Paper, Stack, Text, Textarea, Title } from '@mantine/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { ErrorState, Loading } from '../components/LoadState';
import { RequestStatusBadge } from '../components/RequestStatusBadge';
import { errorMessage } from '../lib/errors';
import { formatDate } from '../lib/i18n';
import { mailtoHref, telHref } from '@shared/requests';
import { openRequest, setRequestStatus, SETTABLE_STATUSES, type AdminRequest, type RequestStatus } from '../lib/requests';

const NOTE_MAX = 2000;

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Stack gap={2}>
      <Text size="xs" fw={600} c="dimmed">{label}</Text>
      <Text component="div" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{children}</Text>
    </Stack>
  );
}

export function RequestPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const [req, setReq] = useState<AdminRequest | null>(null);
  const [note, setNote] = useState('');
  // sent only when edited here, so a note another admin saved meanwhile is not overwritten
  const [noteEdited, setNoteEdited] = useState(false);
  const [busy, setBusy] = useState<RequestStatus | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const openedFor = useRef<string | null>(null);

  useEffect(() => {
    const key = `${id}:${attempt}`;
    // the server moves unseen to in_review once; call it once per visit (StrictMode runs effects twice)
    if (openedFor.current === key) return;
    openedFor.current = key;
    setLoadError(null);
    openRequest(id).then(
      (r) => { setReq(r); setNote(r.staff_note ?? ''); setNoteEdited(false); },
      (e: unknown) => setLoadError(e),
    );
  }, [id, attempt]);

  const change = async (status: RequestStatus) => {
    setBusy(status);
    setError(null);
    try {
      const r = await setRequestStatus(id, status, noteEdited ? note.trim() : undefined);
      setReq(r);
      setNote(r.staff_note ?? '');
      setNoteEdited(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  if (loadError) return <ErrorState error={loadError} onRetry={() => setAttempt((n) => n + 1)} />;
  if (!req) return <Loading />;

  return (
    <Stack gap="md" maw={720}>
      <Anchor component={Link} to="/requests" size="sm">{t('requests.admin.back')}</Anchor>
      <Group justify="space-between" align="center">
        <Title order={2}>{req.first_name} {req.last_name}</Title>
        <RequestStatusBadge status={req.status} />
      </Group>
      <Paper withBorder radius="md" p="md">
        <Stack gap="md">
          <Field label={t('requests.firstName')}>{req.first_name}</Field>
          <Field label={t('requests.lastName')}>{req.last_name}</Field>
          <Field label={t('requests.age')}>{String(req.age)}</Field>
          <Field label={t('requests.phone')}><Anchor href={telHref(req.phone)}>{req.phone}</Anchor></Field>
          <Field label={t('requests.email')}><Anchor href={mailtoHref(req.email)}>{req.email}</Anchor></Field>
          {req.guardian_name ? <Field label={t('requests.guardianName')}>{req.guardian_name}</Field> : null}
          {req.guardian_phone ? (
            <Field label={t('requests.guardianPhone')}><Anchor href={telHref(req.guardian_phone)}>{req.guardian_phone}</Anchor></Field>
          ) : null}
          <Field label={t('requests.description')}>{req.description}</Field>
          <Field label={t('requests.admin.received')}>{formatDate(req.created_at)}</Field>
        </Stack>
      </Paper>
      <Textarea label={t('requests.admin.note')} value={note} onChange={(e) => { setNote(e.currentTarget.value); setNoteEdited(true); }}
        maxLength={NOTE_MAX} autosize minRows={3} />
      {error ? <Text c="danger" size="sm" role="alert">{error}</Text> : null}
      <Group>
        {SETTABLE_STATUSES.map((s) => (
          <Button key={s} variant={s === 'accepted' ? 'filled' : 'default'} color={s === 'rejected' ? 'danger' : 'navy'}
            disabled={req.status === s || busy !== null} loading={busy === s} onClick={() => void change(s)}>
            {t(s === 'accepted' ? 'requests.statusShort.accepted' : `requests.status.${s}`)}
          </Button>
        ))}
      </Group>
    </Stack>
  );
}
