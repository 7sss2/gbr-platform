import { ActionIcon, Indicator, Popover, ScrollArea, Text, UnstyledButton } from '@mantine/core';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { formatDate } from '../lib/i18n';
import {
  loadNotifications, markRead, notificationLink, notificationText, unreadCount, type StaffNotification,
} from '../lib/notifications';
import { useStaffUser } from '../lib/staffContext';
import { Loading } from './LoadState';

const POLL_MS = 60_000;

export function NotificationsBell() {
  const { t } = useTranslation();
  const { userId } = useStaffUser();
  const navigate = useNavigate();
  const [opened, setOpened] = useState(false);
  const [count, setCount] = useState(0);
  const [items, setItems] = useState<StaffNotification[] | null>(null);

  const refresh = useCallback(() => { unreadCount(userId).then(setCount, () => {}); }, [userId]);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, POLL_MS);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [refresh]);

  useEffect(() => {
    if (!opened) { setItems(null); return; }
    loadNotifications().then(setItems, () => setItems([]));
  }, [opened]);

  const open = async (n: StaffNotification) => {
    setOpened(false);
    if (!n.read_at) {
      await markRead(n.id).catch(() => {});
      refresh();
    }
    const link = notificationLink(n);
    if (link) navigate(link);
  };

  return (
    <Popover opened={opened} onChange={setOpened} width={360} position="bottom-end" shadow="md">
      <Popover.Target>
        <Indicator label={count} size={16} disabled={!count} color="danger.8" offset={4}>
          <ActionIcon variant="default" size="lg" aria-label={t('notifications.title')} onClick={() => setOpened((o) => !o)}>
            🔔
          </ActionIcon>
        </Indicator>
      </Popover.Target>
      <Popover.Dropdown p={0}>
        <ScrollArea.Autosize mah={420}>
          {items === null ? <Loading />
            : items.length === 0 ? <Text p="md" size="sm" c="dimmed">{t('notifications.empty')}</Text>
            : items.map((n) => (
              <UnstyledButton key={n.id} onClick={() => void open(n)} p="sm" w="100%"
                style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
                <Text size="sm" fw={n.read_at ? 400 : 700}>{notificationText(n)}</Text>
                <Text size="xs" c="dimmed">{formatDate(n.created_at)}</Text>
              </UnstyledButton>
            ))}
        </ScrollArea.Autosize>
      </Popover.Dropdown>
    </Popover>
  );
}
