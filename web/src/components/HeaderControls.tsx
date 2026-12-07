import { ActionIcon, Badge, Button, Group, Menu, SegmentedControl, Text, useComputedColorScheme, useMantineColorScheme } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { setLanguage, type Lang } from '../lib/i18n';
import { signOut } from '../lib/session';
import { type StaffUser } from '../lib/staffContext';
import { Logo } from './Logo';

export function Brand({ height = 40 }: { height?: number }) {
  const { t } = useTranslation();
  return (
    <Group gap={8} wrap="nowrap">
      <Logo variant="full" height={height} />
      <Text fw={600}>{t('app.subtitle')}</Text>
    </Group>
  );
}

export function LanguageSwitch() {
  const { t, i18n } = useTranslation();
  return (
    <SegmentedControl
      size="xs"
      aria-label={t('header.language')}
      value={i18n.language === 'ru' ? 'ru' : 'en'}
      onChange={(v) => setLanguage(v as Lang)}
      data={[{ value: 'ru', label: 'RU' }, { value: 'en', label: 'EN' }]}
    />
  );
}

export function ThemeToggle() {
  const { t } = useTranslation();
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme('light');
  return (
    <ActionIcon variant="default" size="lg" aria-label={t('header.theme')} title={t('header.theme')}
      onClick={() => setColorScheme(scheme === 'dark' ? 'light' : 'dark')}>
      {scheme === 'dark' ? '☀' : '☾'}
    </ActionIcon>
  );
}

export function UserMenu({ user }: { user: StaffUser }) {
  const { t } = useTranslation();
  const roles = ['super_admin'];
  return (
    <Menu position="bottom-end" width={260}>
      <Menu.Target>
        <Button variant="subtle" color="gray">{user.email}</Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{t('header.account')}</Menu.Label>
        <Group gap={4} px="sm" pb="xs">
          {roles.map((r) => <Badge key={r} variant="light">{t(`role.${r}`)}</Badge>)}
        </Group>
        <Menu.Divider />
        <Menu.Item onClick={() => void signOut()}>{t('auth.signOut')}</Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}

export function SectionSwitch() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return (
    <SegmentedControl
      size="xs"
      aria-label={t('header.section')}
      value={pathname.startsWith('/admin') ? 'admin' : 'requests'}
      onChange={(v) => navigate(v === 'admin' ? '/admin' : '/requests')}
      data={[{ value: 'requests', label: t('header.requests') }, { value: 'admin', label: t('header.controlCenter') }]}
    />
  );
}
