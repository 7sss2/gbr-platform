import { Image, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { brand } from '../../../shared/brand';
import { colors } from '../theme';
import { WORDMARK } from './wordmarkPaths';

const sources = {
  full: { uri: require('../../assets/images/brand/logo-light.png'), ratio: 794 / 1050 },
  mark: { uri: require('../../assets/images/brand/mark-navy.png'), ratio: 1 },
  markWhite: { uri: require('../../assets/images/brand/mark-white.png'), ratio: 1 },
} as const;

// "GBR" letters from the red logo, drawn as vectors: white GB for the red header, red GB on light backgrounds.
const wordmarks = {
  wordmark: colors.onAccent,
  wordmarkRed: colors.accent,
} as const;

export type LogoVariant = keyof typeof sources | keyof typeof wordmarks;

export function Logo({ variant, height, centered }: { variant: LogoVariant; height: number; centered?: boolean }) {
  const align = centered ? { alignSelf: 'center' as const } : null;
  if (variant === 'wordmark' || variant === 'wordmarkRed') {
    const ratio = WORDMARK.width / WORDMARK.height;
    return (
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={brand.name}
        style={{ height, width: Math.round(height * ratio), aspectRatio: ratio, ...align }}
      >
        <Svg width="100%" height="100%" viewBox={`0 0 ${WORDMARK.width} ${WORDMARK.height}`}>
          <Path d={WORDMARK.gb} fill={wordmarks[variant]} fillRule="evenodd" />
          <Path d={WORDMARK.r} fill={colors.navy} fillRule="evenodd" />
        </Svg>
      </View>
    );
  }
  const { uri, ratio } = sources[variant];
  return (
    <Image
      source={uri}
      accessibilityRole="image"
      accessibilityLabel={brand.name}
      resizeMode="contain"
      style={{ height, width: Math.round(height * ratio), aspectRatio: ratio, ...align }}
    />
  );
}
