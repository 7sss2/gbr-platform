import { useRouter } from 'expo-router';
import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FeedHero, FeedRow, FeedSkeleton } from '../../components/feed/FeedCards';
import { LanguageButton } from '../../components/LanguageButton';
import { Logo } from '../../components/Logo';
import { CountUp, PressableScale, Rise } from '../../components/motion';
import { fetchRecords, fetchRegistryStats, useAsync } from '../../lib/records';
import { useSession } from '../../lib/session';
import { colors, fonts, radii, edge } from '../../theme';

// Search and the QR scanner are off the home screen for now; both still live on the Verify tab.
// The hero plus a short list: the whole registry is one tap away on «All records».
const LATEST_ROWS = 6;
const FEED_SIZE = 1 + LATEST_ROWS;
// «Set a record?» comes after the latest records, right above «All records».
const CTA_AFTER_ROW = LATEST_ROWS;
const STAGGER_MS = 70;
const MAX_STAGGER_STEPS = 8;
const HERO_OVERLAP = 56;
const STAT_KEYS = ['records', 'countries', 'categories'] as const;

export default function HomeScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { session } = useSession();
  const insets = useSafeAreaInsets();
  const feed = useAsync(() => fetchRecords(FEED_SIZE), []);
  const stats = useAsync(fetchRegistryStats, []);
  const [hero, ...more] = feed.data ?? [];
  const rows = more.slice(0, LATEST_ROWS);

  const cta = (
    <View style={s.cta}>
      <View style={{ gap: 6 }}>
        <Text style={s.ctaTitle}>{t('home.ctaTitle')}</Text>
        <Text style={s.ctaText}>{t('home.ctaText')}</Text>
      </View>
      <PressableScale onPress={() => router.push('/request/new')} accessibilityRole="button" style={s.ctaBtn}>
        <Text style={s.ctaBtnText}>{t('home.apply')}</Text>
      </PressableScale>
    </View>
  );

  return (
    <ScrollView style={s.root} contentContainerStyle={{ paddingBottom: 24 }}>
      <View style={[s.head, { paddingTop: Math.max(insets.top, 44) + 8 }]}>
        <View style={s.tagline} accessibilityRole="header">
          <Text style={s.taglineTop}>{t('home.taglineTop')}</Text>
          <Text style={s.taglineBottom}>{t('home.taglineBottom')}</Text>
        </View>
        <View style={s.brandRow}>
          <Logo variant="wordmark" height={40} centered />
          <View style={s.langSlot}>
            <LanguageButton userId={session?.user.id} onDark />
          </View>
        </View>
      </View>

      <View style={s.content}>
        {feed.loading && <FeedSkeleton />}
        {feed.error && <Text style={[s.note, s.loader]}>{t('home.loadError')}</Text>}
        {hero && (
          <Rise>
            <FeedHero r={hero} />
          </Rise>
        )}

        {stats.data && (
          <Rise delay={STAGGER_MS * 2} style={s.stats}>
            {STAT_KEYS.map((key) => (
              <View key={key} style={s.stat}>
                <CountUp value={stats.data![key]} style={s.statValue} />
                <Text style={s.statLabel}>{t(`home.stats.${key}`, { count: stats.data![key] })}</Text>
              </View>
            ))}
          </Rise>
        )}

        {rows.length > 0 && (
          <View>
            <View style={s.listHead}>
              <View style={{ gap: 6 }}>
                <Text style={s.listTitle}>{t('home.recent')}</Text>
                <View style={s.bar} />
              </View>
              <Pressable onPress={() => router.push('/records')} accessibilityRole="link">
                <Text style={s.all}>{t('home.all')} →</Text>
              </Pressable>
            </View>
            {rows.map((r, i) => (
              <Fragment key={r.record_id}>
                <Rise delay={STAGGER_MS * Math.min(i + 3, MAX_STAGGER_STEPS)}>
                  <FeedRow r={r} />
                </Rise>
                {i === CTA_AFTER_ROW - 1 && <View style={s.ctaSlot}>{cta}</View>}
              </Fragment>
            ))}
            {rows.length < CTA_AFTER_ROW && <View style={s.ctaSlot}>{cta}</View>}
            <PressableScale onPress={() => router.push('/records')} accessibilityRole="link" style={s.more}>
              <Text style={s.moreText}>{t('home.allRecords')}</Text>
            </PressableScale>
          </View>
        )}
        {!feed.loading && !feed.error && !hero && cta}

        <View style={s.links}>
          {/* The rules link returns once GBR's official rules text is published (rule_versions still holds a placeholder). */}
          <Pressable onPress={() => router.push('/how-it-works')} accessibilityRole="link">
            <Text style={s.infoLink}>{t('home.howItWorks')}</Text>
          </Pressable>
        </View>
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.white },
  pressed: { opacity: 0.85 },
  head: { backgroundColor: colors.accent, paddingHorizontal: 20, paddingBottom: HERO_OVERLAP + 20, gap: 16 },
  tagline: { alignItems: 'center', paddingBottom: 12, borderBottomWidth: 1.5, borderBottomColor: colors.onAccentMuted },
  taglineTop: { fontFamily: fonts.heading, fontSize: 12, letterSpacing: 0.8, textTransform: 'uppercase', color: colors.onAccent, textAlign: 'center' },
  taglineBottom: { fontFamily: fonts.heading, fontSize: 12, letterSpacing: 0.8, textTransform: 'uppercase', color: colors.navy, textAlign: 'center' },
  brandRow: { justifyContent: 'center' },
  // Pinned right and vertically centred on the wordmark, so the wordmark stays in the middle of the screen.
  langSlot: { position: 'absolute', right: 0, top: 0, bottom: 0, justifyContent: 'center' },
  content: { paddingHorizontal: 20, marginTop: -HERO_OVERLAP, gap: 20 },
  loader: { marginTop: HERO_OVERLAP / 2 },
  note: { fontFamily: fonts.regular, fontSize: 13, color: colors.onAccent, textAlign: 'center' },
  stats: { flexDirection: 'row', gap: 10 },
  stat: { flex: 1, backgroundColor: colors.bg, borderRadius: radii.card, paddingVertical: 12, alignItems: 'center', gap: 2 },
  statValue: { fontFamily: fonts.heading, fontSize: 22, color: colors.accent },
  statLabel: { textAlign: 'center', fontFamily: fonts.bold, fontSize: 10, letterSpacing: 0.4, textTransform: 'uppercase', color: colors.muted },
  listHead: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 2 },
  listTitle: { fontFamily: fonts.heading, fontSize: 16, letterSpacing: 0.3, textTransform: 'uppercase', color: colors.navy },
  bar: { width: 36, height: 3, borderRadius: 2, backgroundColor: colors.accent },
  all: { fontFamily: fonts.bold, fontSize: 14, color: colors.accent },
  ctaSlot: { marginVertical: 16 },
  cta: { backgroundColor: colors.bg, borderRadius: radii.cardLg, padding: 20, gap: 14, borderLeftWidth: 4, borderLeftColor: colors.accent },
  ctaTitle: { fontFamily: fonts.heading, fontSize: 18, color: colors.navy },
  ctaText: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.muted },
  ctaBtn: { height: 50, borderRadius: radii.button, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  ctaBtnText: { fontFamily: fonts.bold, fontSize: 15, color: colors.onAccent },
  more: { marginTop: 18, height: 50, borderRadius: radii.button, alignItems: 'center', justifyContent: 'center', ...edge, borderColor: colors.navy },
  moreText: { fontFamily: fonts.bold, fontSize: 15, color: colors.navy },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 20, paddingTop: 4 },
  infoLink: { fontFamily: fonts.semibold, fontSize: 14, color: colors.navy },
});
