import { screen } from '@testing-library/react';
import { renderUi } from '../../test/render';
import i18n from '../../lib/i18n';
import { NoAccessPage } from '../NoAccessPage';

test('explains the missing role and offers sign-out', () => {
  void i18n.changeLanguage('en');
  renderUi(<NoAccessPage />);
  expect(screen.getByText(i18n.t('auth.noAccessTitle'))).toBeInTheDocument();
  expect(screen.getByRole('button', { name: i18n.t('auth.signOut') })).toBeInTheDocument();
});
