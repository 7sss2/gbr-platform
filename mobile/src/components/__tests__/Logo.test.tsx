import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { Logo } from '../Logo';

const styleOf = () => StyleSheet.flatten(screen.getByLabelText('Global Best of Records').props.style);

test('full logo keeps the 794:1050 ratio', async () => {
  await render(<Logo variant="full" height={100} />);
  expect(styleOf().height).toBe(100);
  expect(styleOf().aspectRatio).toBeCloseTo(794 / 1050, 3);
  expect(styleOf().width).toBe(76);
});

test.each(['mark', 'markWhite'] as const)('%s is square', async (variant) => {
  await render(<Logo variant={variant} height={40} />);
  expect(styleOf().aspectRatio).toBe(1);
  expect(styleOf().width).toBe(40);
});
