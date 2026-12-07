import { Container, Paper, Stack, Text, Title } from '@mantine/core';
import { consentValues } from '@shared/consent';
import { useTranslation } from 'react-i18next';
import { Brand } from '../components/HeaderControls';
import { ErrorState, Loading } from '../components/LoadState';
import { getCurrentPolicy } from '../lib/consent';
import { useLoad } from '../lib/useLoad';

type Section = { title: string; body: string };

export function PrivacyPage() {
  const { t } = useTranslation();
  const policy = useLoad(getCurrentPolicy, []);
  const sections = Object.values(t('privacy.sections', { returnObjects: true, ...consentValues() }) as Record<string, Section>);

  return (
    <Container size="sm" py="xl">
      <Paper withBorder p="xl" radius="lg">
        <Stack>
          <Brand />
          <Title order={2}>{t('privacy.title')}</Title>
          {policy.loading && !policy.data ? <Loading /> : null}
          {policy.error && !policy.data ? <ErrorState error={policy.error} onRetry={policy.reload} /> : null}
          {policy.data ? <Text size="sm" c="dimmed">{t('privacy.version', { version: policy.data.version })}</Text> : null}
          {sections.map((sec) => (
            <Stack key={sec.title} gap={4}>
              <Title order={4}>{sec.title}</Title>
              <Text size="sm">{sec.body}</Text>
            </Stack>
          ))}
          <Title order={4}>{t('privacy.requestsTitle')}</Title>
          <Text size="sm">{t('privacy.requestsBody')}</Text>
        </Stack>
      </Paper>
    </Container>
  );
}
