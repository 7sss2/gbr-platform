import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import i18n from '../../lib/i18n';
import { listAllRequests, type AdminRequest } from '../../lib/requests';
import { StaffContext } from '../../lib/staffContext';
import { renderUi } from '../../test/render';
import { RequestsPage } from '../RequestsPage';

vi.mock('../../lib/requests', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/requests')>()),
  listAllRequests: vi.fn(),
}));

const base = { age: 30, phone: '+7 700 000 00 00', email: 'a@b.kz', description: 'Did a thing worth recording', staff_note: null };
const rows = [
  { ...base, id: 'r1', first_name: 'Old', last_name: 'Accepted', status: 'accepted', created_at: '2026-10-01T10:00:00Z' },
  { ...base, id: 'r2', first_name: 'New', last_name: 'Review', status: 'in_review', created_at: '2026-10-05T10:00:00Z' },
  { ...base, id: 'r3', first_name: 'Fresh', last_name: 'Unseen', status: 'unseen', created_at: '2026-10-02T10:00:00Z' },
] as AdminRequest[];
const admin = { userId: 'a1', email: 'a@test', kind: { isAdmin: true } as const };

function renderPage() {
  return renderUi(
    <StaffContext.Provider value={admin}>
      <Routes>
        <Route path="/requests" element={<RequestsPage />} />
        <Route path="/requests/:id" element={<div>request-opened</div>} />
      </Routes>
    </StaffContext.Provider>,
    { route: '/requests' },
  );
}

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(listAllRequests).mockResolvedValue(rows);
});

test('lists unseen first, then newest first, with the short Accepted label', async () => {
  renderPage();
  await screen.findByText('Fresh Unseen');
  const links = screen.getAllByRole('link').map((a) => a.textContent);
  expect(links).toEqual(['Fresh Unseen', 'New Review', 'Old Accepted']);
  expect(screen.getAllByText('Accepted').length).toBeGreaterThan(0);
  expect(screen.queryByText(/we will contact you/)).toBeNull();
});

test('filters by status and opens a request', async () => {
  const user = userEvent.setup();
  renderPage();
  await screen.findByText('Fresh Unseen');
  await user.click(screen.getByRole('tab', { name: 'Under review' }));
  await waitFor(() => expect(screen.queryByText('Fresh Unseen')).toBeNull());
  expect(screen.getByText('New Review')).toBeInTheDocument();
  await user.click(screen.getByRole('link', { name: /New Review/ }));
  expect(await screen.findByText('request-opened')).toBeInTheDocument();
});

test('shows an empty message when a filter matches nothing', async () => {
  const user = userEvent.setup();
  renderPage();
  await screen.findByText('Fresh Unseen');
  await user.click(screen.getByRole('tab', { name: 'Declined' }));
  expect(await screen.findByText(i18n.t('requests.admin.empty'))).toBeInTheDocument();
});
