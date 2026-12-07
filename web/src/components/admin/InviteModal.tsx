import { Button, Group, Modal, SegmentedControl, Stack, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ADMIN_ROLE, inviteNotice, inviteStaff } from '../../lib/admin/staff';
import { errorMessage } from '../../lib/errors';

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function InviteModal({ opened, onClose, onDone }: { opened: boolean; onClose: () => void; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const [email, setEmail] = useState('');
  const [locale, setLocale] = useState<'en' | 'ru'>(i18n.language === 'ru' ? 'ru' : 'en');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);

  const clean = email.trim().toLowerCase();
  const emailProblem = !EMAIL.test(clean);

  const close = () => {
    setEmail(''); setTried(false);
    onClose();
  };

  const send = async () => {
    setTried(true);
    if (emailProblem) return;
    setBusy(true);
    try {
      const res = await inviteStaff({ email: clean, locale });
      const notice = inviteNotice(res.status);
      notifications.show({ color: notice.color, message: t(notice.key, { email: clean }) });
      onDone();
      close();
    } catch (e) {
      notifications.show({ color: 'danger', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened={opened} onClose={close} title={t('admin.staff.inviteTitle')} centered>
      <Stack>
        <TextInput label={t('admin.staff.inviteEmail')} type="email" value={email} onChange={(e) => setEmail(e.currentTarget.value)}
          error={tried && emailProblem ? t('admin.problems.email') : undefined} />
        <Text size="sm">{t('admin.staff.inviteRoles')}: {t(`role.${ADMIN_ROLE}`)}</Text>
        <Stack gap={4}>
          <Text size="sm" fw={500}>{t('admin.staff.inviteLanguage')}</Text>
          <SegmentedControl value={locale} onChange={(v) => setLocale(v as 'en' | 'ru')}
            data={[{ value: 'ru', label: 'Русский' }, { value: 'en', label: 'English' }]} />
        </Stack>
        <Group justify="flex-end">
          <Button variant="default" onClick={close}>{t('app.cancel')}</Button>
          <Button onClick={() => void send()} loading={busy}>{t('admin.staff.inviteSend')}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
