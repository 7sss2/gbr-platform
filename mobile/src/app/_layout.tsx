import '../lib/i18n';
import { useFonts } from 'expo-font';
import { Stack, useGlobalSearchParams, usePathname, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { consentGate, getConsentStatus, onPdConsentGiven } from '../lib/consent';
import { appFonts } from '../fonts';
import { restoreLanguage } from '../lib/i18n';
import { useNotificationTaps, usePushRegistration } from '../lib/push';
import { useSession } from '../lib/session';
import { colors } from '../theme';

SplashScreen.preventAutoHideAsync().catch(() => {});

/** Sends a signed-in user without a current personal-data consent to /consent; anonymous browsing is untouched. */
function useConsentRedirect(ready: boolean) {
  const router = useRouter();
  const pathname = usePathname();
  const { returnTo } = useGlobalSearchParams<{ returnTo?: string }>();
  const { session } = useSession();
  const userId = session?.user.id ?? null;
  const [pdProcessing, setPdProcessing] = useState<boolean | null>(null);

  useEffect(() => {
    if (!userId) { setPdProcessing(null); return; }
    let live = true;
    setPdProcessing(null);
    getConsentStatus().then((s) => live && setPdProcessing(s.pdProcessing)).catch(() => {});
    const off = onPdConsentGiven(() => setPdProcessing(true));
    return () => { live = false; off(); };
  }, [userId]);

  const target = consentGate({ signedIn: !!userId, pdProcessing, pathname, returnTo });
  useEffect(() => { if (ready && target) router.replace(target as Parameters<typeof router.replace>[0]); }, [ready, target, router]);
}

export default function RootLayout() {
  const [loaded, error] = useFonts(appFonts);

  useConsentRedirect(loaded || !!error);
  usePushRegistration();
  useNotificationTaps();

  useEffect(() => {
    restoreLanguage();
  }, []);

  useEffect(() => {
    if (loaded || error) SplashScreen.hideAsync().catch(() => {});
  }, [loaded, error]);

  if (!loaded && !error) return null;

  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right', contentStyle: { backgroundColor: colors.bg } }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="request/new" options={{ animation: 'slide_from_bottom' }} />
      </Stack>
    </SafeAreaProvider>
  );
}
