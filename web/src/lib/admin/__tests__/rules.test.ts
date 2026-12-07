import { currentVersionId, sortVersions, type RuleVersion } from '../rules';

vi.mock('../../supabase', () => ({ supabase: {} }));

const v = (id: string, publishedAt: string | null): RuleVersion => ({ id, version: id, body: {}, publishedAt });

test('drafts come first, then published versions from newest', () => {
  const list = [v('1.0', '2026-01-01T00:00:00Z'), v('3.0', null), v('2.0', '2026-06-01T00:00:00Z')];
  expect(sortVersions(list).map((x) => x.id)).toEqual(['3.0', '2.0', '1.0']);
});

test('the current version is the latest one already published', () => {
  const list = [v('1.0', '2026-01-01T00:00:00Z'), v('2.0', '2026-06-01T00:00:00Z'), v('3.0', null)];
  expect(currentVersionId(list, new Date('2026-10-13T00:00:00Z'))).toBe('2.0');
  expect(currentVersionId([v('3.0', null)])).toBeNull();
});
