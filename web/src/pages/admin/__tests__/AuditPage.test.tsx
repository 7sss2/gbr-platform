import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { loadAudit, loadAuditEntities, type AuditEntry } from '../../../lib/admin/audit';
import i18n from '../../../lib/i18n';
import { StaffContext } from '../../../lib/staffContext';
import { renderRoutes } from '../../../test/render';
import { AuditPage } from '../AuditPage';

vi.mock('../../../lib/admin/audit', async (orig) => ({ ...(await orig<typeof import('../../../lib/admin/audit')>()), loadAudit: vi.fn(), loadAuditEntities: vi.fn() }));

const me = { userId: 's', email: 's@gbr.test', kind: { isAdmin: true } as const };
const entry: AuditEntry = {
  id: 7, createdAt: '2026-10-13T10:00:00Z', actorId: 'f', actorName: 'Fatima Finance', actorEmail: 'f@gbr.test', action: 'update',
  entity: 'payments', entityId: 'p1', oldValue: { status: 'paid' }, newValue: { status: 'refunded' }, reason: null, ip: '10.0.0.1',
};

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(loadAudit).mockResolvedValue({ rows: [entry, { ...entry, id: 8, actorId: null, actorName: null, actorEmail: null }], total: 2 });
  vi.mocked(loadAuditEntities).mockResolvedValue(['applications', 'payments']);
});

const render = (url = '/admin/audit') => renderRoutes([{
  path: '/admin/audit', element: <StaffContext.Provider value={me}><AuditPage /></StaffContext.Provider>,
}], url);

test('opens filtered by the link and shows actor or System', async () => {
  render('/admin/audit?entity=payments&entity_id=p1');
  expect(await screen.findByText('Fatima Finance')).toBeInTheDocument();
  expect(screen.getByText(i18n.t('admin.audit.system'))).toBeInTheDocument();
  expect(loadAudit).toHaveBeenLastCalledWith(expect.objectContaining({ entity: 'payments', entityId: 'p1' }));
});

test('expanding a row shows before and after', async () => {
  const user = userEvent.setup();
  render();
  await user.click((await screen.findAllByRole('button', { name: i18n.t('admin.audit.details') }))[0]);
  expect(screen.getByText('paid')).toBeInTheDocument();
  expect(screen.getByText('refunded')).toBeInTheDocument();
  expect(screen.getByText('10.0.0.1')).toBeInTheDocument();
});

test('the text boxes follow the URL when it changes', async () => {
  const { router } = render('/admin/audit?entity_id=p1');
  const box = await screen.findByLabelText(i18n.t('admin.audit.entityId'));
  expect(box).toHaveValue('p1');
  await act(() => router.navigate('/admin/audit'));
  expect(screen.getByLabelText(i18n.t('admin.audit.entityId'))).toHaveValue('');
});

test('a typed filter applies when the box loses focus', async () => {
  const user = userEvent.setup();
  const { router } = render();
  await user.type(await screen.findByLabelText(i18n.t('admin.audit.actor')), 'fatima');
  await user.tab();
  expect(router.state.location.search).toContain('actor=fatima');
  expect(loadAudit).toHaveBeenLastCalledWith(expect.objectContaining({ actor: 'fatima' }));
});

test('an action row shows its reason; a row without changes says so', async () => {
  const user = userEvent.setup();
  vi.mocked(loadAudit).mockResolvedValue({
    rows: [{ ...entry, id: 9, action: 'refund_reason_added', oldValue: { a: 1 }, newValue: { a: 1 }, reason: 'Duplicate payment' }], total: 1,
  });
  render();
  await user.click(await screen.findByRole('button', { name: i18n.t('admin.audit.details') }));
  expect(screen.getByText(i18n.t('admin.audit.noChanges'))).toBeInTheDocument();
  expect(screen.getByText(`${i18n.t('admin.audit.reason')}: Duplicate payment`)).toBeInTheDocument();
});

test('the date filters have their own labels', async () => {
  render();
  expect(await screen.findByLabelText(i18n.t('admin.audit.from'))).toBeInTheDocument();
  expect(screen.getByLabelText(i18n.t('admin.audit.to'))).toBeInTheDocument();
});

test('an empty page past the end goes back to page 1', async () => {
  vi.mocked(loadAudit).mockImplementation(async (q) => (q.page > 1 ? { rows: [], total: 0 } : { rows: [entry], total: 1 }));
  const { router } = render('/admin/audit?page=5000');
  await waitFor(() => expect(router.state.location.search).not.toContain('page='));
  expect(await screen.findByText('Fatima Finance')).toBeInTheDocument();
});
