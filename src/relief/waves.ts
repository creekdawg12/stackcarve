import type { WavePattern } from '../types';

export interface WaveOptions {
  pattern: WavePattern;
  /** Roughly how many crests cross the panel's width. */
  count: number;
  /** Direction the waves travel, in degrees: 0 across the panel, 90 up it. */
  angle: number;
  seed: number;
}

export interface WavePatternInfo {
  id: WavePattern;
  label: string;
  blurb: string;
  /** False for patterns with no direction of travel (rings, stones, a drape): the angle does nothing. */
  angle: boolean;
  /** What the count means for this pattern, for the label beside it. */
  countLabel: string;
}

export const WAVE_PATTERNS: WavePatternInfo[] = [
  { id: 'swell', label: 'Swell', blurb: 'Long rolling bands that drift and bend, like open water.', angle: true, countLabel: 'Crests across' },
  { id: 'ripple', label: 'Ripple', blurb: 'Two wave trains crossing, for a tighter, busier surface.', angle: true, countLabel: 'Crests across' },
  { id: 'dunes', label: 'Dunes', blurb: 'Soft irregular hills with no repeat.', angle: true, countLabel: 'Hills across' },
  { id: 'sand', label: 'Wind on sand', blurb: 'Fine ripples with a gentle slope on one side and a steep face on the other, like sand after the wind.', angle: true, countLabel: 'Ripples across' },
  { id: 'rings', label: 'Rings', blurb: 'Rings spreading from one spot and fading out, like a stone dropped in still water.', angle: false, countLabel: 'Rings across' },
  { id: 'ridges', label: 'Ridges', blurb: 'Sharp crests and soft valleys, like a mountain range seen from the air.', angle: true, countLabel: 'Ridges across' },
  { id: 'terraces', label: 'Terraces', blurb: 'Flat ledges stepping up, like canyon walls or a contour map.', angle: true, countLabel: 'Hills across' },
  { id: 'stones', label: 'Stones', blurb: 'Rounded stones of different heights, set close with grooves between.', angle: false, countLabel: 'Stones across' },
  { id: 'folds', label: 'Drape', blurb: 'Folds hanging from the top and opening out toward the bottom, like silk.', angle: false, countLabel: 'Folds across' },
  { id: 'flow', label: 'Current', blurb: 'Lines that swirl and pinch around each other, like a current or wood grain.', angle: true, countLabel: 'Lines across' }
];

export function wavePatternInfo(id: WavePattern): WavePatternInfo {
  return WAVE_PATTERNS.find(p => p.id === id) ?? WAVE_PATTERNS[0];
}

/** A repeatable 0 to 1 number for a grid corner. */
function hash(ix: number, iy: number, seed: number) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

/** Smooth noise, 0 to 1, with no visible grid. */
function noise(x: number, y: number, seed: number) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const sx = fx * fx * fx * (fx * (fx * 6 - 15) + 10), sy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = hash(ix, iy, seed), b = hash(ix + 1, iy, seed), c = hash(ix, iy + 1, seed), d = hash(ix + 1, iy + 1, seed);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

/**
 * Gradient noise, -1 to 1 (rarely beyond about 0.7 either way). Smoother than the value noise
 * above when it is folded into ridges, which shows the value noise's grid as square crests.
 */
function gradientNoise(x: number, y: number, seed: number) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const dot = (gx: number, gy: number, dx: number, dy: number) => {
    const a = hash(gx, gy, seed + 911) * TAU;
    return Math.cos(a) * dx + Math.sin(a) * dy;
  };
  const sx = fx * fx * fx * (fx * (fx * 6 - 15) + 10), sy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = dot(ix, iy, fx, fy), b = dot(ix + 1, iy, fx - 1, fy), c = dot(ix, iy + 1, fx, fy - 1), d = dot(ix + 1, iy + 1, fx - 1, fy - 1);
  return ((a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy) * 1.41;
}

const TAU = Math.PI * 2;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

/**
 * Height of the wave surface at one spot, 0 (the trough) to 1 (the crest).
 * `u` runs 0 to 1 across the panel and `v` 0 to 1 down it; `aspect` is the panel's width over its
 * height, so a wave is the same size in both directions whatever the panel's shape.
 */
export function waveAt(o: WaveOptions, u: number, v: number, aspect: number): number {
  const x = u, y = v / Math.max(0.05, aspect);
  const t = o.angle * Math.PI / 180, cos = Math.cos(t), sin = Math.sin(t);
  const along = x * cos + y * sin, across = -x * sin + y * cos;
  const count = Math.max(0.25, o.count);
  const seed = o.seed | 0;
  // Each seed starts the pattern somewhere else, so Shuffle gives a new surface, not a shifted one.
  const ox = hash(1, 2, seed) * 64, oy = hash(3, 4, seed) * 64;
  let h: number;
  if (o.pattern === 'sand') {
    // Asymmetric ripples: a long windward slope, a short steep lee face, crests that bend and fade.
    const bend = 0.9 * (noise(along * count * 0.22 + ox, across * count * 0.35 + oy, seed) - 0.5);
    const p = ((count * along + bend + hash(11, 12, seed)) % 1 + 1) % 1;
    const s = p < 0.74 ? p / 0.74 : (1 - p) / 0.26;
    const lift = 0.55 + 0.45 * noise(across * count * 0.3 + oy, along * count * 0.18 + ox, seed + 5);
    h = s * s * (3 - 2 * s) * lift;
  } else if (o.pattern === 'rings') {
    // Rings from a spot somewhere near the middle, fading as they spread. A little wobble keeps them from looking drawn.
    const cx = 0.3 + 0.4 * hash(13, 14, seed), cy = (0.3 + 0.4 * hash(15, 16, seed)) / Math.max(0.05, aspect);
    const r = Math.hypot(x - cx, y - cy) + 0.012 * (noise(x * 6 + ox, y * 6 + oy, seed) - 0.5);
    h = 0.5 + 0.5 * Math.cos(TAU * count * r) * Math.exp(-r * 2.2);
  } else if (o.pattern === 'ridges') {
    // Ridged noise: each octave folded at its middle, so crests come to a point and valleys stay soft.
    // Each finer octave is weighted by the one above, so small ridges gather on the big ones.
    let sum = 0, norm = 0, amp = 0.6, f = count * 1.1, weight = 1;
    for (let k = 0; k < 4; k++) {
      const n = gradientNoise(along * f + ox + k * 17.3, across * f * 0.85 + oy + k * 31.7, seed + k);
      let ridge = 1 - Math.min(1, Math.abs(n));
      ridge = ridge * ridge * weight;
      weight = clamp01(ridge * 1.6);
      sum += ridge * amp; norm += amp;
      amp *= 0.45; f *= 2.07;
    }
    h = clamp01(sum / norm / 0.75);
  } else if (o.pattern === 'terraces') {
    // Wandering bands cut into flat ledges, each with a short rounded riser up to the next, like
    // strata on a canyon wall. The bands use the whole range, so every ledge shows.
    const bend = 0.7 * gradientNoise(along * count * 0.45 + ox, across * count * 0.6 + oy, seed);
    const base = 0.5 + 0.5 * Math.sin(TAU * (count * along + bend + hash(21, 22, seed)));
    const levels = 5, lifted = Math.min(levels - 1e-6, base * levels);
    const k = Math.floor(lifted);
    h = (k + smooth(0.62, 1, lifted - k)) / levels;
  } else if (o.pattern === 'stones') {
    // Cells around scattered points: the distance to the nearest point against the second nearest
    // is zero along the grooves and rises toward each stone's middle.
    const sx = x * count * 1.35 + ox, sy = y * count * 1.35 + oy;
    const ix = Math.floor(sx), iy = Math.floor(sy);
    let f1 = Infinity, f2 = Infinity, lift = 1;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const cxi = ix + dx, cyi = iy + dy;
      const px = cxi + 0.15 + 0.7 * hash(cxi, cyi, seed), py = cyi + 0.15 + 0.7 * hash(cyi + 101, cxi + 57, seed);
      const d = Math.hypot(sx - px, sy - py);
      if (d < f1) { f2 = f1; f1 = d; lift = 0.62 + 0.38 * hash(cxi + 7, cyi + 13, seed + 3); }
      else if (d < f2) f2 = d;
    }
    // Rounded shoulders down into the grooves, and a gentle dome over each stone's middle.
    h = smooth(0, 0.34, f2 - f1) * (1 - 0.3 * smooth(0, 0.75, f1)) * lift;
  } else if (o.pattern === 'folds') {
    // Folds gathered at the top that fan out and deepen toward the bottom.
    const down = Math.max(0, Math.min(1, v));
    const spread = 0.32 + 0.68 * down;
    const xf = (u - 0.5) / spread;
    const wobble = 0.22 * (noise(xf * count * 0.8 + ox, down * 1.6 + oy, seed) - 0.5);
    const s = 0.5 + 0.5 * Math.sin(TAU * (count * xf + wobble + hash(19, 20, seed)));
    h = Math.pow(s, 1.35) * (0.3 + 0.7 * down);
  } else if (o.pattern === 'flow') {
    // Bands pushed about by two layers of noise, so they swirl and pinch like a current or grain.
    const n1 = noise(along * count * 0.6 + ox, across * count * 0.9 + oy, seed);
    const n2 = noise(along * count * 1.3 + oy, across * count * 1.8 + ox, seed + 2);
    h = 0.5 + 0.5 * Math.sin(TAU * (count * along + 2.2 * (n1 - 0.5) + 0.8 * (n2 - 0.5) + hash(17, 18, seed)));
  } else if (o.pattern === 'ripple') {
    const a = 25 * Math.PI / 180;
    const p1 = x * Math.cos(t + a) + y * Math.sin(t + a), p2 = x * Math.cos(t - a) + y * Math.sin(t - a);
    h = 0.5 + 0.25 * (Math.sin(TAU * (count * p1 + hash(5, 6, seed))) + Math.sin(TAU * (count * 0.77 * p2 + hash(7, 8, seed))));
  } else if (o.pattern === 'dunes') {
    const f = count * 1.1;
    const n = 0.68 * noise(along * f + ox, across * f * 0.6 + oy, seed) + 0.32 * noise(along * f * 2.1 + oy, across * f * 1.3 + ox, seed + 7);
    // Stretch the middle of the range so hills and hollows both show, with firmer slopes between them.
    h = smooth(0.26, 0.74, n);
  } else {
    // Swell: bands that bend (the phase wanders) and swell and fade (the height wanders).
    const bend = 1.5 * (noise(along * count * 0.35 + ox, across * count * 0.55 + oy, seed) - 0.5);
    const lift = 0.55 + 0.45 * noise(across * count * 0.45 + oy, along * count * 0.3 + ox, seed + 3);
    h = 0.5 + 0.5 * Math.sin(TAU * (count * along + bend + hash(9, 10, seed))) * lift;
  }
  return Math.max(0, Math.min(1, h));
}
