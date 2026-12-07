import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RowSkeleton } from '../../components/feed/FeedCards';
import { Icon } from '../../components/Icon';
import { PressableScale, Rise } from '../../components/motion';
import { useLang } from '../../lib/i18n';
import { fetchCountries, fetchRecords, matchesQuery, metaLine, PublicRecord, recordTitle, registryCategories, useAsync } from '../../lib/records';
import { colors, fonts, radii, edge } from '../../theme';

const LOADING_ROWS = 5;
const STAGGER_MS = 40;
/** Only the rows on the first screen arrive one by one; the rest of the long list appears at once. */
const MAX_STAGGERED = 8;

export default function RecordsScreen() {
  const { t } = useTranslation();
  const lang = useLang();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('all');
  const records = useAsync(() => fetchRecords(), []);
  const chips = useMemo(
    () => [{ slug: 'all', label: t('records.all') }, ...registryCategories(records.data ?? [], lang)],
    [records.data, t, lang],
  );
  // Country names only widen the search: without them it still works on the record's own fields.
  const countries = useAsync(() => fetchCountries().catch(() => new Map<string, unknown>()), []);
  const shown = useMemo(() => {
    const names = countries.data ?? new Map<string, unknown>();
    return (records.data ?? []).filter(
      (r: PublicRecord) => (cat === 'all' || r.category_slug === cat) && matchesQuery(r, q, names),
    );
  }, [records.data, countries.data, q, cat]);

  return (
    <ScrollView style={s.root} contentContainerStyle={[s.content, { paddingTop: Math.max(insets.top, 44) + 12 }]} keyboardShouldPersistTaps="handled">
      <Text style={s.h1}>{t('records.title')}</Text>
      <View>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder={t('records.searchPlaceholder')}
          placeholderTextColor={colors.mutedLight}
          autoCorrect={false}
          returnKeyType="search"
          accessibilityLabel={t('records.searchLabel')}
          style={s.search}
        />
        <View style={s.searchIcon} pointerEvents="none">
          <Icon name="search" size={20} color={colors.muted} />
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ flexGrow: 0 }}>
        {chips.map((c) => (
          <Pressable key={c.slug} onPress={() => setCat(c.slug)} accessibilityRole="button" style={[s.chip, cat === c.slug && s.chipOn]}>
            <Text style={[s.chipText, cat === c.slug && s.chipTextOn]}>{c.label}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {records.loading ? (
        <View style={{ gap: 18 }}>
          {Array.from({ length: LOADING_ROWS }, (_, i) => <RowSkeleton key={i} />)}
        </View>
      ) : records.error ? (
        <Text style={s.count}>{t('records.loadError')}</Text>
      ) : (
        <Text style={s.count}>
          {t('records.shown', { n: shown.length })}
        </Text>
      )}
      {shown.map((r, i) => (
        <Rise key={r.record_id} delay={STAGGER_MS * Math.min(i, MAX_STAGGERED)}>
        <PressableScale
          onPress={() => router.push({ pathname: '/record/[recordId]', params: { recordId: r.record_id ?? '' } })}
          accessibilityRole="link"
          style={s.card}
        >
          <View style={s.cardTop}>
            <Text style={s.rid}>{r.record_id}</Text>
            <View style={s.badge}>
              <Text style={s.badgeText}>{t('records.confirmed')}</Text>
            </View>
          </View>
          <Text style={s.title}>{recordTitle(r, lang)}</Text>
          <View style={s.cardBottom}>
            <Text style={s.holder} numberOfLines={2}>
              {metaLine(r.holder_name ?? t('record.nameHidden'), r.country_code)}
            </Text>
            <Text style={s.result}>{r.result}</Text>
          </View>
        </PressableScale>
        </Rise>
      ))}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: 20, paddingBottom: 20, gap: 16 },
  h1: { fontFamily: fonts.heading, fontSize: 26, color: colors.navy },
  search: { height: 48, borderRadius: radii.button, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, paddingLeft: 44, paddingRight: 14, fontFamily: fonts.medium, fontSize: 15, color: colors.navy },
  searchIcon: { position: 'absolute', left: 14, top: 14 },
  chip: { height: 36, paddingHorizontal: 16, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.line2, backgroundColor: colors.white, justifyContent: 'center' },
  chipOn: { borderColor: colors.navy, backgroundColor: colors.navy },
  chipText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.navy },
  chipTextOn: { color: colors.white },
  count: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
  card: { backgroundColor: colors.white, borderRadius: 18, padding: 16, gap: 10, ...edge },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rid: { fontFamily: fonts.bold, fontSize: 12, letterSpacing: 0.5, color: colors.muted },
  badge: { backgroundColor: colors.successBg, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 10 },
  badgeText: { fontFamily: fonts.bold, fontSize: 12, color: colors.success },
  title: { fontFamily: fonts.bold, fontSize: 16, lineHeight: 20.8, color: colors.navy },
  cardBottom: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 },
  holder: { flex: 1, fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
  result: { fontFamily: fonts.heading, fontSize: 15, color: colors.navy },
});
