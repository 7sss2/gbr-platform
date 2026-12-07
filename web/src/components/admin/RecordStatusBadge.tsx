import { Badge } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import type { RecordStatus } from '../../lib/admin/records';

const COLORS: Record<RecordStatus, string> = { verified: 'teal', active: 'teal', updated: 'blue', superseded: 'gray', cancelled: 'danger' };

export function RecordStatusBadge({ status }: { status: RecordStatus }) {
  const { t } = useTranslation();
  return <Badge variant="light" color={COLORS[status]}>{t(`admin.records.status.${status}`)}</Badge>;
}
