import { Alert, Button, Drawer, Group, Modal, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { invitePending, inviteNotice, inviteStaff, removalBlock, setRoles, type StaffMember } from '../../lib/admin/staff';
import { errorMessage } from '../../lib/errors';

export function StaffDrawer({ member, selfId, admins, onClose, onChanged }: {
  member: StaffMember | null; selfId: string; admins: number;
  onClose: () => void; onChanged: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!member) return null;
  const removeAllBlock = removalBlock(member, [], { selfId, admins });

  const removeAll = async () => {
    setConfirming(false);
    setBusy(true);
    try {
      await setRoles(member.userId, []);
      notifications.show({ color: 'teal', message: t('admin.saved') });
      onChanged();
      onClose();
    } catch (e) {
      notifications.show({ color: 'danger', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setBusy(true);
    try {
      const res = await inviteStaff({ email: member.email, locale: i18n.language === 'ru' ? 'ru' : 'en' });
      const notice = inviteNotice(res.status);
      notifications.show({ color: notice.color, message: t(notice.key, { email: member.email }) });
      onChanged();
    } catch (e) {
      notifications.show({ color: 'danger', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const blockText = removeAllBlock === 'self' ? t('admin.staff.selfAdmin') : removeAllBlock === 'last' ? t('admin.staff.lastAdmin') : null;

  return (
    <Drawer opened onClose={onClose} position="right" title={member.name ?? member.email}>
      <Stack>
        <Text size="sm" c="dimmed">{member.email}</Text>
        <Text size="sm">{t('admin.staff.roles')}: {member.roles.map((r) => t(`role.${r}`)).join(', ')}</Text>
        {blockText ? <Alert variant="light">{blockText}</Alert> : null}
        <Group>
          {invitePending(member) ? <Button variant="light" onClick={() => void resend()} loading={busy}>{t('admin.staff.resend')}</Button> : null}
        </Group>
        <Button variant="subtle" color="danger" w="fit-content" disabled={!!removeAllBlock} onClick={() => setConfirming(true)}>
          {t('admin.staff.removeAll')}
        </Button>
      </Stack>

      <Modal opened={confirming} onClose={() => setConfirming(false)} centered title={t('admin.staff.removeAllTitle')}>
        <Text mb="md">{t('admin.staff.removeAllBody', { email: member.email })}</Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={() => setConfirming(false)}>{t('app.cancel')}</Button>
          <Button color="danger" onClick={() => void removeAll()}>{t('admin.staff.removeAll')}</Button>
        </Group>
      </Modal>
    </Drawer>
  );
}
