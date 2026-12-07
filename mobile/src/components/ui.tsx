import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, type TextInputProps, View } from 'react-native';
import { PressableScale } from './motion';
import { colors, fonts, radii } from '../theme';

export function Button({ title, onPress, kind = 'navy', disabled, loading, height = 52 }: {
  title: string; onPress: () => void; kind?: 'navy' | 'danger' | 'ghost'; disabled?: boolean; loading?: boolean; height?: number;
}) {
  const bg = kind === 'navy' ? colors.navy : kind === 'danger' ? colors.danger : colors.white;
  const fg = kind === 'ghost' ? colors.navy : colors.white;
  return (
    <PressableScale
      accessibilityRole="button"
      disabled={disabled || loading}
      onPress={onPress}
      style={[{ height, borderRadius: radii.button, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.45 : 1 },
        kind === 'ghost' && { borderWidth: 1, borderColor: colors.line2 }]}
    >
      {loading ? <ActivityIndicator color={fg} /> : <Text style={{ fontFamily: fonts.bold, fontSize: 15, color: fg }}>{title}</Text>}
    </PressableScale>
  );
}

export function Field({ label, ...props }: { label: string } & TextInputProps) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.mutedLight}
        {...props}
        style={[s.input, props.multiline && { height: undefined, minHeight: 110, paddingTop: 12, textAlignVertical: 'top', lineHeight: 22 }, props.style]}
      />
    </View>
  );
}

export function Chip({ label, active, onPress }: { label: string; active?: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={{ height: 40, paddingHorizontal: 14, borderRadius: radii.pill, justifyContent: 'center',
        backgroundColor: active ? colors.navy : colors.white, borderWidth: 1, borderColor: active ? colors.navy : colors.line2 }}
    >
      <Text style={{ fontFamily: fonts.semibold, fontSize: 14, color: active ? colors.white : colors.navy }}>{label}</Text>
    </Pressable>
  );
}

export function Badge({ label, fg, bg }: { label: string; fg: string; bg: string }) {
  return (
    <Text style={{ fontFamily: fonts.bold, fontSize: 12, color: fg, backgroundColor: bg, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, overflow: 'hidden' }}>
      {label}
    </Text>
  );
}

export function InfoBox({ children }: { children: ReactNode }) {
  return (
    <View style={{ backgroundColor: colors.bg, borderRadius: radii.card, padding: 14 }}>
      <Text style={{ fontFamily: fonts.regular, fontSize: 13, lineHeight: 20, color: colors.ink }}>{children}</Text>
    </View>
  );
}

export function Checkbox({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked }} onPress={() => onChange(!checked)} style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
      <View style={{ width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: checked ? colors.navy : colors.line2, backgroundColor: checked ? colors.navy : colors.white, alignItems: 'center', justifyContent: 'center' }}>
        {checked && <Text style={{ fontFamily: fonts.bold, fontSize: 14, color: colors.white }}>✓</Text>}
      </View>
      <Text style={{ flex: 1, fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, color: colors.ink }}>{children}</Text>
    </Pressable>
  );
}

export function ErrorText({ children }: { children?: string | null }) {
  if (!children) return null;
  return <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: colors.danger }}>{children}</Text>;
}

const s = StyleSheet.create({
  label: { fontFamily: fonts.bold, fontSize: 13, color: colors.navy },
  input: { height: 50, borderRadius: radii.button, borderWidth: 1, borderColor: colors.line2, paddingHorizontal: 14, fontFamily: fonts.medium, fontSize: 16, color: colors.navy, backgroundColor: colors.white },
});
