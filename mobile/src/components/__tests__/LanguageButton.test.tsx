jest.mock('../../lib/supabase', () => ({ supabase: {} }));
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import i18n from '../../lib/i18n';
import { LanguageButton } from '../LanguageButton';

beforeEach(() => act(() => i18n.changeLanguage('en')));

test('shows the current language and opens the choice on press', async () => {
  await render(<LanguageButton />);
  expect(screen.getByText('EN')).toBeTruthy();
  expect(screen.queryByText('Русский')).toBeNull();
  await act(async () => { fireEvent.press(screen.getByLabelText('Language')); });
  expect(screen.getByText('Русский')).toBeTruthy();
});

test('picking a language switches the app and closes the choice', async () => {
  await render(<LanguageButton />);
  await act(async () => { fireEvent.press(screen.getByLabelText('Language')); });
  await act(async () => { fireEvent.press(screen.getByText('Русский')); });
  expect(i18n.language).toBe('ru');
  expect(screen.getByText('RU')).toBeTruthy();
  expect(screen.queryByText('English')).toBeNull();
});
