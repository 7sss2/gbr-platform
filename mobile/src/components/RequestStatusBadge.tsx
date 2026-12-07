import { requestStatusLabel, requestStatusTone } from '../lib/requestStatus';
import type { RequestStatus } from '../lib/requests';
import { Badge } from './ui';

/** Applicant wording by default; `short` gives the admin label. */
export function RequestStatusBadge({ status, short = false }: { status: RequestStatus; short?: boolean }) {
  const tone = requestStatusTone(status);
  return <Badge label={requestStatusLabel(status, short)} fg={tone.fg} bg={tone.bg} />;
}
