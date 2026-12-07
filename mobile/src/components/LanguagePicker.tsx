import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { LANGUAGES, pickLanguage, setLanguage } from '../lib/i18n';
import { Chip } from './ui';

export function LanguagePicker({ userId, onPicked }: { userId?: string; onPicked?: () => void }) {
  const { t, i18n } = useTranslation();
  // Not currentLang(): React Compiler caches an argument-free call for the whole mount.
  const active = pickLanguage([i18n.language]);
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} key={i18n.language}>
      {LANGUAGES.map((l) => (
        <Chip key={l} label={t(`languages.${l}`)} active={active === l} onPress={() => { onPicked?.(); return setLanguage(l, { userId }); }} />
      ))}
    </View>
  );
}
