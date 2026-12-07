import { daysInReview, dueAt, viewerKind } from '../format';

test('daysInReview counts whole days, never negative', () => {
  const now = Date.parse('2026-10-08T12:00:00Z');
  expect(daysInReview('2026-10-05T13:00:00Z', now)).toBe(2);
  expect(daysInReview('2026-10-09T00:00:00Z', now)).toBe(0);
  expect(daysInReview(null, now)).toBe(0);
});

test('dueAt adds days or returns null', () => {
  expect(dueAt(14, Date.parse('2026-10-01T00:00:00Z'))).toBe('2026-10-15T00:00:00.000Z');
  expect(dueAt(null)).toBeNull();
});

test('viewerKind by mime type', () => {
  expect(viewerKind('image/png')).toBe('image');
  expect(viewerKind('video/mp4')).toBe('video');
  expect(viewerKind('application/pdf')).toBe('document');
});
