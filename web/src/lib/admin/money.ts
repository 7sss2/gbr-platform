const MAX_CENTS = 2_147_483_647; // Postgres integer

/** "150", "150.5", "1 500,00" → cents; null when it is not a non-negative amount with at most two decimals. */
export function toCents(input: string): number | null {
  const s = input.replace(/[\s ]/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return cents <= MAX_CENTS && Number(whole) < 1_000_000 ? cents : null;
}

export function fromCents(cents: number): string {
  const whole = Math.floor(cents / 100);
  const frac = cents % 100;
  return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, '0')}`;
}
