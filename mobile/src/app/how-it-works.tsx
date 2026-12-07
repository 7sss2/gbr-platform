import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../components/ScreenHeader';
import { Button } from '../components/ui';
import { colors, fonts, radii, edge } from '../theme';

const STEPS = ['account', 'request', 'review', 'contact'] as const;

export default function HowItWorksScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
        <ScreenHeader title={t('howItWorks.title')} />
        {STEPS.map((s, i) => (
          <View key={s} style={{ flexDirection: 'row', gap: 14, backgroundColor: colors.white, borderRadius: radii.card, padding: 16, ...edge }}>
            <Text style={{ fontFamily: fonts.heading, fontSize: 18, color: colors.navy, width: 26 }}>{i + 1}</Text>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={{ fontFamily: fonts.bold, fontSize: 15, color: colors.navy }}>{t(`howItWorks.${s}.title`)}</Text>
              <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.muted }}>{t(`howItWorks.${s}.text`)}</Text>
            </View>
          </View>
        ))}
        <Button title={t('howItWorks.start')} kind="navy" onPress={() => router.push('/request/new')} height={54} />
      </ScrollView>
    </SafeAreaView>
  );
}
