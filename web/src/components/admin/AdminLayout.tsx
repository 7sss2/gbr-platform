import { Box, Group, NavLink, Stack } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { Link, Outlet, useLocation } from 'react-router';

const ITEMS = [
  { to: '/admin/categories', key: 'categories' },
  { to: '/admin/rules', key: 'rules' },
  { to: '/admin/staff', key: 'staff' },
  { to: '/admin/settings', key: 'settings' },
  { to: '/admin/records', key: 'records' },
  { to: '/admin/news', key: 'news' },
  { to: '/admin/audit', key: 'audit' },
] as const;

export function AdminLayout() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  return (
    <Group align="flex-start" gap="xl" wrap="nowrap">
      <Stack component="nav" aria-label={t('admin.menu')} gap={4} w={220} style={{ flexShrink: 0 }}>
        {ITEMS.map((i) => (
          <NavLink key={i.key} component={Link} to={i.to} label={t(`admin.nav.${i.key}`)}
            active={pathname === i.to || pathname.startsWith(`${i.to}/`)} />
        ))}
      </Stack>
      <Box style={{ flex: 1, minWidth: 0 }}>
        <Outlet />
      </Box>
    </Group>
  );
}
