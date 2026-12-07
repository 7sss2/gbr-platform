import { Alert, Anchor, Box, FileInput, Image, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { checkImage, IMAGE_ACCEPT } from '../../lib/admin/images';
import { errorMessage } from '../../lib/errors';

interface Props {
  label: string; help: string; removeLabel: string;
  /** Path kept in the table, or null. */
  path: string | null; urlOf: (path: string) => string;
  upload: (file: File) => Promise<string>; onChange: (path: string | null) => void;
}

/** One image: pick a file (uploaded at once, size and type are checked first), see it, remove it. */
export function ImagePicker({ label, help, removeLabel, path, urlOf, upload, onChange }: Props) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const pick = async (file: File | null) => {
    if (!file) return;
    setError(null);
    const problem = checkImage(file);
    if (problem) {
      setError(new Error(problem));
      return;
    }
    setBusy(true);
    try {
      onChange(await upload(file));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack gap="xs">
      <FileInput label={label} description={help} accept={IMAGE_ACCEPT} value={null} clearable={false}
        placeholder={busy ? t('admin.news.uploading') : undefined} disabled={busy} onChange={(f) => void pick(f)} />
      {error ? <Alert color="danger" variant="light">{errorMessage(error)}</Alert> : null}
      {path ? (
        <Box>
          <Image src={urlOf(path)} alt="" h={140} w="auto" fit="contain" radius="sm" />
          <Text size="sm"><Anchor component="button" type="button" onClick={() => onChange(null)}>{removeLabel}</Anchor></Text>
        </Box>
      ) : null}
    </Stack>
  );
}
