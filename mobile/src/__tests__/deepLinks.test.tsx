import { render } from '@testing-library/react-native';
import NotFound from '../app/+not-found';

const mockRedirect = jest.fn((_props: { href: string }) => null);
jest.mock('expo-router', () => ({ Redirect: (p: { href: string }) => mockRedirect(p) }));

// gbr://a/<id> and gbr://witness/<token> have no route any more: the router falls through to +not-found.
test.each(['gbr://a/6f1c2a3e-0000-4000-8000-000000000001', 'gbr://witness/tok_123'])('%s resolves to home', async () => {
  mockRedirect.mockClear();
  await render(<NotFound />);
  expect(mockRedirect).toHaveBeenCalledWith({ href: '/' });
});
