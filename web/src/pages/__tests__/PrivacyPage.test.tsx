import { screen } from '@testing-library/react';
import i18n from '../../lib/i18n';
import { renderUi } from '../../test/render';
import { PrivacyPage } from '../PrivacyPage';

vi.mock('../../lib/consent', () => ({ getCurrentPolicy: vi.fn(async () => ({ version: 'v7', url: 'https://x' })) }));

test('shows the current version without a draft banner', async () => {
  await i18n.changeLanguage('en');
  renderUi(<PrivacyPage />);
  expect(await screen.findByText(/v7/)).toBeInTheDocument();
  expect(screen.queryByText(/reviewed by a lawyer/)).toBeNull();
});

test.each(['en', 'ru'])('lists every policy section with the operator filled in (%s)', async (lng) => {
  await i18n.changeLanguage(lng);
  renderUi(<PrivacyPage />);
  const sections = Object.values(i18n.t('privacy.sections', { returnObjects: true }) as Record<string, { title: string }>);
  expect(sections).toHaveLength(12);
  for (const s of sections) expect(await screen.findByText(s.title)).toBeInTheDocument();
  expect(screen.getByText(/ИП GLOBAL BOOK OF RECORDS/).textContent).toMatch(/680807350271/);
  expect(screen.queryByText(/\{\{/)).toBeNull();
});

test.each(['en', 'ru'])('explains how record requests are kept and anonymised (%s)', async (lng) => {
  await i18n.changeLanguage(lng);
  renderUi(<PrivacyPage />);
  expect(await screen.findByText(i18n.t('privacy.requestsTitle'))).toBeInTheDocument();
  const body = screen.getByText(i18n.t('privacy.requestsBody'));
  expect(body).toBeInTheDocument();
  expect(body.textContent).toMatch(lng === 'en' ? /not an official record/ : /не является официальной записью/);
  expect(body.textContent).toMatch(lng === 'en' ? /delete your account/ : /удалите аккаунт/);
});
