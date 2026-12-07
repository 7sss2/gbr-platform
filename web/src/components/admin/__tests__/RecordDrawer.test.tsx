import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { regeneratePdf, setRecordPublished, type RecordDetail } from '../../../lib/admin/records';
import i18n, { formatDate } from '../../../lib/i18n';
import { StaffContext } from '../../../lib/staffContext';
import { renderUi } from '../../../test/render';
import { RecordDrawer } from '../RecordDrawer';

vi.mock('../../../lib/admin/records', async (orig) => ({ ...(await orig<typeof import('../../../lib/admin/records')>()), regeneratePdf: vi.fn(), setRecordPublished: vi.fn() }));

const me = { userId: 's', email: 's@gbr.test', kind: { isAdmin: true } as const };
const cert = (over = {}) => ({ id: 'c1', certificateNumber: 'GBR-C-2026-0000002', issuedAt: '2026-10-02T10:00:00Z', revokedAt: null, revokeReason: null, revokedByName: null, replacedByNumber: null, hasPdf: true, ...over });
const detail = (over: Partial<RecordDetail> = {}): RecordDetail => ({
  id: 'r1', recordId: 'GBR-WR-2026-KZ-000001', applicationId: 'a1', applicationNumber: 'APP-2026-000001', status: 'updated',
  statusReason: 'Typo', statusChangedAt: '2026-10-02T10:00:00Z', holderName: 'Aigerim N', title: { en: 'Push-ups' }, summary: {},
  recordDate: '2026-09-01', location: 'Almaty', result: '100 reps', countryCode: 'KZ', categoryName: { en: 'Sport' }, registeredAt: '2026-10-01T10:00:00Z',
  certificates: [cert(), cert({ id: 'c0', certificateNumber: 'GBR-C-2026-0000001', revokedAt: '2026-10-02T10:00:00Z', revokeReason: 'reissued', replacedByNumber: 'GBR-C-2026-0000002' })],
  history: [], published: true, photoPath: null, dateText: null, ...over,
});

const show = (props: Partial<Parameters<typeof RecordDrawer>[0]> = {}) => renderUi(
  <StaffContext.Provider value={me}>
    <RecordDrawer opened detail={detail()} loading={false} error={null} onRetry={vi.fn()} onClose={vi.fn()} onChanged={vi.fn()} {...props} />
  </StaffContext.Provider>,
);

beforeEach(() => { void i18n.changeLanguage('en'); vi.mocked(regeneratePdf).mockReset(); vi.mocked(setRecordPublished).mockReset(); });

test('shows the current and revoked certificates with the replacement', async () => {
  show();
  expect(await screen.findByText('GBR-C-2026-0000001')).toBeInTheDocument();
  expect(screen.getByText(i18n.t('admin.records.revoked.reissued'))).toBeInTheDocument();
  expect(screen.getByText(`→ GBR-C-2026-0000002`)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: i18n.t('admin.records.correct') })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: i18n.t('admin.audit.history') })).toHaveAttribute('href', '/admin/audit?entity=records&entity_id=r1');
});

test('a cancelled record has no actions and says why', async () => {
  show({ detail: detail({ status: 'cancelled', statusReason: 'Fraud found', certificates: [cert({ revokedAt: '2026-10-03T10:00:00Z', revokeReason: 'cancelled' })] }) });
  expect(await screen.findByText(/Fraud found/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: i18n.t('admin.records.correct') })).toBeNull();
  expect(screen.queryByRole('button', { name: i18n.t('admin.records.cancel') })).toBeNull();
});

test('a current certificate without a PDF offers to generate it', async () => {
  const user = userEvent.setup();
  vi.mocked(regeneratePdf).mockResolvedValue(undefined);
  const onChanged = vi.fn();
  show({ detail: detail({ certificates: [cert({ hasPdf: false })] }), onChanged });
  await user.click(await screen.findByRole('button', { name: i18n.t('admin.records.generatePdf') }));
  await waitFor(() => expect(regeneratePdf).toHaveBeenCalledWith('r1'));
  expect(onChanged).toHaveBeenCalled();
});

test('a load error offers a retry; an unknown record says not found', async () => {
  const user = userEvent.setup();
  const onRetry = vi.fn();
  const { unmount } = show({ detail: null, error: new Error('offline'), onRetry });
  await user.click(await screen.findByRole('button', { name: i18n.t('app.retry') }));
  expect(onRetry).toHaveBeenCalled();
  unmount();
  show({ detail: null, error: { message: 'RECORD_NOT_FOUND' } });
  expect(await screen.findByText(i18n.t('errors.RECORD_NOT_FOUND'))).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: i18n.t('app.retry') })).toBeNull();
});

test('the record date is a day, without a time', async () => {
  show();
  expect(await screen.findByText(formatDate('2026-09-01', false))).toBeInTheDocument();
});

test('a record can be hidden from the public registry with a reason, and shown again', async () => {
  const user = userEvent.setup();
  vi.mocked(setRecordPublished).mockResolvedValue(undefined);
  const onChanged = vi.fn();
  show({ onChanged });
  const toggle = await screen.findByRole('switch', { name: i18n.t('admin.records.published') });
  expect(toggle).toBeChecked();
  await user.click(toggle);
  await user.type(await screen.findByLabelText(i18n.t('admin.records.reason'), { exact: false }), 'Asked by the holder');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.records.hide') }));
  await waitFor(() => expect(setRecordPublished).toHaveBeenCalledWith('r1', false, 'Asked by the holder'));
  expect(onChanged).toHaveBeenCalled();
});

test('an unpublished record offers to publish', async () => {
  show({ detail: detail({ published: false }) });
  expect(await screen.findByRole('switch', { name: i18n.t('admin.records.published') })).not.toBeChecked();
});
