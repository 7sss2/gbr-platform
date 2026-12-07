import { brand } from '@shared/brand';
import logo from '../assets/brand/gbr-logo-red.png';

/** The red square GBR logo (docs/design/brand/gbr-logo-red.svg). Both variants are square. */
export function Logo({ height }: { variant: 'full' | 'mark'; height: number }) {
  return <img src={logo} alt={brand.name} height={height} width={height} style={{ display: 'block', borderRadius: 4 }} />;
}
