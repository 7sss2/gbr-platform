jest.mock('../../lib/supabase', () => ({ supabase: {} }));
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import i18n from '../../lib/i18n';
import { colors } from '../../theme';
import { LanguagePicker } from '../LanguagePicker';

const chipBg = (label: string) => {
  let node = screen.getByText(label).parent;
  while (node && node.props.accessibilityRole !== 'button') node = node.parent;
  return node?.props.style?.backgroundColor;
};

beforeEach(() => act(() => i18n.changeLanguage('en')));

test('the active chip follows the language picked in the same mount', async () => {
  await render(<LanguagePicker />);
  expect(chipBg('English')).toBe(colors.navy);
  await act(async () => { fireEvent.press(screen.getByText('Русский')); });
  expect(i18n.language).toBe('ru');
  expect(chipBg('Русский')).toBe(colors.navy);
  expect(chipBg('English')).toBe(colors.white);
});
