import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { loadCategories } from '../../../lib/admin/categories';
import { loadRecord, loadRecords, type RecordRow } from '../../../lib/admin/records';
import i18n from '../../../lib/i18n';
import { loadCountries } from '../../../lib/countries';
import { StaffContext } from '../../../lib/staffContext';
import { renderRoutes } from '../../../test/render';
import { RecordsPage } from '../RecordsPage';

vi.mock('../../../lib/admin/records', async (orig) => ({ ...(await orig<typeof import('../../../lib/admin/records')>()), loadRecords: vi.fn(), loadRecord: vi.fn(), loadRecordDetail: vi.fn(() => new Promise(() => {})) }));
vi.mock('../../../lib/admin/categories', () => ({ loadCategories: vi.fn() }));
vi.mock('../../../lib/countries', () => ({ loadCountries: vi.fn() }));

const me = { userId: 's', email: 's@gbr.test', kind: { isAdmin: true } as const };
const row = (id: string, over: Partial<RecordRow> = {}): RecordRow => ({
  id, recordId: `GBR-WR-2026-KZ-00000${id}`, applicationId: `a-${id}`, applicationNumber: `APP-2026-00000${id}`, title: { en: `Record ${id}` },
  holderName: `Holder ${id}`, countryCode: 'KZ', categoryName: { en: 'Sport' }, recordDate: '2026-09-01', status: 'verified',
  statusChangedAt: '2026-10-01T10:00:00Z', registeredAt: '2026-10-01T10:00:00Z', certificateNumber: `GBR-C-2026-000000${id}`, certificateHasPdf: true, published: true, ...over,
});

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(loadRecords).mockResolvedValue({ rows: [row('1'), row('2', { status: 'cancelled', certificateNumber: null })], total: 2 });
  vi.mocked(loadRecord).mockResolvedValue(null);
  vi.mocked(loadCountries).mockResolvedValue([{ value: 'KZ', label: 'Kazakhstan' }]);
  vi.mocked(loadCategories).mockResolvedValue([]);
});

const render = (url = '/admin/records') => renderRoutes([{
  path: '/admin/records', element: <StaffContext.Provider value={me}><RecordsPage /></StaffContext.Provider>,
}], url);

test('lists records with holder, status and the current certificate', async () => {
  render();
  expect(await screen.findByText('Holder 1')).toBeInTheDocument();
  expect(screen.getByText('GBR-C-2026-0000001')).toBeInTheDocument();
  expect(screen.getAllByText(i18n.t('admin.records.status.cancelled')).length).toBeGreaterThan(0);
});

test('a hidden record is marked in the list, and the filter lives in the URL', async () => {
  const user = userEvent.setup();
  vi.mocked(loadRecords).mockResolvedValue({ rows: [row('1'), row('2', { published: false })], total: 2 });
  const { router } = render();
  await screen.findByText('Holder 1');
  expect(within(screen.getByRole('table')).getAllByText(i18n.t('admin.records.visibilityHidden'))).toHaveLength(1);
  const select = screen.getByRole('textbox', { name: i18n.t('admin.records.visibilityFilter') });
  await user.click(select);
  await user.click(within(document.getElementById(select.getAttribute('aria-controls')!)!).getByRole('option', { name: i18n.t('admin.records.visibilityHidden'), hidden: true }));
  await waitFor(() => expect(router.state.location.search).toContain('published=false'));
  await waitFor(() => expect(vi.mocked(loadRecords).mock.lastCall?.[0]).toMatchObject({ published: false }));
});

test('an empty result says so', async () => {
  vi.mocked(loadRecords).mockResolvedValue({ rows: [], total: 0 });
  render();
  expect(await screen.findByText(i18n.t('admin.records.empty'))).toBeInTheDocument();
});

test('the search lives in the URL and reloads the list', async () => {
  const user = userEvent.setup();
  const { router } = render();
  await screen.findByText('Holder 1');
  await user.type(screen.getByLabelText(i18n.t('admin.records.search')), 'GBR-C-2026{Enter}');
  await waitFor(() => expect(router.state.location.search).toContain('q=GBR-C-2026'));
  expect(loadRecords).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'GBR-C-2026' }));
});

test('an empty page past the end goes back to page 1', async () => {
  vi.mocked(loadRecords).mockImplementation(async (q) => (q.page > 1 ? { rows: [], total: 0 } : { rows: [row('1')], total: 1 }));
  const { router } = render('/admin/records?page=4');
  await waitFor(() => expect(router.state.location.search).not.toContain('page='));
  expect(await screen.findByText('Holder 1')).toBeInTheDocument();
});

test('clicking a Record ID opens the record', async () => {
  const user = userEvent.setup();
  const { router } = render();
  await user.click(await screen.findByRole('button', { name: 'GBR-WR-2026-KZ-000001' }));
  await act(async () => {});
  expect(router.state.location.search).toContain('open=1');
});
