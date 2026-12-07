import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import { useLang } from '../../lib/i18n';
import { loc, metaLine, PublicRecord, recordPhotoUrl, recordTitle } from '../../lib/records';
import { colors, fonts, radii } from '../../theme';
import { PressableScale, Shine, Skeleton } from '../motion';
import { WholePhoto } from '../record/WholePhoto';

function useOpenRecord(r: PublicRecord) {
  const router = useRouter();
  return () => router.push({ pathname: '/record/[recordId]', params: { recordId: r.record_id ?? '' } });
}

/** "Usain Bolt · JM · 2009": who, where, when; parts the record lacks are left out. */
function useByline(r: PublicRecord): string {
  const { t } = useTranslation();
  const when = r.date_text ?? r.record_date?.slice(0, 4);
  return metaLine(r.holder_name ?? t('record.nameHidden'), r.country_code, when);
}

/** The newest record, big, with its photo under a dark shade. */
export function FeedHero({ r }: { r: PublicRecord }) {
  const { t } = useTranslation();
  const open = useOpenRecord(r);
  const byline = useByline(r);
  const lang = useLang();
  const photo = recordPhotoUrl(r);
  const [width, setWidth] = useState(0);
  return (
    <PressableScale onPress={open} accessibilityRole="link" onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={s.hero}>
      {photo && <WholePhoto uri={photo} />}
      <View style={[StyleSheet.absoluteFill, photo ? s.heroShade : null]} />
      <Shine width={width} />
      <View style={s.heroBadge}>
        <Text style={s.badgeText}>{t('home.newRecord')}</Text>
      </View>
      <View style={{ gap: 6 }}>
        <Text style={s.heroTitle} numberOfLines={3}>
          {recordTitle(r, lang)}
        </Text>
        <Text style={s.heroMeta} numberOfLines={1}>
          {byline}
        </Text>
      </View>
    </PressableScale>
  );
}

/** One record in the feed: thumbnail, category tag, title, byline. */
export function FeedRow({ r }: { r: PublicRecord }) {
  const open = useOpenRecord(r);
  const byline = useByline(r);
  const lang = useLang();
  const photo = recordPhotoUrl(r);
  const category = loc(r.category_name, '', lang);
  return (
    <PressableScale onPress={open} accessibilityRole="link" style={s.row}>
      <View style={s.thumb}>
        {photo ? (
          <WholePhoto uri={photo} />
        ) : (
          <Text style={s.thumbText}>{r.country_code}</Text>
        )}
      </View>
      <View style={{ flex: 1, gap: 5, minWidth: 0 }}>
        {!!category && (
          <View style={s.tag}>
            <Text style={s.tagText} numberOfLines={1}>
              {category}
            </Text>
          </View>
        )}
        <Text style={s.rowTitle} numberOfLines={2}>
          {recordTitle(r, lang)}
        </Text>
        <Text style={s.rowMeta} numberOfLines={1}>
          {byline}
        </Text>
      </View>
    </PressableScale>
  );
}

/** The feed's shape while it loads: a hero card and a few rows. */
export function FeedSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <View style={{ gap: 16 }}>
      <Skeleton style={s.heroSkeleton} />
      {Array.from({ length: rows }, (_, i) => (
        <RowSkeleton key={i} />
      ))}
    </View>
  );
}

export function RowSkeleton() {
  return (
    <View style={s.rowSkeleton}>
      <Skeleton style={s.thumbSkeleton} />
      <View style={{ flex: 1, gap: 8 }}>
        <Skeleton style={s.lineLong} />
        <Skeleton style={s.lineShort} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  heroSkeleton: { height: 230, borderRadius: radii.cardLg },
  rowSkeleton: { flexDirection: 'row', gap: 14, alignItems: 'center' },
  thumbSkeleton: { width: 76, height: 76, borderRadius: radii.card },
  lineLong: { height: 14, width: '85%' },
  lineShort: { height: 12, width: '55%' },
  hero: {
    height: 230,
    borderRadius: radii.cardLg,
    overflow: 'hidden',
    backgroundColor: colors.navy,
    padding: 16,
    justifyContent: 'space-between',
    shadowColor: colors.navyDark,
    shadowOpacity: 0.28,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 8,
  },
  heroShade: { backgroundColor: colors.photoShade },
  heroBadge: { alignSelf: 'flex-start', backgroundColor: colors.accent, borderRadius: 4, paddingHorizontal: 8, paddingVertical: 4 },
  badgeText: { fontFamily: fonts.heading, fontSize: 10, letterSpacing: 0.6, textTransform: 'uppercase', color: colors.onAccent },
  heroTitle: { fontFamily: fonts.heading, fontSize: 21, lineHeight: 26, color: colors.onAccent },
  heroMeta: { fontFamily: fonts.semibold, fontSize: 12, color: colors.onAccentMuted },
  row: { flexDirection: 'row', gap: 14, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: colors.line, alignItems: 'center' },
  thumb: { width: 76, height: 76, borderRadius: radii.card, overflow: 'hidden', backgroundColor: colors.chip, alignItems: 'center', justifyContent: 'center' },
  thumbText: { fontFamily: fonts.heading, fontSize: 14, color: colors.navy },
  tag: { alignSelf: 'flex-start', maxWidth: '100%', backgroundColor: colors.navy, borderRadius: 3, paddingHorizontal: 6, paddingVertical: 3 },
  tagText: { fontFamily: fonts.heading, fontSize: 9, letterSpacing: 0.5, textTransform: 'uppercase', color: colors.white },
  rowTitle: { fontFamily: fonts.bold, fontSize: 15, lineHeight: 19.5, color: colors.navy },
  rowMeta: { fontFamily: fonts.regular, fontSize: 12.5, color: colors.muted },
});
