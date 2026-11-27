import type { WavePattern } from '../types';

export interface WaveOptions {
  pattern: WavePattern;
  /** Roughly how many crests cross the panel's width. */
  count: number;
  /** Direction the waves travel, in degrees: 0 across the panel, 90 up it. */
  angle: number;
  seed: number;
}

export const WAVE_PATTERNS: { id: WavePattern; label: string; blurb: string }[] = [
  { id: 'swell', label: 'Swell', blurb: 'Long rolling bands that drift and bend, like open water.' },
  { id: 'ripple', label: 'Ripple', blurb: 'Two wave trains crossing, for a tighter, busier surface.' },
  { id: 'dunes', label: 'Dunes', blurb: 'Soft irregular hills with no repeat.' }
];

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

const TAU = Math.PI * 2;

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
  if (o.pattern === 'ripple') {
    const a = 25 * Math.PI / 180;
    const p1 = x * Math.cos(t + a) + y * Math.sin(t + a), p2 = x * Math.cos(t - a) + y * Math.sin(t - a);
    h = 0.5 + 0.25 * (Math.sin(TAU * (count * p1 + hash(5, 6, seed))) + Math.sin(TAU * (count * 0.77 * p2 + hash(7, 8, seed))));
  } else if (o.pattern === 'dunes') {
    const f = count * 1.1;
    const n = 0.68 * noise(along * f + ox, across * f * 0.6 + oy, seed) + 0.32 * noise(along * f * 2.1 + oy, across * f * 1.3 + ox, seed + 7);
    // Stretch the middle of the range so hills and hollows both show.
    h = Math.max(0, Math.min(1, (n - 0.22) / 0.56));
  } else {
    // Swell: bands that bend (the phase wanders) and swell and fade (the height wanders).
    const bend = 1.5 * (noise(along * count * 0.35 + ox, across * count * 0.55 + oy, seed) - 0.5);
    const lift = 0.55 + 0.45 * noise(across * count * 0.45 + oy, along * count * 0.3 + ox, seed + 3);
    h = 0.5 + 0.5 * Math.sin(TAU * (count * along + bend + hash(9, 10, seed))) * lift;
  }
  return Math.max(0, Math.min(1, h));
}
