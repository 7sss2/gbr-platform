import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, Pressable, StyleSheet, Text, View, type PressableProps, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { colors } from '../theme';

// The web build has no native animation driver.
export const useNativeDriver = Platform.OS !== 'web';
const RISE_DISTANCE = 14;
const RISE_MS = 480;
const COUNT_MS = 1100;
const SHINE_MS = 1400;
const SHINE_PAUSE_MS = 2600;
const PRESSED_SCALE = 0.97;
const PULSE_MS = 700;
const PULSE_DIM = 0.45;

/** True when the person asked the system to reduce motion: animations then jump to their end state. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => alive && setReduced(v))
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return reduced;
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** A Pressable that sinks a little under the finger. */
export function PressableScale({ style, onPressIn, onPressOut, ...props }: Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const springTo = (toValue: number) => {
    if (!reduced) Animated.spring(scale, { toValue, speed: 40, bounciness: 6, useNativeDriver }).start();
  };
  return (
    <AnimatedPressable
      {...props}
      onPressIn={(e) => { springTo(PRESSED_SCALE); onPressIn?.(e); }}
      onPressOut={(e) => { springTo(1); onPressOut?.(e); }}
      style={[style, { transform: [{ scale }] }]}
    />
  );
}

/** A grey placeholder that pulses gently until the real content arrives. */
export function Skeleton({ style }: { style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced) return;
    const pulse = (toValue: number) => Animated.timing(opacity, { toValue, duration: PULSE_MS, easing: Easing.inOut(Easing.quad), useNativeDriver });
    const loop = Animated.loop(Animated.sequence([pulse(PULSE_DIM), pulse(1)]));
    loop.start();
    return () => loop.stop();
  }, [opacity, reduced]);
  return <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[s.skeleton, style, { opacity }]} />;
}

/** Fades the children in while they rise a little; `delay` staggers a list. */
export function Rise({ delay = 0, style, children }: { delay?: number; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) {
      progress.setValue(1);
      return;
    }
    const anim = Animated.timing(progress, { toValue: 1, duration: RISE_MS, delay, easing: Easing.out(Easing.cubic), useNativeDriver });
    anim.start();
    return () => anim.stop();
  }, [delay, progress, reduced]);
  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [RISE_DISTANCE, 0] });
  return <Animated.View style={[style, { opacity: progress, transform: [{ translateY }] }]}>{children}</Animated.View>;
}

/** A number that counts up from zero once it is known. */
export function CountUp({ value, style }: { value: number; style?: StyleProp<TextStyle> }) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (reduced || value <= 0) {
      setShown(value);
      return;
    }
    const counter = new Animated.Value(0);
    const id = counter.addListener(({ value: v }) => setShown(Math.round(v)));
    // The text changes every frame, so this one runs on the JS driver.
    const anim = Animated.timing(counter, { toValue: value, duration: COUNT_MS, easing: Easing.out(Easing.quad), useNativeDriver: false });
    anim.start();
    return () => {
      anim.stop();
      counter.removeListener(id);
    };
  }, [reduced, value]);
  return <Text style={style}>{shown}</Text>;
}

/** A soft highlight that sweeps across its parent every few seconds; the parent clips it. */
export function Shine({ width }: { width: number }) {
  const reduced = useReducedMotion();
  const x = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced || width <= 0) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(x, { toValue: 1, duration: SHINE_MS, easing: Easing.inOut(Easing.quad), useNativeDriver }),
        Animated.delay(SHINE_PAUSE_MS),
        Animated.timing(x, { toValue: 0, duration: 0, useNativeDriver }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [reduced, width, x]);
  if (reduced || width <= 0) return null;
  const translateX = x.interpolate({ inputRange: [0, 1], outputRange: [-width, width * 1.5] });
  return (
    <Animated.View pointerEvents="none" style={[s.shine, { transform: [{ translateX }, { skewX: '-20deg' }] }]}>
      <View style={s.shineCore} />
    </Animated.View>
  );
}

const s = StyleSheet.create({
  skeleton: { backgroundColor: colors.line, borderRadius: 8 },
  shine: { position: 'absolute', top: 0, bottom: 0, left: 0, width: 90, opacity: 0.22 },
  shineCore: { flex: 1, backgroundColor: colors.onAccent },
});
