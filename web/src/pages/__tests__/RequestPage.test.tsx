import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../../lib/i18n';
import { openRequest, setRequestStatus, type AdminRequest } from '../../lib/requests';
import { StaffContext } from '../../lib/staffContext';
import { renderUi } from '../../test/render';
import { RequestPage } from '../RequestPage';

vi.mock('../../lib/requests', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/requests')>()),
  openRequest: vi.fn(), setRequestStatus: vi.fn(),
}));

const req = {
  id: 'r1', first_name: 'Aidar', last_name: 'Nur', age: 31, phone: '+7 700 111 22 33', email: 'aidar@test.kz',
  description: 'Longest plank hold in the region', status: 'in_review', staff_note: null, created_at: '2026-10-05T10:00:00Z',
} as AdminRequest;
const admin = { userId: 'a1', email: 'a@test', kind: { isAdmin: true } as const };

const renderPage = () => renderUi(
  <StaffContext.Provider value={admin}><RequestPage /></StaffContext.Provider>,
  { route: '/requests/r1', path: '/requests/:id' },
);

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(openRequest).mockReset().mockResolvedValue(req);
  vi.mocked(setRequestStatus).mockReset();
});

test('opens the request once and shows every field with tel and mailto links', async () => {
  renderPage();
  expect(await screen.findByText('Longest plank hold in the region')).toBeInTheDocument();
  expect(openRequest).toHaveBeenCalledTimes(1);
  expect(openRequest).toHaveBeenCalledWith('r1');
  expect(screen.getByRole('link', { name: '+7 700 111 22 33' })).toHaveAttribute('href', 'tel:+77001112233');
  expect(screen.getByRole('link', { name: 'aidar@test.kz' })).toHaveAttribute('href', 'mailto:aidar@test.kz');
  expect(screen.getByText('31')).toBeInTheDocument();
});

test('the current status button is disabled and there is no unseen button', async () => {
  renderPage();
  await screen.findByText('Longest plank hold in the region');
  expect(screen.getByRole('button', { name: 'Under review' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Accepted' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Declined' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Not viewed yet' })).toBeNull();
});

test('a status change sends the trimmed note and shows the new status', async () => {
  vi.mocked(setRequestStatus).mockResolvedValue({ ...req, status: 'accepted', staff_note: 'call Monday' });
  const user = userEvent.setup();
  renderPage();
  await screen.findByText('Longest plank hold in the region');
  await user.type(screen.getByLabelText(i18n.t('requests.admin.note')), '  call Monday ');
  await user.click(screen.getByRole('button', { name: 'Accepted' }));
  await waitFor(() => expect(setRequestStatus).toHaveBeenCalledWith('r1', 'accepted', 'call Monday'));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Accepted' })).toBeDisabled());
});

test('an untouched note is not sent, so the server keeps the stored one', async () => {
  vi.mocked(openRequest).mockResolvedValue({ ...req, staff_note: 'from another admin' });
  vi.mocked(setRequestStatus).mockResolvedValue({ ...req, status: 'rejected', staff_note: 'newer note' });
  const user = userEvent.setup();
  renderPage();
  await screen.findByText('Longest plank hold in the region');
  await user.click(screen.getByRole('button', { name: 'Declined' }));
  await waitFor(() => expect(setRequestStatus).toHaveBeenCalledWith('r1', 'rejected', undefined));
  await waitFor(() => expect(screen.getByLabelText(i18n.t('requests.admin.note'))).toHaveValue('newer note'));
});

test('a cleared note is sent as empty', async () => {
  vi.mocked(openRequest).mockResolvedValue({ ...req, staff_note: 'old' });
  vi.mocked(setRequestStatus).mockResolvedValue({ ...req, status: 'rejected', staff_note: null });
  const user = userEvent.setup();
  renderPage();
  await screen.findByText('Longest plank hold in the region');
  await user.clear(screen.getByLabelText(i18n.t('requests.admin.note')));
  await user.click(screen.getByRole('button', { name: 'Declined' }));
  await waitFor(() => expect(setRequestStatus).toHaveBeenCalledWith('r1', 'rejected', ''));
});

test('a stored e-mail cannot inject mailto headers', async () => {
  vi.mocked(openRequest).mockResolvedValue({ ...req, email: 'x?bcc=a@b.kz' });
  renderPage();
  expect(await screen.findByRole('link', { name: 'x?bcc=a@b.kz' })).toHaveAttribute('href', 'mailto:x%3Fbcc%3Da@b.kz');
});

test('shows an error when the request cannot be opened', async () => {
  vi.mocked(openRequest).mockRejectedValue(new Error('NOT_FOUND'));
  renderPage();
  expect(await screen.findByText(/NOT_FOUND/)).toBeInTheDocument();
});
