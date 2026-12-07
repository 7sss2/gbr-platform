import { Redirect } from 'expo-router';

/** Retired deep links (gbr://a/<id>, gbr://witness/<token>) and any unknown path land on the home screen. */
export default function NotFound() {
  return <Redirect href="/" />;
}
