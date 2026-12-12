// ─── index.tsx ───
// The bare root opens the roster, matching the web app's `/` → `home`.
import { Redirect } from 'expo-router';

// Sends `/` to `/home`.
export default function RootIndex() {
  return <Redirect href="/home" />;
}
