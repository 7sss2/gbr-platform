import { Badge } from '@mantine/core';
import type { RequestStatus } from '@shared/requests';
import { useTranslation } from 'react-i18next';

const COLORS: Record<RequestStatus, string> = { unseen: 'gray', in_review: 'yellow', accepted: 'teal', rejected: 'danger' };

/** Admin lists use the short «Принято» / "Accepted". */
export function RequestStatusBadge({ status }: { status: RequestStatus }) {
  const { t } = useTranslation();
  return (
    <Badge color={COLORS[status]} variant="light" style={{ flexShrink: 0 }} styles={{ label: { overflow: 'visible' } }}>
      {t(status === 'accepted' ? 'requests.statusShort.accepted' : `requests.status.${status}`)}
    </Badge>
  );
}
