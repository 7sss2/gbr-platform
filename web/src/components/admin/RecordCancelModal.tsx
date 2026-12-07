import { Alert, Button, Group, Modal, Stack, Textarea, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cancelRecord, reasonLength } from '../../lib/admin/records';
import { errorMessage } from '../../lib/errors';

const REASON_MIN = 5;
const REASON_MAX = 500;

interface Props { recordPk: string; recordId: string; opened: boolean; onClose: () => void; onDone: () => void }

/** Cancelling is final, so the button waits for the reason and the Record ID typed out. */
export function RecordCancelModal({ recordPk, recordId, opened, onClose, onDone }: Props) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const ready = reasonLength(reason) >= REASON_MIN && typed.trim() === recordId;

  const close = () => {
    setReason('');
    setTyped('');
    setError(null);
    onClose();
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await cancelRecord(recordPk, reason);
      notifications.show({ color: 'danger', message: t('admin.records.cancelled', { id: recordId }) });
      setReason('');
      setTyped('');
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened={opened} onClose={close} title={t('admin.records.cancelTitle', { id: recordId })}>
      <Stack>
        <Alert color="danger" variant="light">{t('admin.records.cancelWarning')}</Alert>
        <Textarea label={t('admin.records.reason')} required autosize minRows={2} maxLength={REASON_MAX} value={reason}
          onChange={(e) => { const v = e.currentTarget.value; setReason(v); }} />
        <TextInput label={t('admin.records.typeRecordId', { id: recordId })} value={typed} autoComplete="off"
          onChange={(e) => { const v = e.currentTarget.value; setTyped(v); }} />
        {error ? <Alert color="danger" variant="light">{errorMessage(error)}</Alert> : null}
        <Group justify="flex-end">
          <Button variant="default" onClick={close}>{t('app.cancel')}</Button>
          <Button color="danger" loading={busy} disabled={!ready} onClick={() => void submit()}>{t('admin.records.cancelConfirm')}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
