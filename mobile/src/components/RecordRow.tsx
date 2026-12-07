import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Icon } from './Icon';
import { PressableScale } from './motion';
import { useLang } from '../lib/i18n';
import { metaLine, PublicRecord, recordTitle } from '../lib/records';
import { colors, fonts, radii, edge } from '../theme';

export function RecordRow({ r }: { r: PublicRecord }) {
  const router = useRouter();
  const { t } = useTranslation();
  const lang = useLang();
  return (
    <PressableScale
      onPress={() => router.push({ pathname: '/record/[recordId]', params: { recordId: r.record_id ?? '' } })}
      accessibilityRole="link"
      style={s.record}
    >
      <View style={s.cc}>
        <Text style={s.ccText}>{r.country_code}</Text>
      </View>
      <View style={{ flex: 1, gap: 3, minWidth: 0 }}>
        <Text style={s.recTitle}>{recordTitle(r, lang)}</Text>
        <Text style={s.recMeta}>
          {metaLine(r.holder_name ?? t('record.nameHidden'), r.result)}
        </Text>
      </View>
      <Icon name="chevron" size={18} color={colors.mutedLight} />
    </PressableScale>
  );
}

const s = StyleSheet.create({
  record: { backgroundColor: colors.white, borderRadius: radii.card, padding: 14, flexDirection: 'row', gap: 14, alignItems: 'center', ...edge },
  cc: { width: 52, height: 52, borderRadius: radii.button, backgroundColor: colors.chip, alignItems: 'center', justifyContent: 'center' },
  ccText: { fontFamily: fonts.heading, fontSize: 13, color: colors.navy },
  recTitle: { fontFamily: fonts.bold, fontSize: 15, lineHeight: 19.5, color: colors.navy },
  recMeta: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
});
