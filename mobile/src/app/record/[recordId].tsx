import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Animated, Linking, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { OPERATOR } from '../../../../shared/consent';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '../../components/Icon';
import { Skeleton, useNativeDriver } from '../../components/motion';
import { RecordPhoto } from '../../components/record/RecordPhoto';
import { formatDate, useLang } from '../../lib/i18n';
import { fetchCountry, fetchRecord, importedFrom, loc, recordPhotoUrl, recordPlace, recordTitle, reportDataHref, splitResult, useAsync } from '../../lib/records';
import { recordUrl } from '../../lib/links';
import { recordStatusLabel } from '../../lib/verify';
import { colors, fonts, radii, edge } from '../../theme';

export default function RecordScreen() {
  const { t } = useTranslation();
  const lang = useLang();
  const { recordId } = useLocalSearchParams<{ recordId: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { data: r, loading, error } = useAsync(async () => {
    const rec = await fetchRecord(recordId);
    const countryNames = rec ? await fetchCountry(rec.country_code) : null;
    return rec ? { rec, countryNames } : null;
  }, [recordId]);

  const scrollY = useRef(new Animated.Value(0)).current;

  const back = () => (router.canGoBack() ? router.back() : router.replace('/records'));
  const url = recordUrl(recordId);

  const header = (
    <View style={s.topRow}>
      <Pressable onPress={back} accessibilityLabel={t('common.back')} accessibilityRole="button" style={s.backBtn}>
        <Icon name="back" size={20} color={colors.navy} />
      </Pressable>
      {r && (r.rec.status === 'cancelled' ? (
        <View style={[s.badge, { backgroundColor: colors.danger }]}>
          <Text style={[s.badgeText, { color: colors.white }]}>{t('record.cancelledBadge')}</Text>
        </View>
      ) : (
        <View style={s.badge}>
          <Icon name="check" size={14} color={colors.success} strokeWidth={3} />
          <Text style={s.badgeText}>{t('record.verified')}</Text>
        </View>
      ))}
    </View>
  );

  if (!r) {
    return (
      <View style={s.root}>
        <View style={[s.hero, { paddingTop: Math.max(insets.top, 44) + 8 }]}>
          {header}
          {loading ? <Skeleton style={{ height: 180, marginTop: 12 }} /> : <Text style={s.h1}>{t('verify.notFound')}</Text>}
          {!loading && <Text style={s.holder}>{error ?? t('record.notInRegistry', { id: recordId })}</Text>}
        </View>
      </View>
    );
  }

  const { rec, countryNames } = r;
  const country = rec.country_code ? loc(countryNames, rec.country_code, lang) : null;
  // Imported records all carry the import day as registered_at: showing it would date a 2003 record to 2026.
  const isImported = importedFrom(rec.record_id ?? '') !== null;
  const { value, unit } = splitResult(rec.result);
  const photo = recordPhotoUrl(rec);
  const title = recordTitle(rec, lang);
  const story = loc(rec.public_summary, '', lang);
  const rows: [string, string][] = [
    [t('record.category'), loc(rec.category_name, '—', lang)],
    [t('record.date'), formatDate(rec.record_date, true, lang)],
    [t('record.place'), recordPlace(rec.location, countryNames, lang) ?? '—'],
    ...(isImported ? [] : [[t('record.registered'), formatDate(rec.registered_at, true, lang)] as [string, string]]),
    [t('record.status'), recordStatusLabel(rec.status ?? '', rec.status_changed_at, lang)],
  ];

  return (
    <Animated.ScrollView
      style={s.root}
      contentContainerStyle={{ paddingBottom: 32 }}
      scrollEventThrottle={16}
      onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver })}
    >
      {photo && <RecordPhoto uri={photo} title={title} overlay={header} scrollY={scrollY} />}
      <View style={[s.hero, photo ? s.heroOverPhoto : { paddingTop: Math.max(insets.top, 44) + 8 }]}>
        {!photo && header}
        <Text style={s.rid}>{rec.record_id}</Text>
        <Text style={s.h1}>{title}</Text>
        {!!value && (
          <View style={s.resultRow}>
            <Text style={s.value}>{value}</Text>
            {!!unit && <Text style={s.unit}>{unit}</Text>}
          </View>
        )}
        <Text style={s.holder}>
          {rec.holder_name ?? t('record.nameHidden')}
          {country ? ` · ${country}` : ''}
        </Text>
        {importedFrom(rec.record_id ?? '') === 'IRWR' && <Text style={s.source}>{t('record.sourceIrwr')}</Text>}
      </View>

      <View style={s.body}>
        {!!story && (
          <View style={s.story}>
            <Text style={s.storyTitle}>{t('record.about')}</Text>
            <Text style={s.storyText}>{story}</Text>
          </View>
        )}

        <View style={s.dl}>
          {rows.map(([k, v], i) => (
            <View key={k} style={[s.dlRow, i === rows.length - 1 && { borderBottomWidth: 0 }]}>
              <Text style={s.dt}>{k}</Text>
              <Text style={s.dd}>{v}</Text>
            </View>
          ))}
        </View>

        <View style={s.cert}>
          <View style={{ flex: 1, gap: 6 }}>
            <Text style={s.certTitle}>{t('record.certificate', { number: rec.certificate_number ?? '—' })}</Text>
            <Text style={s.certText}>{t('record.certText')}</Text>
          </View>
        </View>

        <Pressable onPress={() => Share.share({ message: url, url }).catch(() => {})} accessibilityRole="button" style={s.secondary}>
          <Text style={s.secondaryText}>{t('record.share')}</Text>
        </Pressable>
        <Pressable onPress={() => reportRecord(recordId, t)} accessibilityRole="button" style={s.link}>
          <Text style={s.linkText}>{t('record.reportData')}</Text>
        </Pressable>
      </View>
    </Animated.ScrollView>
  );
}

// The address is in the message itself, so the report path works on a phone where Mail has no account.
function reportRecord(recordId: string, t: (key: string, opts?: Record<string, string>) => string) {
  Alert.alert(t('record.reportData'), t('record.reportMessage', { email: OPERATOR.contactEmail, id: recordId }), [
    { text: t('common.cancel'), style: 'cancel' },
    { text: t('record.reportWrite'), onPress: () => { Linking.openURL(reportDataHref(recordId)).catch(() => {}); } },
  ]);
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  hero: { backgroundColor: colors.white, paddingHorizontal: 20, paddingBottom: 28, gap: 16, borderBottomWidth: 1, borderBottomColor: colors.line },
  heroOverPhoto: { marginTop: -24, paddingTop: 24, borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  backBtn: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: colors.line2, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.successBg, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 12 },
  badgeText: { fontFamily: fonts.bold, fontSize: 12, color: colors.success },
  rid: { fontFamily: fonts.bold, fontSize: 12, letterSpacing: 1, color: colors.muted },
  h1: { fontFamily: fonts.heading, fontSize: 24, lineHeight: 30, color: colors.navy },
  resultRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' },
  value: { fontFamily: fonts.heading, fontSize: 48, color: colors.navy },
  unit: { fontFamily: fonts.regular, fontSize: 16, color: colors.muted },
  holder: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  source: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
  body: { padding: 20, gap: 16 },
  story: { backgroundColor: colors.white, borderRadius: 18, padding: 16, gap: 8, ...edge },
  storyTitle: { fontFamily: fonts.bold, fontSize: 12, letterSpacing: 1, textTransform: 'uppercase', color: colors.accent },
  storyText: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 23, color: colors.ink },
  dl: { backgroundColor: colors.white, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 4, ...edge },
  dlRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: colors.chip },
  dt: { fontFamily: fonts.regular, fontSize: 14, color: colors.muted },
  dd: { flex: 1, fontFamily: fonts.semibold, fontSize: 14, color: colors.navy, textAlign: 'right' },
  cert: { backgroundColor: colors.white, borderRadius: 18, padding: 16, flexDirection: 'row', gap: 16, alignItems: 'center', ...edge },
  certTitle: { fontFamily: fonts.bold, fontSize: 15, color: colors.navy },
  certText: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18.85, color: colors.muted },
  secondary: { height: 52, borderRadius: radii.button, borderWidth: 1, borderColor: colors.line2, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { fontFamily: fonts.bold, fontSize: 15, color: colors.navy },
  link: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  linkText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.muted, textDecorationLine: 'underline' },
});
