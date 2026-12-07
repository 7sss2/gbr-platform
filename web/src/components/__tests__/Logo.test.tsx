import { screen } from '@testing-library/react';
import { renderUi } from '../../test/render';
import { Logo } from '../Logo';

test('renders the brand logo as an image with the full product name', () => {
  renderUi(<Logo variant="full" height={40} />);
  const img = screen.getByRole('img', { name: 'Global Best of Records' });
  expect(img).toHaveAttribute('height', '40');
});

test('the mark variant is square', () => {
  renderUi(<Logo variant="mark" height={24} />);
  const img = screen.getByRole('img', { name: 'Global Best of Records' });
  expect(img).toHaveAttribute('width', '24');
});
