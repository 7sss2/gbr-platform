import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, fonts, radii } from '../theme';

export function Placeholder({ title, note, back }: { title: string; note?: string; back?: boolean }) {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <SafeAreaView style={s.root} edges={['top']}>
      <View style={s.body}>
        {back && (
          <Pressable onPress={() => router.back()} style={s.back} accessibilityRole="button">
            <Text style={s.backText}>← {t('common.back')}</Text>
          </Pressable>
        )}
        <Text style={s.title}>{title}</Text>
        <Text style={s.note}>{note ?? t('common.comingSoon')}</Text>
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  body: { flex: 1, padding: 20, gap: 12 },
  back: { height: 40, justifyContent: 'center', alignSelf: 'flex-start', paddingHorizontal: 14, borderRadius: radii.pill, backgroundColor: colors.chip },
  backText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.navy },
  title: { fontFamily: fonts.heading, fontSize: 24, color: colors.navy, marginTop: 8 },
  note: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 22, color: colors.muted },
});
