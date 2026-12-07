import { Button, Center, Paper, Stack, Text, Title } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { signOut } from '../lib/session';

export function NoAccessPage() {
  const { t } = useTranslation();
  return (
    <Center mih="100vh" p="md">
      <Paper withBorder p="xl" radius="lg" w={440}>
        <Stack>
          <Title order={3}>{t('auth.noAccessTitle')}</Title>
          <Text>{t('auth.noAccessBody')}</Text>
          <Button variant="default" onClick={() => void signOut()}>{t('auth.signOut')}</Button>
        </Stack>
      </Paper>
    </Center>
  );
}
