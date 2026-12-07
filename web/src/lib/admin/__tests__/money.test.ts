import { fromCents, toCents } from '../money';

test('toCents accepts dot, comma and spaces as typed in EN and RU', () => {
  expect(toCents('150')).toBe(15000);
  expect(toCents('150.5')).toBe(15050);
  expect(toCents('150,50')).toBe(15050);
  expect(toCents(' 1 500,00 ')).toBe(150000);
  expect(toCents('1 500')).toBe(150000);
  expect(toCents('0')).toBe(0);
});

test('toCents refuses what is not a non-negative amount with at most two decimals', () => {
  for (const bad of ['', ' ', '-1', '1.234', 'abc', '1,2,3', '1e3', '99999999']) expect(toCents(bad)).toBeNull();
});

test('fromCents prints major units without trailing zeros noise', () => {
  expect(fromCents(15000)).toBe('150');
  expect(fromCents(15050)).toBe('150.50');
  expect(fromCents(5)).toBe('0.05');
});
