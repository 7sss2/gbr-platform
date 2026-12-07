import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { cancelRecord } from '../../../lib/admin/records';
import i18n from '../../../lib/i18n';
import { renderUi } from '../../../test/render';
import { RecordCancelModal } from '../RecordCancelModal';

vi.mock('../../../lib/admin/records', async (orig) => ({ ...(await orig<typeof import('../../../lib/admin/records')>()), cancelRecord: vi.fn() }));

beforeEach(() => { void i18n.changeLanguage('en'); vi.mocked(cancelRecord).mockReset(); });

test('the cancel button needs the reason and the exact Record ID', async () => {
  const user = userEvent.setup();
  vi.mocked(cancelRecord).mockResolvedValue(undefined);
  const onDone = vi.fn();
  renderUi(<RecordCancelModal recordPk="r1" recordId="GBR-WR-2026-KZ-000001" opened onClose={vi.fn()} onDone={onDone} />);
  const confirm = screen.getByRole('button', { name: i18n.t('admin.records.cancelConfirm') });
  expect(screen.getByText(i18n.t('admin.records.cancelWarning'))).toBeInTheDocument();
  await user.type(screen.getByLabelText(i18n.t('admin.records.reason'), { exact: false }), 'Fraud found in the video');
  expect(confirm).toBeDisabled();
  await user.type(screen.getByLabelText(i18n.t('admin.records.typeRecordId', { id: 'GBR-WR-2026-KZ-000001' })), 'GBR-WR-2026-KZ-00000');
  expect(confirm).toBeDisabled();
  await user.type(screen.getByLabelText(i18n.t('admin.records.typeRecordId', { id: 'GBR-WR-2026-KZ-000001' })), '1');
  expect(confirm).toBeEnabled();
  await user.click(confirm);
  await waitFor(() => expect(cancelRecord).toHaveBeenCalledWith('r1', 'Fraud found in the video'));
  expect(onDone).toHaveBeenCalled();
});
