import { Badge, Button, Group, Stack, Table, Text, TextInput, Title, UnstyledButton } from '@mantine/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { InviteModal } from '../../components/admin/InviteModal';
import { StaffDrawer } from '../../components/admin/StaffDrawer';
import { ErrorState, Loading } from '../../components/LoadState';
import { adminCount, filterStaff, invitePending, loadStaff } from '../../lib/admin/staff';
import { formatDate } from '../../lib/i18n';
import { useStaffUser } from '../../lib/staffContext';
import { useLoad } from '../../lib/useLoad';

export function StaffPage() {
  const { t } = useTranslation();
  const me = useStaffUser();
  const staff = useLoad(loadStaff, []);
  const [q, setQ] = useState('');
  const [inviting, setInviting] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  if (staff.error && !staff.data) return <ErrorState error={staff.error} onRetry={staff.reload} />;
  if (!staff.data) return <Loading />;
  const rows = filterStaff(staff.data, { q });
  const open = staff.data.find((s) => s.userId === openId) ?? null;

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>{t('admin.staff.title')}</Title>
        <Button onClick={() => setInviting(true)}>{t('admin.staff.invite')}</Button>
      </Group>
      <Group>
        <TextInput label={t('admin.staff.search')} value={q} onChange={(e) => setQ(e.currentTarget.value)} w={300} />
      </Group>
      {rows.length === 0 ? <Text c="dimmed">{t('admin.staff.empty')}</Text> : (
        <Table.ScrollContainer minWidth={860}>
          <Table highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('admin.staff.person')}</Table.Th>
                <Table.Th>{t('admin.staff.roles')}</Table.Th>
                <Table.Th>{t('admin.staff.mfa')}</Table.Th>
                <Table.Th>{t('admin.staff.lastSignIn')}</Table.Th>
                <Table.Th>{t('admin.staff.openCases')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((s) => (
                <Table.Tr key={s.userId}>
                  <Table.Td>
                    <UnstyledButton onClick={() => setOpenId(s.userId)}>
                      <Text fw={600}>{s.name ?? t('admin.staff.unnamed')}</Text>
                      <Text size="sm" c="dimmed">{s.email}</Text>
                    </UnstyledButton>
                  </Table.Td>
                  <Table.Td>
                    <Group gap={4}>{s.roles.map((r) => <Badge key={r} variant="light">{t(`role.${r}`)}</Badge>)}</Group>
                  </Table.Td>
                  <Table.Td>
                    <Badge variant="light" color={s.mfaEnabled ? 'teal' : 'gray'}>
                      {t(s.mfaEnabled ? 'admin.staff.mfaOn' : 'admin.staff.mfaOff')}
                    </Badge>
                  </Table.Td>
                  <Table.Td>{invitePending(s) || !s.lastSignInAt ? t('admin.staff.notSignedIn') : formatDate(s.lastSignInAt)}</Table.Td>
                  <Table.Td>{s.openCases}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      <InviteModal opened={inviting} onClose={() => setInviting(false)} onDone={staff.reload} />
      <StaffDrawer member={open} selfId={me.userId} admins={adminCount(staff.data)}
        onClose={() => setOpenId(null)} onChanged={staff.reload} />
    </Stack>
  );
}
