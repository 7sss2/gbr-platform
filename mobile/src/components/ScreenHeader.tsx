import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { colors, fonts } from '../theme';
import { Icon } from './Icon';

export function ScreenHeader({ title, onBack }: { title?: string; onBack?: () => void }) {
  const router = useRouter();
  const { t } = useTranslation();
  const back = onBack ?? (() => (router.canGoBack() ? router.back() : router.replace('/')));
  return (
    <View style={{ gap: 12 }}>
      <Pressable
        onPress={back}
        accessibilityRole="button"
        accessibilityLabel={t('common.back')}
        style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg }}
      >
        <Icon name="back" size={20} color={colors.navy} />
      </Pressable>
      {title ? (
        <Text style={{ fontFamily: fonts.heading, fontSize: 24, lineHeight: 30, color: colors.navy }}>{title}</Text>
      ) : null}
    </View>
  );
}
