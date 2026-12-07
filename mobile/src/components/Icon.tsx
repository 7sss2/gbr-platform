import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { colors } from '../theme';

export type IconName = 'home' | 'book' | 'shield' | 'user' | 'scan' | 'chevron' | 'back' | 'search' | 'check' | 'download' | 'bell' | 'briefcase' | 'lock' | 'apply' | 'expand' | 'close';

export function Icon({ name, size = 22, color = colors.ink, strokeWidth = 2 }: { name: IconName; size?: number; color?: string; strokeWidth?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
      {name === 'home' && <Path d="m3 10 9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />}
      {name === 'book' && (
        <>
          <Path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z" />
          <Path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5" />
        </>
      )}
      {name === 'shield' && (
        <>
          <Path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
          <Path d="m9 12 2 2 4-4" />
        </>
      )}
      {name === 'user' && (
        <>
          <Circle cx={12} cy={8} r={4} />
          <Path d="M4 21a8 8 0 0 1 16 0" />
        </>
      )}
      {name === 'scan' && (
        <>
          <Path d="M3 7V5a2 2 0 0 1 2-2h2" />
          <Path d="M17 3h2a2 2 0 0 1 2 2v2" />
          <Path d="M21 17v2a2 2 0 0 1-2 2h-2" />
          <Path d="M7 21H5a2 2 0 0 1-2-2v-2" />
          <Rect x={7} y={7} width={4} height={4} />
          <Rect x={13} y={13} width={4} height={4} />
        </>
      )}
      {name === 'apply' && (
        <>
          <Path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
          <Path d="M14 3v5h5" />
          <Path d="M12 11v6" />
          <Path d="M9 14h6" />
        </>
      )}
      {name === 'back' && <Path d="m15 18-6-6 6-6" />}
      {name === 'search' && (
        <>
          <Circle cx={11} cy={11} r={7} />
          <Path d="m20 20-3.5-3.5" />
        </>
      )}
      {name === 'check' && <Path d="M20 6 9 17l-5-5" />}
      {name === 'download' && (
        <>
          <Path d="M12 3v12" />
          <Path d="m7 10 5 5 5-5" />
          <Path d="M5 21h14" />
        </>
      )}
      {name === 'bell' && (
        <>
          <Path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <Path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </>
      )}
      {name === 'briefcase' && (
        <>
          <Rect x={3} y={7} width={18} height={13} rx={2} />
          <Path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
        </>
      )}
      {name === 'lock' && (
        <>
          <Rect x={4} y={11} width={16} height={10} rx={2} />
          <Path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </>
      )}
      {name === 'chevron' && <Path d="m9 18 6-6-6-6" />}
      {name === 'expand' && <Path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />}
      {name === 'close' && <Path d="M18 6 6 18M6 6l12 12" />}
    </Svg>
  );
}
