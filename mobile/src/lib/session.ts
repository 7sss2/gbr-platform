import type { Session } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';
import i18n, { pickLanguage } from './i18n';
import { supabase } from './supabase';

/** Adopt the language saved on the profile (a signed-in user's choice wins over the device default). */
async function adoptProfileLanguage(userId: string) {
  const { data } = await supabase.from('profiles').select('locale').eq('id', userId).maybeSingle();
  const locale = data?.locale;
  const lang = locale ? pickLanguage([locale]) : null;
  if (lang && lang !== i18n.language) await i18n.changeLanguage(lang);
}

/** Current auth session; `loading` is true until the persisted session has been read. */
export function useSession() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      setLoading(false);
      if (s && (event === 'SIGNED_IN' || event === 'INITIAL_SESSION')) {
        // not awaited inside the auth callback (supabase-js deadlocks on awaited calls there)
        setTimeout(() => { adoptProfileLanguage(s.user.id).catch(() => {}); }, 0);
      }
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  return { session, loading };
}
