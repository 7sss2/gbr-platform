import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../components/ScreenHeader';
import { ErrorText } from '../components/ui';
import { formatDate, useLang } from '../lib/i18n';
import { loc, useAsync } from '../lib/records';
import { supabase } from '../lib/supabase';
import { colors, fonts } from '../theme';

async function fetchRules() {
  const { data, error } = await supabase.from('rule_versions').select('version, body, published_at')
    .not('published_at', 'is', null).order('published_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data;
}

export default function RulesScreen() {
  const { t } = useTranslation();
  const lang = useLang();
  const { data, loading, error } = useAsync(fetchRules, []);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.white }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
        <ScreenHeader title={t('rules.title')} />
        {loading && <ActivityIndicator color={colors.navy} />}
        <ErrorText>{error}</ErrorText>
        {data && (
          <>
            <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: colors.muted }}>
              {t('rules.version', { version: data.version, date: formatDate(data.published_at, true, lang) })}
            </Text>
            <Text style={{ fontFamily: fonts.regular, fontSize: 15, lineHeight: 24, color: colors.navy }}>{loc(data.body, '', lang)}</Text>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
