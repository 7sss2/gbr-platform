import { Image } from 'expo-image';
import { ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Animated, Modal, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, fonts } from '../../theme';
import { Icon } from '../Icon';
import { useReducedMotion } from '../motion';
import { WholePhoto } from './WholePhoto';

const PHOTO_RATIO = 4 / 3;
const TAP_SLOP = 10;
const SWIPE_CLOSE_DY = 80;
const PULL_PX = 120;
const PULL_SCALE = 1.3;
const DRIFT_PX = 320;

type Props = {
  uri: string;
  title: string;
  /** Back button and badge, laid over the top of the photo. */
  overlay: ReactNode;
  /** The page's scroll offset: the photo drifts slower than the page and grows when pulled down. */
  scrollY?: Animated.Value;
};

/** The record's own photo across the top of its page; a tap shows it whole, uncropped. */
export function RecordPhoto({ uri, title, overlay, scrollY }: Props) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [isOpen, setOpen] = useState(false);
  const close = () => setOpen(false);
  const reduced = useReducedMotion();
  const parallax = scrollY && !reduced
    ? {
        transform: [
          { translateY: scrollY.interpolate({ inputRange: [-PULL_PX, 0, DRIFT_PX], outputRange: [-PULL_PX / 2, 0, DRIFT_PX / 3], extrapolate: 'clamp' }) },
          { scale: scrollY.interpolate({ inputRange: [-PULL_PX, 0], outputRange: [PULL_SCALE, 1], extrapolate: 'clamp' }) },
        ],
      }
    : null;
  // A tap anywhere or a swipe down closes the viewer: an iOS full-screen modal has no gesture of its own.
  const dismiss = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderRelease: (_e, g) => {
      const isTap = Math.abs(g.dx) < TAP_SLOP && Math.abs(g.dy) < TAP_SLOP;
      if (isTap || g.dy > SWIPE_CLOSE_DY) close();
    },
  });

  return (
    <View style={s.frame}>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={t('record.openPhoto')} style={StyleSheet.absoluteFill}>
        <Animated.View style={[StyleSheet.absoluteFill, parallax]}>
          <WholePhoto uri={uri} label={t('record.photo', { title })} />
        </Animated.View>
        <View style={s.topShade} />
        <View style={s.expand}>
          <Icon name="expand" size={16} color={colors.white} />
        </View>
      </Pressable>
      <View style={[s.overlay, { paddingTop: Math.max(insets.top, 44) + 8 }]} pointerEvents="box-none">
        {overlay}
      </View>

      <Modal visible={isOpen} animationType="fade" onRequestClose={() => setOpen(false)} supportedOrientations={['portrait', 'landscape']}>
        <View style={s.viewer} {...dismiss.panHandlers}>
          <Image source={uri} style={StyleSheet.absoluteFill} contentFit="contain" accessible accessibilityLabel={t('record.photo', { title })} />
          {/* Top left, where "back" lives: the top right is taken by Expo Go's dev-tools button during testing. */}
          <Pressable
            onPress={close}
            accessibilityRole="button"
            accessibilityLabel={t('record.closePhoto')}
            hitSlop={8}
            style={[s.close, { top: Math.max(insets.top, 20) + 8 }]}
          >
            <Icon name="close" size={18} color={colors.white} />
            <Text style={s.closeText}>{t('record.close')}</Text>
          </Pressable>
        </View>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  frame: { width: '100%', aspectRatio: PHOTO_RATIO, backgroundColor: colors.navy },
  topShade: { position: 'absolute', top: 0, left: 0, right: 0, height: 110, backgroundColor: colors.photoShade, opacity: 0.6 },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 20 },
  expand: {
    position: 'absolute', right: 16, bottom: 40, width: 34, height: 34, borderRadius: 17,
    backgroundColor: colors.photoShade, alignItems: 'center', justifyContent: 'center',
  },
  viewer: { flex: 1, backgroundColor: colors.navyDark },
  close: {
    position: 'absolute', left: 16, height: 44, borderRadius: 22, paddingHorizontal: 16, gap: 8,
    flexDirection: 'row', backgroundColor: colors.photoShade, alignItems: 'center', justifyContent: 'center',
  },
  closeText: { fontFamily: fonts.bold, fontSize: 15, color: colors.white },
});
