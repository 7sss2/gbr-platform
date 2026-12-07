import { Alert, Button, Group, Modal, Paper, Stack, Text, TextInput, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { ErrorState, Loading } from '../../components/LoadState';
import { LangTabs, TextByLang } from '../../components/admin/TextFields';
import { UnsavedModal, useUnsavedGuard } from '../../components/admin/useUnsavedGuard';
import {
  loadRuleVersion, publishRuleVersion, ruleDraftsAffected, saveRuleVersion, type RuleVersion,
} from '../../lib/admin/rules';
import type { ContentLang, I18nText } from '../../lib/admin/text';
import { errorMessage } from '../../lib/errors';
import { formatDate } from '../../lib/i18n';
import { useLoad } from '../../lib/useLoad';

export function RuleVersionPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id: routeId } = useParams();
  const [params] = useSearchParams();
  const from = params.get('from');
  const sourceId = routeId ?? from;
  const loaded = useLoad<RuleVersion | null>(() => (sourceId ? loadRuleVersion(sourceId) : Promise.resolve(null)), [sourceId]);

  const [version, setVersion] = useState('');
  const [body, setBody] = useState<I18nText>({});
  const [baseline, setBaseline] = useState('{"version":"","body":{}}');
  const [lang, setLang] = useState<ContentLang>('en');
  const [busy, setBusy] = useState(false);
  const [affected, setAffected] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!loaded.data) return;
    // "new from" copies the text only; the version number is new
    const v = routeId ? loaded.data.version : '';
    setVersion(v);
    setBody(loaded.data.body);
    setBaseline(JSON.stringify({ version: routeId ? v : '', body: routeId ? loaded.data.body : {} }));
  }, [loaded.data, routeId]);

  const dirty = JSON.stringify({ version, body }) !== baseline;
  const { blocker, release } = useUnsavedGuard(dirty);

  if (sourceId && loaded.error && !loaded.data) return <ErrorState error={loaded.error} onRetry={loaded.reload} />;
  if (sourceId && !loaded.data) return <Loading />;

  const published = routeId ? loaded.data?.publishedAt ?? null : null;

  if (published) {
    return (
      <Stack>
        <Title order={2}>{t('admin.rules.version')} {loaded.data!.version}</Title>
        {note ? <Alert color="teal" variant="light">{note}</Alert> : null}
        <Text c="dimmed">{t('admin.rules.publishedOn', { date: formatDate(published) })}</Text>
        <Alert variant="light">{t('admin.rules.readOnly')}</Alert>
        <LangTabs value={lang} onChange={setLang} missing={[]} />
        <Paper withBorder p="lg"><Text style={{ whiteSpace: 'pre-wrap' }}>{loaded.data!.body[lang] ?? ''}</Text></Paper>
        <Button component={Link} to={`/admin/rules/new?from=${routeId}`} w="fit-content">{t('admin.rules.newFrom')}</Button>
      </Stack>
    );
  }

  const save = async () => {
    setBusy(true);
    try {
      const saved = await saveRuleVersion(routeId ?? null, version, body);
      setBaseline(JSON.stringify({ version: saved.version, body: saved.body }));
      setVersion(saved.version);
      setBody(saved.body);
      notifications.show({ color: 'teal', message: t('admin.saved') });
      if (!routeId) {
        release();
        navigate(`/admin/rules/${saved.id}`, { replace: true });
      }
    } catch (e) {
      notifications.show({ color: 'danger', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const askPublish = async () => {
    try {
      setAffected(await ruleDraftsAffected());
    } catch (e) {
      notifications.show({ color: 'danger', message: errorMessage(e) });
    }
  };

  const publish = async () => {
    setAffected(null);
    setBusy(true);
    try {
      const count = await publishRuleVersion(routeId!);
      setNote(t('admin.rules.publishedNote', { count }));
      loaded.reload();
    } catch (e) {
      notifications.show({ color: 'danger', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack>
      <Title order={2}>{routeId ? `${t('admin.rules.version')} ${version}` : t('admin.rules.new')}</Title>
      {note ? <Alert color="teal" variant="light">{note}</Alert> : null}
      <TextInput label={t('admin.rules.version')} value={version} maxLength={20} w={200}
        onChange={(e) => setVersion(e.currentTarget.value)} />
      <LangTabs value={lang} onChange={setLang} missing={[]} />
      <Group grow align="flex-start">
        <TextByLang label={t('admin.rules.body')} lang={lang} value={body} onChange={setBody} multiline required />
        <Paper withBorder p="md">
          <Text size="sm" c="dimmed" mb="xs">{t('admin.rules.preview')}</Text>
          <Text style={{ whiteSpace: 'pre-wrap' }}>{body[lang] ?? ''}</Text>
        </Paper>
      </Group>
      <Group justify="flex-end">
        {routeId && dirty ? <Text size="sm" c="dimmed">{t('admin.rules.publishHint')}</Text> : null}
        <Button variant="default" onClick={() => void save()} loading={busy} disabled={!version.trim()}>{t('admin.rules.save')}</Button>
        <Button onClick={() => void askPublish()} disabled={!routeId || dirty || busy}>{t('admin.rules.publish')}</Button>
      </Group>

      <Modal opened={affected !== null} onClose={() => setAffected(null)} title={t('admin.rules.publishTitle')} centered>
        <Text mb="md">{t('admin.rules.publishBody', { count: affected ?? 0 })}</Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={() => setAffected(null)}>{t('app.cancel')}</Button>
          <Button onClick={() => void publish()}>{t('admin.rules.publishConfirm')}</Button>
        </Group>
      </Modal>
      <UnsavedModal blocker={blocker} />
    </Stack>
  );
}
