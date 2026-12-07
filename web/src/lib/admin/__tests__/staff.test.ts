import { adminCount, filterStaff, invitePending, inviteNotice, removalBlock, type StaffMember } from '../staff';

vi.mock('../../supabase', () => ({ supabase: {} }));

const m = (userId: string, roles: StaffMember['roles'], over: Partial<StaffMember> = {}): StaffMember => ({
  userId, email: `${userId}@gbr.test`, name: null, roles, countryCode: null, lastSignInAt: null, invitedAt: null,
  mfaEnabled: false, openCases: 0, hasPassword: true, ...over,
});

test('filterStaff matches name or e-mail, case-insensitively', () => {
  const list = [m('ann', ['super_admin'], { name: 'Anna Ivanova' }), m('bob', ['super_admin'])];
  expect(filterStaff(list, { q: 'ivan' }).map((x) => x.userId)).toEqual(['ann']);
  expect(filterStaff(list, { q: 'BOB@' }).map((x) => x.userId)).toEqual(['bob']);
  expect(filterStaff(list, { q: '' }).map((x) => x.userId)).toEqual(['ann', 'bob']);
});

test('removalBlock protects the own and the last super admin role', () => {
  const me = m('me', ['super_admin']);
  const other = m('other', ['super_admin']);
  expect(removalBlock(me, [], { selfId: 'me', admins: 2 })).toBe('self');
  expect(removalBlock(other, [], { selfId: 'me', admins: 1 })).toBe('last');
  expect(removalBlock(other, [], { selfId: 'me', admins: 2 })).toBeNull();
  expect(removalBlock(other, ['super_admin'], { selfId: 'me', admins: 1 })).toBeNull();
});

test('adminCount counts super admins', () => {
  expect(adminCount([m('a', ['super_admin']), m('b', []), m('c', ['super_admin'])])).toBe(2);
});

test('an invitation is pending until the member signed in and chose a password', () => {
  expect(invitePending(m('a', ['super_admin']))).toBe(true);
  expect(invitePending(m('b', ['super_admin'], { lastSignInAt: '2026-10-01T10:00:00Z' }))).toBe(false);
  expect(invitePending(m('c', ['super_admin'], { lastSignInAt: '2026-10-01T10:00:00Z', hasPassword: false }))).toBe(true);
});

test('roles_granted is reported in yellow, the other results in teal', () => {
  expect(inviteNotice('roles_granted')).toEqual({ key: 'admin.staff.rolesGranted', color: 'yellow' });
  expect(inviteNotice('invited')).toEqual({ key: 'admin.staff.invited', color: 'teal' });
  expect(inviteNotice('reinvited')).toEqual({ key: 'admin.staff.reinvited', color: 'teal' });
});
