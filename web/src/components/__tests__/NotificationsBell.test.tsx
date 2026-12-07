import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../../lib/i18n';
import { loadNotifications, markRead, unreadCount } from '../../lib/notifications';
import { StaffContext } from '../../lib/staffContext';
import { renderUi } from '../../test/render';
import { NotificationsBell } from '../NotificationsBell';

vi.mock('../../lib/notifications', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/notifications')>()),
  loadNotifications: vi.fn(), unreadCount: vi.fn(), markRead: vi.fn(),
}));

test('shows the unread count, lists notifications and marks one read on click', async () => {
  void i18n.changeLanguage('en');
  vi.mocked(unreadCount).mockResolvedValue(2);
  vi.mocked(markRead).mockResolvedValue();
  vi.mocked(loadNotifications).mockResolvedValue([
    { id: 'n1', type: 'case_assigned', payload: { application_id: 'a1', application_number: 'APP-1' }, created_at: '2026-10-08T10:00:00Z', read_at: null },
  ]);
  const user = userEvent.setup();
  renderUi(
    <StaffContext.Provider value={{ userId: 'e1', email: 'e@test', kind: { isAdmin: true } }}>
      <NotificationsBell />
    </StaffContext.Provider>,
  );
  expect(await screen.findByText('2')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: i18n.t('notifications.title') }));
  await user.click(await screen.findByText(i18n.t('notifications.case_assigned', { number: 'APP-1' })));
  await waitFor(() => expect(markRead).toHaveBeenCalledWith('n1'));
});
