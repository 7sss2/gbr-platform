import { Alert, Anchor, Button, Code, Drawer, Group, Image, Modal, Stack, Switch, Table, Text, Textarea, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { formatValue, historyLink } from '../../lib/admin/audit';
import { imageUrl } from '../../lib/admin/images';
import { certificateDownloadUrl, historyChanges, reasonLength, regeneratePdf, setRecordPublished, type RecordDetail } from '../../lib/admin/records';
import { errorCode, errorMessage } from '../../lib/errors';
import { formatDate, loc } from '../../lib/i18n';
import { ErrorState, Loading } from '../LoadState';
import { RecordCancelModal } from './RecordCancelModal';
import { RecordEditModal } from './RecordEditModal';
import { RecordStatusBadge } from './RecordStatusBadge';

interface Props {
  detail: RecordDetail | null; loading: boolean; error: unknown; onRetry: () => void;
  opened: boolean; onClose: () => void; onChanged: () => void;
}

export function RecordDrawer({ detail, loading, error, onRetry, opened, onClose, onChanged }: Props) {
  const { t } = useTranslation();
  return (
    <Drawer opened={opened} onClose={onClose} position="right" size="xl" title={t('admin.records.drawerTitle')}>
      {detail ? <RecordCard detail={detail} onChanged={onChanged} />
        : loading ? <Loading />
        // an unknown id is an answer, not a failure: no Retry
        : errorCode(error) === 'RECORD_NOT_FOUND' || !error ? <Text c="dimmed">{t('errors.RECORD_NOT_FOUND')}</Text>
        : <ErrorState error={error} onRetry={onRetry} />}
    </Drawer>
  );
}

function RecordCard({ detail: d, onChanged }: { detail: RecordDetail; onChanged: () => void }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [busy, setBusy] = useState<'pdf' | 'download' | null>(null);
  const current = d.certificates.find((c) => !c.revokedAt) ?? null;
  const cancelled = d.status === 'cancelled';
  const line = (label: string, value: ReactNode) => (
    <Table.Tr><Table.Th w={180}>{label}</Table.Th><Table.Td>{value ?? t('app.none')}</Table.Td></Table.Tr>
  );
  const run = async (kind: 'pdf' | 'download', fn: () => Promise<void>) => {
    setBusy(kind);
    try {
      await fn();
    } catch (e) {
      notifications.show({ color: 'danger', message: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };
  const generate = () => run('pdf', async () => {
    await regeneratePdf(d.id);
    notifications.show({ color: 'teal', message: t('admin.records.pdfReady') });
    onChanged();
  });
  const download = () => run('download', async () => { window.open(await certificateDownloadUrl(d.recordId), '_blank', 'noopener'); });

  return (
    <Stack>
      <Group gap="sm">
        <Text ff="monospace" fw={700}>{d.recordId}</Text>
        <RecordStatusBadge status={d.status} />
      </Group>
      {cancelled ? (
        <Alert color="danger" variant="light">{t('admin.records.cancelledInfo', { date: formatDate(d.statusChangedAt), reason: d.statusReason ?? t('app.none') })}</Alert>
      ) : null}
      <Table>
        <Table.Tbody>
          {line(t('admin.records.field.holderName'), d.holderName)}
          {line(t('admin.records.field.titleEn'), d.title.en)}
          {line(t('admin.records.field.titleRu'), d.title.ru)}
          {line(t('admin.records.category'), loc(d.categoryName, t('app.none')))}
          {line(t('admin.records.country'), d.countryCode)}
          {line(t('admin.records.field.recordDate'), d.recordDate ? formatDate(d.recordDate, false) : null)}
          {line(t('admin.records.field.place'), d.location)}
          {line(t('admin.records.field.result'), d.result)}
          {line(t('admin.records.field.dateText'), d.dateText)}
          {line(t('admin.records.photo'), d.photoPath ? <Image src={imageUrl('record-photos', d.photoPath)} alt="" h={120} w="auto" fit="contain" /> : null)}
          {line(t('admin.records.registered'), formatDate(d.registeredAt))}
          {d.statusReason && !cancelled ? line(t('admin.records.lastReason'), d.statusReason) : null}
        </Table.Tbody>
      </Table>
      {!cancelled ? (
        <Stack gap={4}>
          <Switch label={t('admin.records.published')} checked={d.published} onChange={() => setToggling(true)} />
          {d.published ? null : <Text size="sm" c="dimmed">{t('admin.records.hidden')}</Text>}
        </Stack>
      ) : null}
      <Group gap="md">
        <Anchor component={Link} to={`/case/${d.applicationId}`} size="sm">{t('admin.records.openApplication', { number: d.applicationNumber ?? '' })}</Anchor>
        <Anchor component={Link} to={historyLink('records', d.id)} size="sm">{t('admin.audit.history')}</Anchor>
      </Group>
      {!cancelled ? (
        <Group>
          <Button onClick={() => setEditing(true)}>{t('admin.records.correct')}</Button>
          <Button color="danger" variant="light" onClick={() => setCancelling(true)}>{t('admin.records.cancel')}</Button>
        </Group>
      ) : null}

      <Title order={4}>{t('admin.records.certificates')}</Title>
      {current && !current.hasPdf && !cancelled ? (
        <Alert color="orange" variant="light">
          <Stack gap="xs" align="flex-start">
            {t('admin.records.pdfMissing', { number: current.certificateNumber })}
            <Button size="xs" loading={busy === 'pdf'} onClick={() => void generate()}>{t('admin.records.generatePdf')}</Button>
          </Stack>
        </Alert>
      ) : null}
      <Table withTableBorder>
        <Table.Tbody>
          {d.certificates.map((c) => (
            <Table.Tr key={c.id}>
              <Table.Td><Text ff="monospace" size="sm">{c.certificateNumber}</Text></Table.Td>
              <Table.Td>{formatDate(c.issuedAt)}</Table.Td>
              <Table.Td>
                {c.revokedAt ? (
                  <Stack gap={0}>
                    <Text size="sm" c="danger">{t(`admin.records.revoked.${c.revokeReason ?? 'reissued'}`)}</Text>
                    <Text size="xs" c="dimmed">{formatDate(c.revokedAt)}{c.revokedByName ? ` · ${c.revokedByName}` : ''}</Text>
                    {c.replacedByNumber ? <Text size="xs" ff="monospace">{`→ ${c.replacedByNumber}`}</Text> : null}
                  </Stack>
                ) : c.hasPdf ? (
                  <Button size="xs" variant="light" loading={busy === 'download'} onClick={() => void download()}>{t('admin.records.download')}</Button>
                ) : <Text size="sm" c="dimmed">{t('admin.records.noPdf')}</Text>}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>

      <Title order={4}>{t('admin.records.history')}</Title>
      {d.history.length === 0 ? <Text size="sm" c="dimmed">{t('admin.records.noHistory')}</Text> : historyChanges(d).map((h) => (
        <Stack key={h.changedAt} gap={4}>
          <Text size="sm" fw={600}>{formatDate(h.changedAt)} · {h.changedByName ?? t('admin.audit.system')}</Text>
          {h.changes.map((c) => (
            <Text key={c.field} size="sm"><Code>{c.field}</Code> {formatValue(c.before)} → {formatValue(c.after)}</Text>
          ))}
        </Stack>
      ))}

      <RecordEditModal record={d} opened={editing} onClose={() => setEditing(false)} onDone={() => { setEditing(false); onChanged(); }} onPartial={onChanged} />
      <PublishModal record={d} opened={toggling} onClose={() => setToggling(false)} onDone={() => { setToggling(false); onChanged(); }} />
      <RecordCancelModal recordPk={d.id} recordId={d.recordId} opened={cancelling} onClose={() => setCancelling(false)}
        onDone={() => { setCancelling(false); onChanged(); }} />
    </Stack>
  );
}

const REASON_MIN = 5;

function PublishModal({ record, opened, onClose, onDone }: { record: RecordDetail; opened: boolean; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const hiding = record.published;
  const short = reasonLength(reason) < REASON_MIN;
  const close = () => { setReason(''); setTried(false); setError(null); onClose(); };
  const submit = async () => {
    setTried(true);
    if (short) return;
    setBusy(true);
    setError(null);
    try {
      await setRecordPublished(record.id, !hiding, reason);
      notifications.show({ color: 'teal', message: t('admin.records.publishedDone') });
      setReason('');
      setTried(false);
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal opened={opened} onClose={close} title={t(hiding ? 'admin.records.hideTitle' : 'admin.records.showTitle', { id: record.recordId })}>
      <Stack>
        <Text size="sm">{t(hiding ? 'admin.records.hideInfo' : 'admin.records.showInfo')}</Text>
        <Textarea label={t('admin.records.reason')} required autosize minRows={2} maxLength={500} value={reason}
          onChange={(e) => setReason(e.currentTarget.value)} error={tried && short ? t('admin.records.reasonShort') : undefined} />
        {error ? <Alert color="danger" variant="light">{errorMessage(error)}</Alert> : null}
        <Group justify="flex-end">
          <Button variant="default" onClick={close}>{t('app.cancel')}</Button>
          <Button loading={busy} onClick={() => void submit()}>{t(hiding ? 'admin.records.hide' : 'admin.records.show')}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
