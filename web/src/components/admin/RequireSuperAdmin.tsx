import { Alert, Anchor, Stack } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { Link, Outlet } from 'react-router';
import { useStaffUser } from '../../lib/staffContext';

/** UI guard only: every Control Center write is also refused by the database for non-admins. */
export function RequireSuperAdmin() {
  const { t } = useTranslation();
  const user = useStaffUser();
  if (user.kind.isAdmin) return <Outlet />;
  return (
    <Alert color="danger" variant="light">
      <Stack gap="xs" align="flex-start">
        {t('admin.onlySuperAdmin')}
        <Anchor component={Link} to="/queue">{t('admin.backToQueue')}</Anchor>
      </Stack>
    </Alert>
  );
}
