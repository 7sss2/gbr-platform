import { clampPage, isIsoDate, MAX_PAGE } from '../query';

test('isIsoDate accepts only YYYY-MM-DD', () => {
  expect(isIsoDate('2026-10-14')).toBe(true);
  expect(isIsoDate('yesterday')).toBe(false);
  expect(isIsoDate('2026-1-4')).toBe(false);
  expect(isIsoDate('')).toBe(false);
});

test('clampPage keeps pages between 1 and MAX_PAGE', () => {
  expect(clampPage(null)).toBe(1);
  expect(clampPage('-3')).toBe(1);
  expect(clampPage('abc')).toBe(1);
  expect(clampPage('7')).toBe(7);
  expect(clampPage('99999999')).toBe(MAX_PAGE);
});

test('isIsoDate refuses dates that do not exist', () => {
  expect(isIsoDate('2026-02-30')).toBe(false);
  expect(isIsoDate('2026-13-40')).toBe(false);
  expect(isIsoDate('2028-02-29')).toBe(true);
});
