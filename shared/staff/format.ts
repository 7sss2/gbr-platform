export type ViewerKind = 'image' | 'video' | 'document';

export function daysInReview(submittedAt: string | null, now = Date.now()): number {
  if (!submittedAt) return 0;
  return Math.max(0, Math.floor((now - Date.parse(submittedAt)) / 86400000));
}

export const dueAt = (days: number | null, now = Date.now()): string | null =>
  days === null ? null : new Date(now + days * 86400000).toISOString();

export const viewerKind = (mime: string): ViewerKind =>
  mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : 'document';
