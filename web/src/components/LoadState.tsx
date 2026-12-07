import { Alert, Button, Center, Loader, Stack } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '../lib/errors';

export function Loading() {
  const { t } = useTranslation();
  return (
    <Center py="xl" aria-label={t('app.loading')}>
      <Loader />
    </Center>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <Alert color="danger" variant="light">
      <Stack gap="sm" align="flex-start">
        {errorMessage(error)}
        <Button size="xs" variant="light" color="danger" onClick={onRetry}>{t('app.retry')}</Button>
      </Stack>
    </Alert>
  );
}
