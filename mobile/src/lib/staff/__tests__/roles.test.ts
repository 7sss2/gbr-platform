jest.mock('../../supabase', () => ({ supabase: {} }));
import { staffKind } from '../roles';

test('only a super admin gets staff mode', () => {
  expect(staffKind([])).toBeNull();
  expect(staffKind(['expert', 'committee', 'finance', 'country_officer'])).toBeNull();
  expect(staffKind(['super_admin'])).toEqual({ isAdmin: true });
});
