import { Anchor, Container, List, Paper, Stack, Text, Title } from '@mantine/core';
import { OPERATOR } from '@shared/consent';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Brand } from '../components/HeaderControls';

/** Public page the Google Play listing links to: how to delete a GBR account with or without the app. */
export function DeleteAccountPage() {
  const { t } = useTranslation();
  const email = OPERATOR.contactEmail;
  const mailto = `mailto:${email}?subject=${encodeURIComponent(t('deleteAccount.mailSubject'))}`;
  const steps = Object.values(t('deleteAccount.inAppSteps', { returnObjects: true }) as Record<string, string>);

  return (
    <Container size="sm" py="xl">
      <Paper withBorder p="xl" radius="lg">
        <Stack>
          <Brand />
          <Title order={2}>{t('deleteAccount.title')}</Title>
          <Text size="sm">{t('deleteAccount.intro')}</Text>

          <Title order={4}>{t('deleteAccount.inAppTitle')}</Title>
          <List type="ordered" size="sm" spacing={4}>
            {steps.map((step) => <List.Item key={step}>{step}</List.Item>)}
          </List>

          <Title order={4}>{t('deleteAccount.byEmailTitle')}</Title>
          <Text size="sm">{t('deleteAccount.byEmailBody', { email })}</Text>
          <Anchor href={mailto} size="sm" fw={600}>{email}</Anchor>

          <Title order={4}>{t('deleteAccount.deletedTitle')}</Title>
          <Text size="sm">{t('deleteAccount.deletedBody')}</Text>

          <Title order={4}>{t('deleteAccount.keptTitle')}</Title>
          <Text size="sm">{t('deleteAccount.keptBody')}</Text>

          <Anchor component={Link} to="/privacy" size="sm">{t('deleteAccount.privacyLink')}</Anchor>
        </Stack>
      </Paper>
    </Container>
  );
}
