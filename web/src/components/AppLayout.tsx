import { Anchor, AppShell, Container, Group } from '@mantine/core';
import { Link, Outlet } from 'react-router';
import { homePath } from '../lib/staff';
import { useStaffUser } from '../lib/staffContext';
import { Brand, LanguageSwitch, SectionSwitch, ThemeToggle, UserMenu } from './HeaderControls';
import { NotificationsBell } from './NotificationsBell';

export function AppLayout() {
  const user = useStaffUser();
  return (
    <AppShell header={{ height: 60 }} padding="lg">
      <AppShell.Header>
        <Group h="100%" px="lg" justify="space-between" wrap="nowrap">
          <Anchor component={Link} to={homePath()} underline="never" c="inherit"><Brand /></Anchor>
          <Group gap="sm" wrap="nowrap">
            <SectionSwitch />
            <NotificationsBell />
            <LanguageSwitch />
            <ThemeToggle />
            <UserMenu user={user} />
          </Group>
        </Group>
      </AppShell.Header>
      <AppShell.Main>
        <Container size="xl" px={0}>
          <Outlet />
        </Container>
      </AppShell.Main>
    </AppShell>
  );
}
