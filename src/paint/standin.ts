import type { StackOut } from './bench';
import { cutPlates } from './plates';
import { shade } from './shade';
import { MARGIN, shapeMask, shapeRatio, type LevelMap } from './tone';
import type { PaintSettings } from './types';

/** Cells along the longer side. Coarse, since it is on screen for a moment and has no detail to show. */
const CELLS = 220;
/** Where its light comes from: up and to the left, and from in front. */
const LAMP = [-0.66, -0.46, 0.6];

/**
 * A plain head and shoulders, cut and painted like any other piece. The plan shows it while the first
 * photo is being read, so what is on screen has the right size, shape and colours from the start.
 */
export function standIn(paint: Pick<PaintSettings, 'shape' | 'layers' | 'clothes'>, width: number, thickness: number): StackOut {
  const { shape, layers } = paint, ratio = shapeRatio(shape);
  const w = Math.round(CELLS / ratio), h = Math.round(w * ratio), W = w + 2 * MARGIN, H = h + 2 * MARGIN;
  const levels = new Uint8Array(W * H), piece = shapeMask(W, H, MARGIN, shape), cap = Math.max(0.05, Math.min(1, paint.clothes));
  /** Light on an egg around (cx, cy), 0 to 1, or nothing outside it. */
  const egg = (u: number, v: number, cx: number, cy: number, rx: number, ry: number) => {
    const x = (u - cx) / rx, y = (v - cy) / ry, z = 1 - x * x - y * y;
    return z < 0 ? null : Math.max(0, x * LAMP[0] + y * LAMP[1] + Math.sqrt(z) * LAMP[2]);
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!piece[i]) continue;
    // In widths of the piece, from its middle.
    const u = (x + 0.5 - W / 2) / w, v = (y + 0.5 - H / 2) / w;
    const head = egg(u, v, 0, -0.12, 0.155, 0.205), neck = Math.abs(u) < 0.075 && v > -0.1 && v < 0.3 ? 0.3 : null, body = egg(u, Math.min(v, 0.52), 0, 0.52, 0.45, 0.36);
    const height = head ?? (body !== null ? body * cap : neck);
    if (height !== null) levels[i] = 1 + Math.min(layers - 1, Math.floor(height * layers));
  }
  const map: LevelMap = { width: W, height: H, margin: MARGIN, ppi: w / width, levels, layers, shape, size: { width, height: width * ratio } };
  return { stack: cutPlates(map), map, shade: shade(map, thickness, { samples: 12 }), frame: { x: 0.5, y: 0.5, size: 1 }, draft: true };
}
