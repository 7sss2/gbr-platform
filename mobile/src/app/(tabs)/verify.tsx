import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '../../components/Icon';
import { Rise } from '../../components/motion';
import { colors, fonts, radii } from '../../theme';

// The tab keeps its /verify route, but it only takes record applications now:
// search lives in the Registry tab, and certificate QR codes open /r/<id> by themselves.
const STEPS = ['request', 'review', 'contact'] as const;
const STAGGER_MS = 90;

export default function ApplyScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView style={s.root} contentContainerStyle={[s.content, { paddingTop: Math.max(insets.top, 44) + 12 }]}>
      <Rise style={s.hero}>
        <View style={s.heroIcon}>
          <Icon name="apply" size={30} color={colors.accent} />
        </View>
        <Text style={s.h1} accessibilityRole="header">
          {t('apply.title')}
        </Text>
        <Text style={s.lead}>{t('apply.lead')}</Text>
        <Pressable
          onPress={() => router.push('/request/new')}
          accessibilityRole="button"
          style={({ pressed }) => [s.button, pressed && s.pressed]}
        >
          <Text style={s.buttonText}>{t('home.apply')}</Text>
        </Pressable>
      </Rise>

      <View style={{ gap: 12 }}>
        {STEPS.map((step, i) => (
          <Rise key={step} delay={STAGGER_MS * (i + 1)} style={s.step}>
            <Text style={s.stepNo}>{i + 1}</Text>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={s.stepTitle}>{t(`howItWorks.${step}.title`)}</Text>
              <Text style={s.stepText}>{t(`howItWorks.${step}.text`)}</Text>
            </View>
          </Rise>
        ))}
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 20, gap: 24, paddingBottom: 32 },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
  hero: { backgroundColor: colors.accent, borderRadius: radii.cardLg, padding: 22, gap: 12 },
  heroIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.onAccent, alignItems: 'center', justifyContent: 'center' },
  h1: { fontFamily: fonts.heading, fontSize: 24, lineHeight: 30, color: colors.onAccent },
  lead: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 22, color: colors.onAccentMuted },
  step: { flexDirection: 'row', gap: 14, backgroundColor: colors.white, borderRadius: radii.card, padding: 16, borderWidth: 1, borderColor: colors.line },
  stepNo: { width: 30, height: 30, borderRadius: 15, overflow: 'hidden', backgroundColor: colors.navy, color: colors.white, textAlign: 'center', lineHeight: 30, fontFamily: fonts.heading, fontSize: 14 },
  stepTitle: { fontFamily: fonts.bold, fontSize: 15, color: colors.navy },
  stepText: { fontFamily: fonts.regular, fontSize: 13.5, lineHeight: 20, color: colors.muted },
  button: { marginTop: 8, height: 54, borderRadius: radii.button, backgroundColor: colors.onAccent, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontFamily: fonts.heading, fontSize: 16, color: colors.accent },
});
