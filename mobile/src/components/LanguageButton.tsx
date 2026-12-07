import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, Text, View } from 'react-native';
import { colors, fonts, radii } from '../theme';
import { LanguagePicker } from './LanguagePicker';

/** The language badge on the home screen: shows the current language and opens the choice. */
export function LanguageButton({ userId, onDark }: { userId?: string; onDark?: boolean }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityLabel={t('home.language')}
        accessibilityRole="button"
        style={{ height: 36, paddingHorizontal: 14, borderRadius: radii.pill, borderWidth: 1.5, borderColor: onDark ? colors.onAccentMuted : colors.line2, justifyContent: 'center' }}
      >
        <Text style={{ fontFamily: onDark ? fonts.bold : fonts.semibold, fontSize: 13, color: onDark ? colors.onAccent : colors.navy }}>
          {i18n.language.slice(0, 2).toUpperCase()}
        </Text>
      </Pressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={close}>
        <Pressable style={{ flex: 1, backgroundColor: colors.overlay }} onPress={close} accessibilityLabel={t('common.close')} />
        <View style={{ backgroundColor: colors.white, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 34, gap: 14 }}>
          <Text style={{ fontFamily: fonts.heading, fontSize: 18, color: colors.navy }}>{t('home.language')}</Text>
          <LanguagePicker userId={userId} onPicked={close} />
        </View>
      </Modal>
    </>
  );
}
