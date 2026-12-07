import { colors } from '../theme';
import i18n from './i18n';
import type { RequestStatus } from './requests';

const TONES: Record<RequestStatus, { fg: string; bg: string }> = {
  unseen: { fg: colors.muted, bg: colors.chip },
  in_review: { fg: colors.warning, bg: colors.warningBg },
  accepted: { fg: colors.success, bg: colors.successBg },
  rejected: { fg: colors.danger, bg: colors.dangerBg },
};

/** The label follows the current language, so call it at render time. `short` is the admin wording. */
export function requestStatusLabel(status: RequestStatus, short = false): string {
  return i18n.t(short && status === 'accepted' ? 'requests.statusShort.accepted' : `requests.status.${status}`);
}

export const requestStatusTone = (status: RequestStatus) => TONES[status];
