import { blur, blurInside } from './raster';
import type { LevelMap } from './tone';
import { shapeMask } from './tone';

/**
 * How light falls on the glued stack, looked at straight on: a soft lamp up and to the left, so every
 * plate throws a shadow on what is below it, and corners against a wall of plates get less of the room's
 * light. Worked out once per stack and laid over the paint colours, so changing colours costs nothing.
 */
export interface Shade {
  /** Cells across and down, at the level map's scale, with `pad` cells of wall around the piece. */
  width: number;
  height: number;
  pad: number;
  /** What to multiply a colour by, 0 to 255 for 0 to 1. Around the piece it is the wall's own shade. */
  light: Uint8ClampedArray<ArrayBuffer>;
  /** Edges turned to the lamp catch it: how much, 0 to 255. */
  glint: Uint8ClampedArray<ArrayBuffer>;
}

const LAMP = { azimuth: -128, elevation: 47, spread: 11 };
/** Angle that spreads samples evenly over a disc. */
const GOLDEN = 2.399963;

/** Wall shown around the piece, as a share of its width. */
export const WALL_SHARE = 0.055;

export function shade(map: LevelMap, thickness: number, options: { samples?: number; backer?: number } = {}): Shade {
  const { ppi, margin } = map;
  const samples = options.samples ?? 28, backer = options.backer ?? Math.max(0.25, thickness);
  const w = map.width - 2 * margin, h = map.height - 2 * margin, pad = Math.round(w * WALL_SHARE), W = w + 2 * pad, H = h + 2 * pad, n = W * H;
  const inside = shapeMask(map.width, map.height, margin, map.shape), board = new Uint8Array(n), raw = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y + margin) * map.width + x + margin, o = (y + pad) * W + x + pad;
    if (!inside[i]) continue;
    board[o] = 1;
    raw[o] = (backer + map.levels[i] * thickness) * ppi;
  }
  const z = blur(raw, W, H, 0.75);

  // One sweep down the picture per lamp position. `over` is how high the shadow of everything passed
  // so far stands at each cell; it sinks as it goes, and whatever lies below it is in the dark.
  const seen = new Float32Array(n);
  let over = new Float32Array(W), next = new Float32Array(W);
  for (let s = 0; s < samples; s++) {
    const r = LAMP.spread * Math.sqrt((s + 0.5) / samples), t = s * GOLDEN;
    const az = (LAMP.azimuth + 180 + r * Math.cos(t) * 1.4) * Math.PI / 180, el = (LAMP.elevation + r * Math.sin(t)) * Math.PI / 180;
    const shift = Math.cos(az) / Math.sin(az), drop = Math.tan(el) * Math.hypot(1, shift), k = Math.floor(shift), f = shift - k;
    over.fill(0);
    for (let y = 0; y < H; y++) {
      const row = y * W, up = row - W;
      // The wall reaches past every edge, so nothing is shadowed from off the picture.
      next.fill(0, 0, k + 1);
      if (y) for (let x = k + 1, a = 1; x < W; x++, a++) {
        const ha = z[up + a], hb = z[up + a - 1], sa = over[a], sb = over[a - 1];
        next[x] = (sa > ha ? sa : ha) * (1 - f) + (sb > hb ? sb : hb) * f - drop;
      } else next.fill(0);
      for (let x = 0; x < W; x++) {
        const d = next[x] - z[row + x];
        seen[row + x] += d <= 0 ? 1 : d >= 1 ? 0 : 1 - d;
      }
      const swap = over; over = next; next = swap;
    }
  }

  const nook = new Float32Array(n).fill(1), step = thickness * ppi;
  for (const [reach, weight] of [[0.05, 0.3], [0.16, 0.26], [0.5, 0.16]] as const) {
    const b = blur(z, W, H, reach * ppi);
    for (let i = 0; i < n; i++) { const d = (b[i] - z[i]) / step * 1.1; if (d > 0) nook[i] *= 1 - weight * (d < 1 ? d : 1); }
  }

  const light = new Uint8ClampedArray(n), glint = new Uint8ClampedArray(n);
  const ax = Math.cos(LAMP.azimuth * Math.PI / 180), ay = Math.sin(LAMP.azimuth * Math.PI / 180);
  // A sheet of paint is a touch brighter toward the lamp.
  const gx = Math.cos(52 * Math.PI / 180) / 1.4 / W, gy = Math.sin(52 * Math.PI / 180) / 1.4 / H;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, open = seen[i] / samples;
    if (!board[i]) { light[i] = 255 * Math.pow(Math.min(1, (0.4 * nook[i] + 0.66 * open) / 1.06), 1 / 2.2); continue; }
    let v = (0.4 * nook[i] + 0.66 * open * (1.05 - 0.16 * (x * gx + y * gy))) / 1.09;
    const l = x ? z[i - 1] : z[i], q = x < W - 1 ? z[i + 1] : z[i], a = y ? z[i - W] : z[i], b = y < H - 1 ? z[i + W] : z[i];
    // Uphill away from the lamp means the slope faces it.
    const facing = Math.max(-1, Math.min(1, -((q - l) * ax + (b - a) * ay) / 6));
    if (facing < 0) v *= 1 + facing * 0.22; else glint[i] = 255 * 0.085 * facing * open;
    light[i] = 255 * Math.pow(Math.min(1, v), 1 / 2.2);
  }
  // Right against the rim the wall's shade comes and goes with the steps of the grid: even it out along the edge.
  const wall = Uint8Array.from(board, b => 1 - b), soft = blurInside(Float32Array.from(light), wall, W, H, 1.6);
  for (let i = 0; i < n; i++) if (wall[i]) light[i] = soft[i];
  return { width: W, height: H, pad, light, glint };
}
