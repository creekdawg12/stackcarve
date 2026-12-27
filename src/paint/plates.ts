import { circlePolyline, pointInPolygon, signedArea, simplifyRdp } from '../geometry/polygon';
import { intersectPolygons } from '../geometry/clipper';
import type { Point2, Polyline } from '../types';
import { blur } from './raster';
import type { LevelMap } from './tone';
import type { PaintShape } from './types';

/** One piece to cut. Inches, measured from the board's lower left corner, y up. */
export interface Piece {
  outer: Polyline;
  holes: Polyline[];
  /** Face area, holes taken out, in square inches. */
  area: number;
}

export interface PlateStack {
  shape: PaintShape;
  width: number;
  height: number;
  /** Outline of the backer board. */
  board: Polyline;
  /** The pieces of each layer, bottom to top, largest first. */
  layers: Piece[][];
  /** Share of the finished face where the board (first) and each layer is what you see. */
  shown: number[];
}

/** Area of a dime, in square inches: pieces under this are the fiddly ones. */
export const DIME = 0.39;

/** The backer board's outline, true to a couple of thousandths. */
export function boardOutline(shape: PaintShape, width: number, height: number): Polyline {
  if (shape === 'circle') return circlePolyline({ x: width / 2, y: height / 2 }, width / 2, 0.002);
  return [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
}

/**
 * Closed outlines around everything at or over one half, as x, y pairs in cells, with the inside on the
 * left. The outermost cells must be under one half, so that every outline closes.
 */
export function outlines(f: Float32Array, w: number, h: number): number[][] {
  // Each crossed cell edge is left by exactly one outline: 2i is the edge from cell i to its right, 2i + 1 the one down.
  const next = new Int32Array(2 * w * h).fill(-1), from: number[] = [];
  const link = (a: number, b: number) => { next[a] = b; from.push(a); };
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const i = y * w + x, a = f[i], b = f[i + 1], c = f[i + w + 1], d = f[i + w];
    const code = (a >= 0.5 ? 1 : 0) | (b >= 0.5 ? 2 : 0) | (c >= 0.5 ? 4 : 0) | (d >= 0.5 ? 8 : 0);
    if (code === 0 || code === 15) continue;
    const T = 2 * i, L = T + 1, B = 2 * (i + w), R = 2 * (i + 1) + 1, joined = a + b + c + d >= 2;
    switch (code) {
      case 1: link(L, T); break;
      case 2: link(T, R); break;
      case 3: link(L, R); break;
      case 4: link(R, B); break;
      case 5: if (joined) { link(R, T); link(L, B); } else { link(L, T); link(R, B); } break;
      case 6: link(T, B); break;
      case 7: link(L, B); break;
      case 8: link(B, L); break;
      case 9: link(B, T); break;
      case 10: if (joined) { link(T, L); link(B, R); } else { link(T, R); link(B, L); } break;
      case 11: link(B, R); break;
      case 12: link(R, L); break;
      case 13: link(R, T); break;
      case 14: link(T, L); break;
    }
  }
  const loops: number[][] = [];
  for (const start of from) {
    if (next[start] < 0) continue;
    const loop: number[] = [];
    for (let e = start; next[e] >= 0;) {
      const i = e >> 1, x = i % w, y = (i - x) / w, down = e & 1, a = f[i], b = down ? f[i + w] : f[i + 1], t = Math.max(0, Math.min(1, (0.5 - a) / (b - a)));
      loop.push(down ? x : x + t, down ? y + t : y);
      const to = next[e];
      next[e] = -1;
      e = to;
    }
    loops.push(loop);
  }
  return loops;
}

/** Loops into pieces: outlines run anticlockwise, holes clockwise, and a hole belongs to the smallest outline around it. */
function pieces(loops: Polyline[]): Piece[] {
  const outers: Piece[] = [], holes: { loop: Polyline; area: number }[] = [];
  for (const loop of loops) {
    const a = signedArea(loop);
    if (a > 0) outers.push({ outer: loop, holes: [], area: a }); else if (a < 0) holes.push({ loop, area: -a });
  }
  const sizes = outers.map(p => p.area), order = outers.map((_, i) => i).sort((a, b) => sizes[a] - sizes[b]);
  for (const hole of holes) {
    const owner = order.find(i => sizes[i] > hole.area && pointInPolygon(hole.loop[0], outers[i].outer));
    if (owner === undefined) continue;
    outers[owner].holes.push(hole.loop);
    outers[owner].area -= hole.area;
  }
  return outers.sort((a, b) => b.area - a.area);
}

/** Cells past the edge of the piece the plates are carried on for, so their outlines cross the edge cleanly before being cut to it. */
const OVER = 6;

/** The plates of a level map as outlines to cut, smooth and exact at the board's edge. */
export function cutPlates(map: LevelMap): PlateStack {
  const { width: W, height: H, margin, ppi, layers, shape, size } = map;
  const w = W - 2 * margin, h = H - 2 * margin, cx = W / 2, cy = H / 2, r = w / 2;
  // Carry every plate on past the edge: whatever is just inside the rim continues outside it.
  const grown = Uint8Array.from(map.levels), shown = new Array<number>(layers + 1).fill(0);
  let face = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, dx = x + 0.5 - cx, dy = y + 0.5 - cy;
    if (shape === 'circle') {
      const d = Math.hypot(dx, dy);
      if (d <= r) { shown[map.levels[i]]++; face++; }
      if (d <= r - 1) continue;
      const k = (r - 1.5) / d;
      grown[i] = d < r + OVER ? map.levels[Math.floor(cy + dy * k) * W + Math.floor(cx + dx * k)] : 0;
    } else {
      const X = Math.max(margin, Math.min(margin + w - 1, x)), Y = Math.max(margin, Math.min(margin + h - 1, y));
      if (X === x && Y === y) { shown[map.levels[i]]++; face++; continue; }
      grown[i] = Math.abs(X - x) < OVER && Math.abs(Y - y) < OVER ? map.levels[Y * W + X] : 0;
    }
  }

  const board = boardOutline(shape, size.width, size.height), out: Piece[][] = [];
  const at = (x: number, y: number): Point2 => ({ x: (x + 0.5 - margin) / ppi, y: size.height - (y + 0.5 - margin) / ppi });
  const inch = 1 / ppi, edge = (p: Point2) => shape === 'circle'
    ? Math.hypot(p.x - size.width / 2, p.y - size.height / 2) > size.width / 2 - inch / 4
    : p.x < inch / 4 || p.y < inch / 4 || p.x > size.width - inch / 4 || p.y > size.height - inch / 4;
  for (let k = 1; k <= layers; k++) {
    let x0 = W, x1 = -1, y0 = H, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (grown[y * W + x] >= k) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) { out.push([]); continue; }
    x0 = Math.max(0, x0 - 4); y0 = Math.max(0, y0 - 4); x1 = Math.min(W - 1, x1 + 4); y1 = Math.min(H - 1, y1 + 4);
    const pw = x1 - x0 + 1, ph = y1 - y0 + 1, part = new Float32Array(pw * ph);
    for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) part[y * pw + x] = grown[(y0 + y) * W + x0 + x] >= k ? 1 : 0;
    // A light blur turns the steps between cells into smooth lines without moving them.
    const loops = outlines(blur(part, pw, ph, 0.95), pw, ph).map(l => {
      const p: Polyline = [];
      for (let i = 0; i < l.length; i += 2) p.push(at(x0 + l[i], y0 + l[i + 1]));
      return simplifyRdp(p, inch * 0.16);
    }).filter(p => p.length >= 3);
    // Only outlines that reach the rim need cutting to it.
    const inside: Polyline[] = [], over: Polyline[] = [];
    for (const l of loops) (l.some(edge) ? over : inside).push(l);
    out.push(pieces([...inside, ...intersectPolygons(over, [board])]));
  }
  return { shape, width: size.width, height: size.height, board, layers: out, shown: shown.map(v => v / Math.max(1, face)) };
}

export interface StackCount {
  pieces: number;
  /** Pieces smaller than a dime. */
  small: number;
  /** Length of every cut, holes and board included, in inches. */
  cut: number;
  /** Layers with anything in them. */
  layers: number;
}

const around = (p: Polyline) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + Math.hypot(b.x - a.x, b.y - a.y); }, 0);

export function countStack(stack: PlateStack): StackCount {
  let total = 0, small = 0, cut = around(stack.board), layers = 0;
  for (const layer of stack.layers) {
    if (layer.length) layers++;
    for (const p of layer) {
      total++;
      if (p.area < DIME) small++;
      cut += around(p.outer) + p.holes.reduce((s, q) => s + around(q), 0);
    }
  }
  return { pieces: total, small, cut, layers };
}
