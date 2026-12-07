import { screen } from '@testing-library/react';
import { OPERATOR } from '@shared/consent';
import i18n from '../../lib/i18n';
import { renderUi } from '../../test/render';
import { DeleteAccountPage } from '../DeleteAccountPage';

test.each(['en', 'ru'])('names the app and explains deletion in the app and by e-mail (%s)', async (lng) => {
  await i18n.changeLanguage(lng);
  renderUi(<DeleteAccountPage />);
  expect(screen.getByRole('heading', { name: i18n.t('deleteAccount.title') })).toBeInTheDocument();
  expect(screen.getAllByText(/Global Best of Records/).length).toBeGreaterThan(0);
  expect(screen.getByText(i18n.t('deleteAccount.inAppTitle'))).toBeInTheDocument();
  expect(screen.getByText(i18n.t('deleteAccount.byEmailTitle'))).toBeInTheDocument();
  expect(screen.queryByText(/\{\{/)).toBeNull();
});

test('the e-mail link goes to the operator address with a subject', async () => {
  await i18n.changeLanguage('en');
  renderUi(<DeleteAccountPage />);
  const link = screen.getByRole('link', { name: OPERATOR.contactEmail });
  expect(link.getAttribute('href')).toMatch(new RegExp(`^mailto:${OPERATOR.contactEmail}\\?subject=`));
});

test.each(['en', 'ru'])('says what is deleted, what is kept and how fast (%s)', async (lng) => {
  await i18n.changeLanguage(lng);
  renderUi(<DeleteAccountPage />);
  expect(screen.getByText(i18n.t('deleteAccount.deletedBody'))).toBeInTheDocument();
  expect(screen.getByText(i18n.t('deleteAccount.keptBody')).textContent).toMatch(lng === 'en' ? /certificates/ : /сертификат/);
  expect(screen.getByText(i18n.t('deleteAccount.byEmailBody', { email: OPERATOR.contactEmail })).textContent)
    .toMatch(lng === 'en' ? /one working day/ : /одного рабочего дня/);
});
