import { replaceRequirements, saveCategory, toCategory } from '../categories';

const mockRpc = vi.fn();
vi.mock('../../supabase', () => ({ supabase: { rpc: (...a: unknown[]) => mockRpc(...a), from: () => ({ insert: () => ({ error: null }) }) } }));
const mockCall = vi.fn();
vi.mock('../../functions', () => ({ callFunction: (...a: unknown[]) => mockCall(...a) }));
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn() } }));

test('toCategory maps a row with an embedded requirement count', () => {
  const c = toCategory({
    id: 'c1', slug: 'sport', name: { en: 'Sport', ru: 'Спорт', de: 'x' }, description: {},
    fee_individual: 15000, fee_organization: 50000, currency: 'USD', min_witnesses: 2, active: true,
    created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-13T10:00:00.123456+00:00', sort_order: null,
    category_requirements: [{ count: 3 }],
  });
  expect(c).toEqual({
    id: 'c1', slug: 'sport', name: { en: 'Sport', ru: 'Спорт' }, description: {},
    feeIndividual: 15000, feeOrganization: 50000, currency: 'USD', minWitnesses: 2, active: true,
    updatedAt: '2026-10-13T10:00:00.123456+00:00', requirementCount: 3,
  });
});

test('toCategory without an embedded count reports 0', () => {
  expect(toCategory({
    id: 'c1', slug: 's', name: {}, description: {}, fee_individual: 0, fee_organization: 0, currency: 'USD',
    min_witnesses: 0, active: false, created_at: '', updated_at: 't', sort_order: null,
  }).requirementCount).toBe(0);
});

const input = { slug: 's', name: { en: 'S' }, description: {}, feeIndividual: 0, feeOrganization: 0, currency: 'USD', minWitnesses: 0, active: true };
const catRow = { id: 'c1', slug: 's', name: {}, description: {}, fee_individual: 0, fee_organization: 0, currency: 'USD', min_witnesses: 0, active: true, created_at: '', updated_at: 't', sort_order: null };

test('a saved category asks for a site rebuild; requirements are not on the site, so they do not', async () => {
  const rebuilds = () => mockCall.mock.calls.filter((c) => c[0] === 'site-rebuild').length;
  mockCall.mockReset();
  mockCall.mockResolvedValue({});
  mockRpc.mockResolvedValue({ data: catRow, error: null });
  await saveCategory(null, input, null);
  mockRpc.mockResolvedValue({ data: 't2', error: null });
  expect(rebuilds()).toBe(1);
  await replaceRequirements('c1', [], 't');
  expect(rebuilds()).toBe(1);
  mockCall.mockClear();
  mockRpc.mockResolvedValue({ data: null, error: new Error('boom') });
  await expect(saveCategory(null, input, null)).rejects.toThrow('boom');
  await expect(replaceRequirements('c1', [], 't')).rejects.toThrow('boom');
  expect(rebuilds()).toBe(0);
});
