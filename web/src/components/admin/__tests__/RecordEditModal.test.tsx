import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { Providers } from '../../../Providers';
import { FunctionError } from '../../../lib/functions';
import { setRecordPresentation, updateRecord, uploadRecordPhoto, type RecordDetail } from '../../../lib/admin/records';
import i18n from '../../../lib/i18n';
import { renderUi } from '../../../test/render';
import { RecordEditModal } from '../RecordEditModal';

vi.mock('../../../lib/admin/records', async (orig) => ({ ...(await orig<typeof import('../../../lib/admin/records')>()), updateRecord: vi.fn(), setRecordPresentation: vi.fn(), uploadRecordPhoto: vi.fn() }));

const record = {
  id: 'r1', recordId: 'GBR-WR-2026-KZ-000001', holderName: 'Aigerim', title: { en: 'Push-ups' }, summary: {}, recordDate: '2026-09-01',
  location: 'Almaty', result: '100 reps', photoPath: null, dateText: null, certificates: [{ id: 'c1', certificateNumber: 'GBR-C-2026-0000001', issuedAt: '', revokedAt: null, revokeReason: null, revokedByName: null, replacedByNumber: null, hasPdf: true }],
} as unknown as RecordDetail;

beforeEach(() => { void i18n.changeLanguage('en'); vi.mocked(updateRecord).mockReset(); vi.mocked(setRecordPresentation).mockReset(); vi.mocked(uploadRecordPhoto).mockReset(); });

const save = () => screen.getByRole('button', { name: i18n.t('admin.records.save') });
const reasonBox = () => screen.getByLabelText(i18n.t('admin.records.reason'), { exact: false });

test('save stays disabled until something changes; the reason is required and counts characters', async () => {
  const user = userEvent.setup();
  vi.mocked(updateRecord).mockResolvedValue({ record_id: 'GBR-WR-2026-KZ-000001', certificate_number: 'GBR-C-2026-0000002', previous_certificate_number: 'GBR-C-2026-0000001', pdf: 'ok' });
  const onDone = vi.fn();
  renderUi(<RecordEditModal record={record} opened onClose={vi.fn()} onDone={onDone} />);
  expect(screen.getByText(i18n.t('admin.records.reissueWarning', { number: 'GBR-C-2026-0000001' }))).toBeInTheDocument();
  expect(save()).toBeDisabled();
  const holder = screen.getByLabelText(i18n.t('admin.records.field.holderName'), { exact: false });
  await user.clear(holder);
  await user.type(holder, 'Aigerim Nurlanova');
  expect(save()).toBeEnabled();
  await user.type(reasonBox(), 'ok 👍');
  await user.click(save());
  expect(await screen.findByText(i18n.t('admin.records.reasonShort'))).toBeInTheDocument();
  expect(updateRecord).not.toHaveBeenCalled();
  await user.type(reasonBox(), ' typo');
  await user.click(save());
  await waitFor(() => expect(updateRecord).toHaveBeenCalledWith('r1', { holder_name: 'Aigerim Nurlanova' }, 'ok 👍 typo'));
  expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ certificate_number: 'GBR-C-2026-0000002' }));
});

test('closing resets the form and the error', async () => {
  const user = userEvent.setup();
  vi.mocked(updateRecord).mockRejectedValue(new FunctionError(409, 'NO_CHANGES', 'x'));
  const onClose = vi.fn();
  const { rerender } = renderUi(<RecordEditModal record={record} opened onClose={onClose} onDone={vi.fn()} />);
  await user.type(screen.getByLabelText(i18n.t('admin.records.field.place'), { exact: false }), ' Arena');
  await user.type(reasonBox(), 'Place was wrong');
  await user.click(save());
  expect(await screen.findByText(i18n.t('errors.NO_CHANGES'))).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: i18n.t('app.cancel') }));
  expect(onClose).toHaveBeenCalled();
  rerender(<Providers><MemoryRouter><RecordEditModal record={record} opened={false} onClose={onClose} onDone={vi.fn()} /></MemoryRouter></Providers>);
  rerender(<Providers><MemoryRouter><RecordEditModal record={record} opened onClose={onClose} onDone={vi.fn()} /></MemoryRouter></Providers>);
  expect(screen.getByLabelText(i18n.t('admin.records.field.place'), { exact: false })).toHaveValue('Almaty');
  expect(reasonBox()).toHaveValue('');
  expect(screen.queryByText(i18n.t('errors.NO_CHANGES'))).toBeNull();
});

test('a photo or date text change does not reissue the certificate and does not warn about it', async () => {
  const user = userEvent.setup();
  vi.mocked(setRecordPresentation).mockResolvedValue(undefined);
  vi.mocked(uploadRecordPhoto).mockResolvedValue('new.png');
  const onDone = vi.fn();
  renderUi(<RecordEditModal record={record} opened onClose={vi.fn()} onDone={onDone} />);
  const warning = i18n.t('admin.records.reissueWarning', { number: 'GBR-C-2026-0000001' });
  expect(screen.getByText(warning)).toBeInTheDocument();
  await user.upload(document.querySelector('input[type=file]') as HTMLInputElement, new File(['x'], 'p.png', { type: 'image/png' }));
  await user.type(screen.getByLabelText(i18n.t('admin.records.field.dateText'), { exact: false }), '1979');
  await waitFor(() => expect(uploadRecordPhoto).toHaveBeenCalled());
  expect(screen.queryByText(warning)).toBeNull();
  expect(screen.getByText(i18n.t('admin.records.presentationInfo'))).toBeInTheDocument();
  expect(screen.getByRole('button', { name: i18n.t('admin.records.savePresentation') })).toBeEnabled();
  await user.type(reasonBox(), 'Better photo');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.records.savePresentation') }));
  await waitFor(() => expect(setRecordPresentation).toHaveBeenCalledWith('r1', { photo_path: 'new.png', date_text: '1979' }, 'Better photo'));
  expect(updateRecord).not.toHaveBeenCalled();
  expect(onDone).toHaveBeenCalled();
});

test('a summary edit goes through presentation and does not reissue the certificate', async () => {
  const user = userEvent.setup();
  vi.mocked(setRecordPresentation).mockResolvedValue(undefined);
  renderUi(<RecordEditModal record={record} opened onClose={vi.fn()} onDone={vi.fn()} />);
  await user.type(screen.getByLabelText(i18n.t('admin.records.field.summaryEn'), { exact: false }), 'Done in Almaty');
  expect(screen.queryByText(i18n.t('admin.records.reissueWarning', { number: 'GBR-C-2026-0000001' }))).toBeNull();
  await user.type(reasonBox(), 'Better summary');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.records.savePresentation') }));
  await waitFor(() => expect(setRecordPresentation).toHaveBeenCalledWith('r1', { public_summary: { en: 'Done in Almaty', ru: '' } }, 'Better summary'));
  expect(updateRecord).not.toHaveBeenCalled();
});

test('a photo over 5 MB is refused with a message', async () => {
  const user = userEvent.setup();
  renderUi(<RecordEditModal record={record} opened onClose={vi.fn()} onDone={vi.fn()} />);
  await user.upload(document.querySelector('input[type=file]') as HTMLInputElement, new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' }));
  expect(await screen.findByText(i18n.t('errors.IMAGE_TOO_LARGE'))).toBeInTheDocument();
  expect(uploadRecordPhoto).not.toHaveBeenCalled();
});

test('when the certificate update fails after the photo was saved, a retry sends only the certificate change', async () => {
  const user = userEvent.setup();
  vi.mocked(setRecordPresentation).mockResolvedValue(undefined);
  vi.mocked(updateRecord).mockRejectedValueOnce(new FunctionError(500, 'INTERNAL', 'x'));
  const onPartial = vi.fn();
  const onDone = vi.fn();
  renderUi(<RecordEditModal record={record} opened onClose={vi.fn()} onDone={onDone} onPartial={onPartial} />);
  await user.type(screen.getByLabelText(i18n.t('admin.records.field.dateText'), { exact: false }), '1979');
  await user.type(screen.getByLabelText(i18n.t('admin.records.field.place'), { exact: false }), ' Arena');
  await user.type(reasonBox(), 'Fix both');
  await user.click(save());
  expect(await screen.findByText(i18n.t('errors.INTERNAL'))).toBeInTheDocument();
  expect(setRecordPresentation).toHaveBeenCalledTimes(1);
  expect(onPartial).toHaveBeenCalledTimes(1);
  expect(onDone).not.toHaveBeenCalled();
  vi.mocked(updateRecord).mockResolvedValue({ record_id: 'x', certificate_number: 'GBR-C-2026-0000002', previous_certificate_number: null, pdf: 'ok' });
  await user.click(save());
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(setRecordPresentation).toHaveBeenCalledTimes(1);
  expect(updateRecord).toHaveBeenLastCalledWith('r1', { location: 'Almaty Arena' }, 'Fix both');
});
