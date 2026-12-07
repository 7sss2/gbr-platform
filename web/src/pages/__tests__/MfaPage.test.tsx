import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderUi } from '../../test/render';
import i18n from '../../lib/i18n';
import { startEnroll, verifyCode } from '../../lib/staff';
import { MfaPage } from '../MfaPage';

vi.mock('../../lib/staff', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/staff')>()),
  startEnroll: vi.fn(),
  verifyCode: vi.fn(),
}));
vi.mock('../../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/session')>()),
  signOut: vi.fn(),
}));

beforeEach(() => { void i18n.changeLanguage('en'); vi.clearAllMocks(); });

test('enrol: shows the QR and the key, then verifies the code', async () => {
  vi.mocked(startEnroll).mockResolvedValue({ factorId: 'f9', qr: 'data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E', secret: 'ABCDEF' });
  vi.mocked(verifyCode).mockResolvedValue();
  const onDone = vi.fn();
  const user = userEvent.setup();
  renderUi(<MfaPage state={{ step: 'enroll', factorId: null }} onDone={onDone} />);
  await user.click(screen.getByRole('button', { name: i18n.t('mfa.start') }));
  expect(await screen.findByAltText(i18n.t('mfa.qrAlt'))).toBeInTheDocument();
  expect(screen.getByText('ABCDEF')).toBeInTheDocument();
  await user.click(screen.getAllByRole('textbox')[0]);
  await user.keyboard('123456');
  await waitFor(() => expect(verifyCode).toHaveBeenCalledWith('f9', '123456'));
  await waitFor(() => expect(onDone).toHaveBeenCalled());
});

test('verify: asks for the code of the existing factor', () => {
  renderUi(<MfaPage state={{ step: 'verify', factorId: 'f1' }} onDone={vi.fn()} />);
  expect(screen.getByText(i18n.t('mfa.verifyTitle'))).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: i18n.t('mfa.start') })).toBeNull();
});
