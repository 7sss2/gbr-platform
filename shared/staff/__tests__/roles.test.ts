import { staffKind } from '../roles';

test('only super_admin makes someone staff', () => {
  expect(staffKind([])).toBeNull();
  expect(staffKind(['country_officer'])).toBeNull();
  expect(staffKind(['finance'])).toBeNull();
  expect(staffKind(['committee'])).toBeNull();
  expect(staffKind(['expert'])).toBeNull();
  expect(staffKind(['super_admin'])).toEqual({ isAdmin: true });
  expect(staffKind(['expert', 'super_admin'])).toEqual({ isAdmin: true });
});
