import type { PaintSettings, PaintShape } from './types';

/** Colour schemes to start from: paint for the layers, darkest first, and a board colour that sets them off. */
export interface Palette { id: string; label: string; ramp: string[]; backer: string }

export const PALETTES: Palette[] = [
  { id: 'ember', label: 'Ember', ramp: ['#2a1f22', '#4d2a2a', '#8e2b26', '#d1301f', '#ee5a17', '#f79a22'], backer: '#3c6673' },
  { id: 'walnut', label: 'Walnut', ramp: ['#231a16', '#4a2f22', '#7d4a2c', '#b57a45', '#dcb27c', '#f4e3c3'], backer: '#2f4a42' },
  { id: 'steel', label: 'Steel', ramp: ['#10161f', '#1f3246', '#3a5c78', '#6f95ac', '#b4cbd4', '#f1f0e6'], backer: '#8a3b24' },
  { id: 'silver', label: 'Silver', ramp: ['#17181a', '#36383b', '#66696c', '#9b9d9e', '#cfcfcc', '#f5f3ee'], backer: '#a7a294' },
  { id: 'olive', label: 'Olive', ramp: ['#1b1e16', '#363d26', '#646a39', '#9c9a55', '#cfc689', '#f2ebcb'], backer: '#7a3f2b' },
  { id: 'rose', label: 'Rose', ramp: ['#241724', '#4b2643', '#86405f', '#c46a74', '#e9a793', '#f9e2cf'], backer: '#28505c' }
];

export const PAINT_SHAPES: { value: PaintShape; label: string }[] = [{ value: 'circle', label: 'Round' }, { value: 'square', label: 'Square' }, { value: 'tall', label: '4 × 5' }];

export const PAINT_DEFAULTS: PaintSettings = {
  layers: 12,
  shape: 'circle',
  frame: null,
  ramp: PALETTES[0].ramp,
  backer: PALETTES[0].backer,
  round: 1,
  smallest: 0.5,
  clothes: 0.45,
  even: 0.28,
  bit: 0.125
};

type Triple = [number, number, number];

const toLinear = (v: number) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const toScreen = (v: number) => v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;

/** Any #rgb or #rrggbb, as 0 to 255. Anything else reads as mid grey. */
export function rgbOf(hex: string): Triple {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [128, 128, 128];
  const s = m[1].length === 3 ? m[1].replace(/./g, c => c + c) : m[1];
  return [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16)) as Triple;
}

export const hexOf = (rgb: ArrayLike<number>) => `#${[0, 1, 2].map(i => Math.max(0, Math.min(255, Math.round(rgb[i]))).toString(16).padStart(2, '0')).join('')}`;

// Oklab (Björn Ottosson): distances in it match what the eye sees, so steps between two paints come out even.
function toLab(hex: string): Triple {
  const [r, g, b] = rgbOf(hex).map(v => toLinear(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function fromLab([L, a, b]: Triple): Triple {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map(v => 255 * toScreen(Math.max(0, Math.min(1, v)))) as Triple;
}

/** One paint colour per layer, darkest first: the scheme's colours spaced evenly up the stack, with mixes in between. */
export function layerColours(ramp: string[], layers: number): string[] {
  const stops = (ramp.length ? ramp : ['#808080']).map(toLab);
  return Array.from({ length: layers }, (_, k) => {
    const at = layers > 1 ? k / (layers - 1) * (stops.length - 1) : stops.length - 1;
    const i = Math.min(stops.length - 1, Math.floor(at)), j = Math.min(stops.length - 1, i + 1), f = at - i;
    return hexOf(fromLab(stops[i].map((v, q) => v + (stops[j][q] - v) * f) as Triple));
  });
}

/** The scheme these colours are, if they are one of the built-in ones. */
export function paletteOf(paint: Pick<PaintSettings, 'ramp' | 'backer'>): Palette | null {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  return PALETTES.find(p => same(p.backer, paint.backer) && p.ramp.length === paint.ramp.length && p.ramp.every((c, i) => same(c, paint.ramp[i]))) ?? null;
}
