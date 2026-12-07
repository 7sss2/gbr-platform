import { formatProblem, previewFormat } from '../formats';

test('previewFormat mirrors format_identifier in SQL', () => {
  expect(previewFormat('GBR-WR-{YYYY}-{CC}-{SEQ6}', { year: 2026, cc: 'KZ', seq: 42 })).toBe('GBR-WR-2026-KZ-000042');
  expect(previewFormat('GBR-C-{YYYY}-{SEQ3}', { year: 2026, cc: 'KZ', seq: 12345 })).toBe('GBR-C-2026-12345');
});

test('formatProblem enforces the placeholders each format needs', () => {
  expect(formatProblem('record_id_format', 'GBR-{YYYY}-{SEQ6}')).toBe('missing_country');
  expect(formatProblem('record_id_format', 'GBR-{CC}-{SEQ6}')).toBe('missing_year');
  expect(formatProblem('certificate_number_format', 'GBR-{YYYY}')).toBe('missing_seq');
  expect(formatProblem('certificate_number_format', 'GBR-{YYYY}-{SEQ0}')).toBe('missing_seq');
  expect(formatProblem('certificate_number_format', 'GBR-C-{YYYY}-{SEQ7}')).toBeNull();
});
