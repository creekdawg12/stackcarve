import { blur, blurInside, boxMean, dropSmall, dropThin, fillTight, flatten, roundOff } from './raster';
import type { Face, Frame, PaintSettings, PaintShape, Photo } from './types';

/**
 * From a photo to a stack of plates.
 *
 * Height is brightness, not depth: plate 1 is the subject's outline, and every plate after it covers
 * the parts of the picture that are at least so bright. Painted dark to light and glued in order, the
 * stack is the portrait. What makes it readable, and possible to cut, happens on the way: the light is
 * evened out a little, clothes are held low so the face gets most of the steps, outlines are rounded,
 * and pieces too small to handle are dropped, except around the eyes and mouth, where small ones stay.
 *
 * Every step works on one map holding, for each spot, the number of the highest plate there. That is
 * what guarantees each plate lies wholly on the one below it.
 */

/** Cells along the longer side of the piece. Fine enough that a 1/8 in bit still spans a few on a 24 in piece. */
export const CELLS = 720;
/** Cells worked out past the edge of the piece, so nothing near the edge is shaped by where the map stops. */
export const MARGIN = 10;

export interface ToneInput {
  photo: Photo;
  /** Cutout on its own grid, 0 = background. Null keeps the whole photo. */
  mask: Uint8Array | null;
  /** Hold-low and fine-detail marks on the same grid (see packMarks). */
  marks: Uint8Array | null;
  grid: { width: number; height: number };
  frame: Frame;
  faces: Face[];
  paint: PaintSettings;
  /** Width of the finished piece, in inches. */
  width: number;
  cells?: number;
}

export interface LevelMap {
  /** Cells across and down, margin included. */
  width: number;
  height: number;
  margin: number;
  /** Cells per inch. */
  ppi: number;
  /** Highest plate at each cell: 0 = bare backer board, 1 = the outline only, up to the number of layers. */
  levels: Uint8Array;
  layers: number;
  shape: PaintShape;
  /** The piece, in inches. */
  size: { width: number; height: number };
}

/** Height of a piece over its width. */
export function shapeRatio(shape: PaintShape): number {
  return shape === 'tall' ? 1.25 : 1;
}

/** Pixels and weights to read for each of n cells laid across a to b, averaging where the photo is shrunk. Off the photo, its last pixel stands in. */
function taps(a: number, b: number, n: number, size: number): { at: Int32Array; w: Float32Array; start: Int32Array } {
  const k = (b - a) / n, r = Math.max(1, k), at: number[] = [], w: number[] = [], start = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    start[i] = at.length;
    const c = a + (i + 0.5) * k - 0.5;
    let sum = 0;
    for (let j = Math.ceil(c - r); j <= c + r; j++) {
      const q = Math.max(0, 1 - Math.abs(j - c) / r);
      if (q <= 0) continue;
      at.push(Math.max(0, Math.min(size - 1, j)));
      w.push(q);
      sum += q;
    }
    for (let j = start[i]; j < w.length; j++) w[j] /= sum;
  }
  start[n] = at.length;
  return { at: Int32Array.from(at), w: Float32Array.from(w), start };
}

/** One channel of a picture, laid onto W × H cells covering x0..x1, y0..y1 of it. */
export function layOnto(s: ArrayLike<number>, w: number, h: number, box: { x0: number; y0: number; x1: number; y1: number }, W: number, H: number): Float32Array {
  const X = taps(box.x0, box.x1, W, w), Y = taps(box.y0, box.y1, H, h);
  const rows = new Map<number, Float32Array>(), out = new Float32Array(W * H);
  const row = (y: number) => {
    let r = rows.get(y);
    if (!r) {
      r = new Float32Array(W);
      const o = y * w;
      for (let x = 0; x < W; x++) { let v = 0; for (let j = X.start[x]; j < X.start[x + 1]; j++) v += s[o + X.at[j]] * X.w[j]; r[x] = v; }
      rows.set(y, r);
    }
    return r;
  };
  for (let y = 0; y < H; y++) {
    const o = y * W;
    for (let j = Y.start[y]; j < Y.start[y + 1]; j++) { const r = row(Y.at[j]), q = Y.w[j]; for (let x = 0; x < W; x++) out[o + x] += r[x] * q; }
    // Rows already passed are never read again.
    const from = Y.at[Y.start[y]];
    for (const k of rows.keys()) if (k < from) rows.delete(k);
  }
  return out;
}

/** 1 where a cell centre lies within the piece. */
export function shapeMask(W: number, H: number, margin: number, shape: PaintShape): Uint8Array {
  const out = new Uint8Array(W * H), w = W - 2 * margin, h = H - 2 * margin, r2 = (w / 2) ** 2;
  for (let y = margin; y < margin + h; y++) for (let x = margin; x < margin + w; x++) {
    if (shape !== 'circle' || (x + 0.5 - W / 2) ** 2 + (y + 0.5 - H / 2) ** 2 <= r2) out[y * W + x] = 1;
  }
  return out;
}

const BINS = 2048;

/**
 * Tones inside a region stretched over 0 to 1. Part straight stretch, which keeps the photo's own
 * contrast, and part evened out by how much of the region holds each tone, which spreads the steps
 * over the tones a face is actually made of.
 */
function stretch(t: Float32Array, weight: Float32Array, low: number, high: number, equal: number): (v: number) => number {
  const hist = new Float64Array(BINS);
  let total = 0;
  for (let i = 0; i < t.length; i++) {
    if (weight[i] <= 0) continue;
    hist[Math.max(0, Math.min(BINS - 1, Math.floor(t[i] * BINS)))] += weight[i];
    total += weight[i];
  }
  if (total <= 0) return () => 0;
  const share = new Float32Array(BINS + 1);
  let run = 0, lo = 0, hi = BINS;
  for (let b = 0; b < BINS; b++) {
    if (run <= total * low) lo = b;
    run += hist[b];
    if (run < total * high) hi = b + 1;
    share[b + 1] = run / total;
  }
  const a = lo / BINS, span = Math.max(0.02, (hi - lo) / BINS);
  return v => {
    const line = Math.max(0, Math.min(1, (v - a) / span));
    if (equal <= 0) return line;
    const p = Math.max(0, Math.min(BINS, v * BINS)), b = Math.min(BINS - 1, Math.floor(p));
    return (1 - equal) * line + equal * (share[b] + (share[b + 1] - share[b]) * (p - b));
  };
}

/** Bounding box of the cells where a map is over a value, grown by a margin. Null when there are none. */
function boxAbove(m: Float32Array, w: number, h: number, value: number, grow: number) {
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x] > value) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  x0 = Math.max(0, x0 - grow); y0 = Math.max(0, y0 - grow); x1 = Math.min(w - 1, x1 + grow); y1 = Math.min(h - 1, y1 + grow);
  return { x0, y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

export function levelMap(input: ToneInput): LevelMap {
  const { photo, mask, marks, grid, frame, faces, paint } = input;
  const layers = Math.max(2, Math.min(40, Math.round(paint.layers)));
  const ratio = shapeRatio(paint.shape), cells = input.cells ?? CELLS;
  const w = Math.round(ratio > 1 ? cells / ratio : cells), h = Math.round(w * ratio);
  const W = w + 2 * MARGIN, H = h + 2 * MARGIN, n = W * H;
  const size = { width: input.width, height: input.width * ratio }, ppi = w / input.width;

  // Where the cells fall on the photo, as shares of its width and height.
  const across = frame.size * photo.width, cell = across / w;
  const cx = frame.x * photo.width, cy = frame.y * photo.height;
  const box = { x0: cx - cell * W / 2, y0: cy - cell * H / 2, x1: cx + cell * W / 2, y1: cy + cell * H / 2 };
  const onGrid = { x0: box.x0 * grid.width / photo.width, x1: box.x1 * grid.width / photo.width, y0: box.y0 * grid.height / photo.height, y1: box.y1 * grid.height / photo.height };

  // Above the photo there is nothing. At its sides and below, a subject that runs off the photo carries on.
  const light = layOnto(photo.light, photo.width, photo.height, box, W, H);
  let inside: Float32Array;
  if (mask) {
    const m = Float32Array.from(mask, v => v ? 1 : 0);
    inside = layOnto(blur(m, grid.width, grid.height, 0.8), grid.width, grid.height, onGrid, W, H);
  } else inside = new Float32Array(n).fill(1);
  for (let y = 0; y < H && box.y0 + (y + 0.5) * cell < 0; y++) inside.fill(0, y * W, (y + 1) * W);

  let low: Float32Array | null = null, fine: Float32Array | null = null;
  if (marks) {
    low = layOnto(Uint8Array.from(marks, v => v & 15), grid.width, grid.height, onGrid, W, H);
    fine = layOnto(Uint8Array.from(marks, v => v >> 4), grid.width, grid.height, onGrid, W, H);
    for (let i = 0; i < n; i++) { low[i] = Math.min(1, low[i] / 15); fine[i] = Math.min(1, fine[i] / 15); }
  }

  /* ---------- Tone ---------- */

  const body = new Uint8Array(n);
  for (let i = 0; i < n; i++) body[i] = inside[i] > 0.5 ? 1 : 0;
  // The cutout's last couple of cells hold a little background: read the tone from just inside them instead.
  const near = boxMean(body, W, H, 2), core = new Uint8Array(n);
  for (let i = 0; i < n; i++) core[i] = near[i] > 0.985 ? 1 : 0;
  const spread = blurInside(light, core, W, H, 4), wide = blurInside(light, body, W, H, 7);
  const tone = new Float32Array(n);
  for (let i = 0; i < n; i++) tone[i] = core[i] ? light[i] : spread[i] > 0 ? spread[i] : wide[i];
  if (paint.even > 0) {
    // Even out broad light, so the shaded side of a face gets steps too.
    const broad = blurInside(tone, body, W, H, w * 0.092);
    let sum = 0, count = 0;
    for (let i = 0; i < n; i++) if (body[i]) { sum += broad[i]; count++; }
    const mean = count ? sum / count : 0;
    for (let i = 0; i < n; i++) if (body[i]) tone[i] -= paint.even * (broad[i] - mean);
  }

  // The face counts for more than hair, hat and backdrop when the steps are shared out.
  const free = new Float32Array(n), held = new Float32Array(n);
  const ovals = faces.map(f => {
    const X = (f.middle.x * photo.width - box.x0) / cell, Y = (f.middle.y * photo.height - box.y0) / cell, s = f.scale * photo.width / cell;
    return { X, Y, rx: 1.15 * s, ry: 1.55 * s };
  });
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!body[i]) continue;
    let face = 0;
    for (const o of ovals) { const d = ((x - o.X) / o.rx) ** 2 + ((y - o.Y) / o.ry) ** 2; if (d < 4) face = Math.max(face, Math.exp(-d * d * 0.7)); }
    const l = low ? low[i] : 0;
    free[i] = (1 - l) * (1 + 3 * face);
    held[i] = l > 0.5 ? 1 : 0;
  }

  // Smoothing and rounding follow the size of the picture; bit and smallest piece are real inches.
  const round = Math.max(0, paint.round), smooth = w * 0.0075 * (0.4 + 0.6 * round);
  const calm = (t: Float32Array, inner: Uint8Array, cols: number, rows: number, amount: number): Float32Array => {
    const r = Math.round(amount * 1.15);
    let out = t;
    if (r >= 1) { out = flatten(out, cols, rows, r, 0.0055); out = flatten(out, cols, rows, r, 0.0055); }
    return blurInside(out, inner, cols, rows, amount * 0.55);
  };
  const even = calm(tone, body, W, H, smooth);
  const cap = Math.max(0.05, Math.min(1, paint.clothes));
  const main = stretch(even, free, 0.01, 0.993, 0.55), cloth = low ? stretch(even, held, 0.02, 0.98, 0) : null;
  /** Tone to height, 0 to 1. */
  const rise = (v: number, l: number) => l <= 0 ? main(v) : l >= 1 ? cloth!(v) * cap : (1 - l) * main(v) + l * cloth!(v) * cap;
  const height = new Float32Array(n);
  for (let i = 0; i < n; i++) if (body[i]) height[i] = rise(even[i], low ? low[i] : 0);

  // Around the eyes and mouth the photo is smoothed less.
  const zone = fine ? boxAbove(fine, W, H, 0.02, 16) : null;
  const cut = <T extends Float32Array | Uint8Array>(s: T): T => {
    const d = new (s.constructor as new (n: number) => T)(zone!.w * zone!.h);
    for (let y = 0; y < zone!.h; y++) { const o = (zone!.y0 + y) * W + zone!.x0; d.set(s.subarray(o, o + zone!.w), y * zone!.w); }
    return d;
  };
  if (fine && zone) {
    const sharp = calm(cut(tone), cut(body), zone.w, zone.h, smooth * 0.35);
    for (let y = 0; y < zone.h; y++) for (let x = 0; x < zone.w; x++) {
      const i = (zone.y0 + y) * W + zone.x0 + x;
      if (fine[i] > 0 && body[i]) height[i] += (rise(sharp[y * zone.w + x], low ? low[i] : 0) - height[i]) * fine[i];
    }
  }

  /* ---------- Plates ---------- */

  const piece = shapeMask(W, H, MARGIN, paint.shape);
  // The highest plate each spot is bright enough for.
  const steps = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (body[i]) steps[i] = 1 + Math.min(layers - 1, Math.floor(height[i] * layers));
  const turn = w * 0.0029 * round, neck = Math.max(0.16, paint.bit) * ppi / 2, cutter = paint.bit * ppi / 2;
  let levels = fillTight(dropThin(roundOff(steps, W, H, turn), W, H, neck), W, H, cutter);
  if (fine && zone) {
    // The same again around the eyes and mouth, rounded less and with thinner slivers allowed.
    const part = fillTight(dropThin(roundOff(cut(steps), zone.w, zone.h, turn * 0.35), zone.w, zone.h, Math.min(neck, 0.035 * ppi)), zone.w, zone.h, cutter);
    for (let y = 0; y < zone.h; y++) for (let x = 0; x < zone.w; x++) { const i = (zone.y0 + y) * W + zone.x0 + x; if (fine[i] > 0.5) levels[i] = part[y * zone.w + x]; }
    levels = fillTight(levels, W, H, cutter);
  }
  for (let i = 0; i < n; i++) if (!piece[i]) levels[i] = 0;

  // A piece around the eyes or mouth may be under half the usual size.
  const least = Math.PI / 4 * paint.smallest ** 2 * ppi * ppi;
  let count: Float32Array | null = null, gaps: Float32Array | null = null;
  if (fine && zone) {
    count = new Float32Array(n).fill(1); gaps = new Float32Array(n).fill(1);
    for (let i = 0; i < n; i++) if (fine[i] > 0.5) { count[i] = 1 / 0.45; gaps[i] = 0.8 / 0.35; }
  }
  levels = dropSmall(levels, W, H, least, count);
  levels = dropSmall(levels, W, H, least * 0.8, gaps, true);
  for (let i = 0; i < n; i++) if (!piece[i]) levels[i] = 0;
  // Cut to the board's edge, a plate can be left with a long sliver along the rim. Take those off, but not the
  // corners where an outline simply meets the edge.
  const sturdy = dropThin(levels, W, H, Math.min(neck, 0.06 * ppi)), thin = new Uint8Array(n);
  for (let i = 0; i < n; i++) thin[i] = levels[i] - sturdy[i];
  const slivers = dropSmall(thin, W, H, Math.max(8, (0.12 * ppi) ** 2));
  for (let i = 0; i < n; i++) levels[i] -= slivers[i];
  return { width: W, height: H, margin: MARGIN, ppi, levels, layers, shape: paint.shape, size };
}
