import { fireEvent, render, screen } from '@testing-library/react-native';
jest.mock('../lib/supabase', () => ({ supabase: {} }));
import { CountryPicker } from '../components/CountryPicker';

const countries = [
  { code: 'KZ', name: { en: 'Kazakhstan', ru: 'Казахстан' } },
  { code: 'EG', name: { en: 'Egypt', ru: 'Египет' } },
];

test('narrows the list as you type and reports the pick', async () => {
  const onChange = jest.fn();
  await render(<CountryPicker countries={countries} value={null} onChange={onChange} />);
  await fireEvent.changeText(screen.getByPlaceholderText('Find a country'), 'егип');
  expect(screen.queryByText('Kazakhstan')).toBeNull();
  await fireEvent.press(screen.getByText('Egypt'));
  expect(onChange).toHaveBeenCalledWith('EG');
});

test('says so when no country matches', async () => {
  await render(<CountryPicker countries={countries} value="KZ" onChange={jest.fn()} />);
  await fireEvent.changeText(screen.getByPlaceholderText('Find a country'), 'atlantis');
  expect(screen.getByText('No country found')).toBeTruthy();
});
