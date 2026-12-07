import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';
import { colors } from '../../theme';

const BACKDROP_BLUR = 24;

type Props = { uri: string; label?: string };

/**
 * A photo fitted whole into any frame. Record photos come in every shape, many are posters with text and logos,
 * so cropping cuts them; the frame's empty sides show a blurred copy of the same photo instead.
 */
export function WholePhoto({ uri, label }: Props) {
  return (
    <View style={StyleSheet.absoluteFill}>
      <Image source={uri} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={BACKDROP_BLUR} accessible={false} />
      <View style={[StyleSheet.absoluteFill, s.dim]} />
      <Image source={uri} style={StyleSheet.absoluteFill} contentFit="contain" accessible={!!label} accessibilityLabel={label} />
    </View>
  );
}

const s = StyleSheet.create({
  dim: { backgroundColor: colors.navyDark, opacity: 0.25 },
});
