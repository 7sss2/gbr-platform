import { render } from '@testing-library/react-native';
import { WholePhoto } from '../components/record/WholePhoto';

const mockImages: Record<string, unknown>[] = [];
jest.mock('expo-image', () => ({
  Image: (props: Record<string, unknown>) => {
    mockImages.push(props);
    return null;
  },
}));

beforeEach(() => {
  mockImages.length = 0;
});

test('shows the photo whole over a blurred copy, so nothing is cropped', async () => {
  await render(<WholePhoto uri="https://x/p.jpg" label="Photo" />);
  const [backdrop, photo] = mockImages;
  expect(backdrop).toMatchObject({ contentFit: 'cover', accessible: false });
  expect(backdrop.blurRadius).toBeGreaterThan(0);
  expect(photo).toMatchObject({ contentFit: 'contain', accessible: true, accessibilityLabel: 'Photo' });
});

test('a decorative photo stays out of the accessibility tree', async () => {
  await render(<WholePhoto uri="https://x/p.jpg" />);
  expect(mockImages[1].accessible).toBe(false);
});
