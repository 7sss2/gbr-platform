import { freeTypes, matrixProblems, type RequirementDraft } from '../matrix';

const row = (key: string, evidence_type: RequirementDraft['evidence_type'], min_count = 1): RequirementDraft =>
  ({ key, evidence_type, min_count, required: true, description: {} });

test('duplicates, missing types and bad counts are reported per row', () => {
  const p = matrixProblems([row('a', 'video'), row('b', 'video'), row('c', null), row('d', 'photo', -1), row('e', 'document', 1.5)]);
  expect(p.get('a')).toBeUndefined();
  expect(p.get('b')).toBe('duplicate');
  expect(p.get('c')).toBe('type');
  expect(p.get('d')).toBe('count');
  expect(p.get('e')).toBe('count');
});

test('a clean matrix has no problems', () => {
  expect(matrixProblems([row('a', 'video'), row('b', 'photo', 0)]).size).toBe(0);
});

test('freeTypes offers the row its own type plus the unused ones', () => {
  expect(freeTypes([row('a', 'video'), row('b', 'photo')], 'b')).toEqual(['photo', 'document', 'protocol', 'other']);
});
