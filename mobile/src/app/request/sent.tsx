import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '../../components/ui';
import { colors, fonts } from '../../theme';

export default function RequestSentScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top', 'bottom']}>
      <View style={{ flex: 1, padding: 20, gap: 14, justifyContent: 'center' }}>
        <Text style={{ fontFamily: fonts.heading, fontSize: 24, color: colors.navy }}>{t('requests.sentTitle')}</Text>
        <Text style={{ fontFamily: fonts.regular, fontSize: 15, lineHeight: 22, color: colors.muted }}>{t('requests.sentText')}</Text>
        <Button title={t('requests.toMyRequests')} kind="navy" onPress={() => router.replace('/(tabs)/cabinet')} height={54} />
        <Button title={t('requests.toHome')} kind="ghost" onPress={() => router.replace('/')} height={54} />
      </View>
    </SafeAreaView>
  );
}
