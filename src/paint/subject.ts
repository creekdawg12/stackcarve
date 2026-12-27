import { FACE_SIZE, PERSON_SIZE, findFaces, personNet, type FaceFound } from './nets';
import { blur, blurInside, boxMean, dropSmall, snapToEdges } from './raster';
import { layOnto, shapeRatio } from './tone';
import type { Face, Frame, PaintShape } from './types';

/**
 * Reading a photo of a person: who is in it, where the faces are, and from those a first cutout,
 * a frame, and the two sets of marks a portrait needs (what to hold low, where to keep fine detail).
 * All of it is a starting point the brushes can correct.
 */

export interface Planes { width: number; height: number; r: Uint8Array; g: Uint8Array; b: Uint8Array }

export function planesOf(rgba: ArrayLike<number>, width: number, height: number): Planes {
  const n = width * height, r = new Uint8Array(n), g = new Uint8Array(n), b = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    // Whatever is see-through reads as white paper.
    const a = rgba[4 * i + 3] / 255, back = 255 * (1 - a);
    r[i] = rgba[4 * i] * a + back; g[i] = rgba[4 * i + 1] * a + back; b[i] = rgba[4 * i + 2] * a + back;
  }
  return { width, height, r, g, b };
}

/** Brightness, 0 to 1. */
export function lightOf(p: Planes): Float32Array {
  const out = new Float32Array(p.width * p.height);
  for (let i = 0; i < out.length; i++) out[i] = (0.3 * p.r[i] + 0.59 * p.g[i] + 0.11 * p.b[i]) / 255;
  return out;
}

type Box = { x0: number; y0: number; x1: number; y1: number };

/** Part of a photo as an n × n × 3 picture with values from lo to hi. Off the photo is grey. */
function view(p: Planes, box: Box, n: number, lo: number, hi: number, grey = false): Float32Array {
  const out = new Float32Array(n * n * 3), k = (hi - lo) / 255;
  [p.r, p.g, p.b].forEach((c, q) => { const v = layOnto(c, p.width, p.height, box, n, n); for (let i = 0; i < v.length; i++) out[3 * i + q] = lo + k * v[i]; });
  if (grey) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const X = box.x0 + (x + 0.5) * (box.x1 - box.x0) / n, Y = box.y0 + (y + 0.5) * (box.y1 - box.y0) / n;
    if (X < 0 || Y < 0 || X > p.width || Y > p.height) out.fill((lo + hi) / 2, 3 * (y * n + x), 3 * (y * n + x) + 3);
  }
  return out;
}

/* ---------- The cutout ---------- */

interface Region { list: Int32Array; x0: number; y0: number; x1: number; y1: number }

/** Connected areas of one value, largest first. */
function regions(m: Uint8Array, w: number, h: number, value: number): Region[] {
  const seen = new Uint8Array(m.length), queue = new Int32Array(m.length), out: Region[] = [];
  for (let s = 0; s < m.length; s++) {
    if (m[s] !== value || seen[s]) continue;
    let head = 0, tail = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
    queue[tail++] = s; seen[s] = 1;
    const visit = (q: number) => { if (m[q] === value && !seen[q]) { seen[q] = 1; queue[tail++] = q; } };
    while (head < tail) {
      const p = queue[head++], x = p % w, y = (p - x) / w;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x) visit(p - 1);
      if (x < w - 1) visit(p + 1);
      if (y) visit(p - w);
      if (y < h - 1) visit(p + w);
    }
    out.push({ list: queue.slice(0, tail), x0, y0, x1, y1 });
  }
  return out.sort((a, b) => b.list.length - a.list.length);
}

/** Cut the people out of a photo: 255 where a person is, 0 elsewhere. Null when nobody is found. */
export function cutPeople(weights: Float32Array, p: Planes): Uint8Array | null {
  const { width: w, height: h } = p, n = w * h, N = PERSON_SIZE;
  /** Ask the network about part of the photo, then again mirrored, and average the two. */
  const ask = (box: Box): Float32Array => {
    const img = view(p, box, N, 0, 1), back = new Float32Array(img.length);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) for (let c = 0; c < 3; c++) back[(y * N + N - 1 - x) * 3 + c] = img[(y * N + x) * 3 + c];
    const a = personNet(weights, img), b = personNet(weights, back);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) a[y * N + x] = (a[y * N + x] + b[y * N + N - 1 - x]) / 2;
    return layOnto(a, N, N, { x0: -box.x0 * N / (box.x1 - box.x0), x1: (w - box.x0) * N / (box.x1 - box.x0), y0: -box.y0 * N / (box.y1 - box.y0), y1: (h - box.y0) * N / (box.y1 - box.y0) }, w, h);
  };
  const long = Math.max(w, h);
  const solid = (s: Float32Array) => { const b = blur(s, w, h, long / 420), m = new Uint8Array(n); for (let i = 0; i < n; i++) m[i] = b[i] > 0.5 ? 1 : 0; return m; };
  const main = (m: Uint8Array) => { const all = regions(m, w, h, 1); return all.length && all[0].list.length > n * 0.012 ? all.filter(r => r.list.length > all[0].list.length * 0.15) : []; };

  let soft = ask({ x0: 0, y0: 0, x1: w, y1: h }), who = main(solid(soft));
  if (!who.length) return null;
  const x0 = Math.min(...who.map(r => r.x0)), x1 = Math.max(...who.map(r => r.x1)) + 1, y0 = Math.min(...who.map(r => r.y0)), y1 = Math.max(...who.map(r => r.y1)) + 1;
  const near = { x0: Math.max(0, x0 - (x1 - x0) / 2), x1: Math.min(w, x1 + (x1 - x0) / 2), y0: Math.max(0, y0 - (y1 - y0) / 2), y1: Math.min(h, y1 + (y1 - y0) / 2) };
  if ((near.x1 - near.x0) * (near.y1 - near.y0) < n * 0.75) {
    // Someone small in the photo gets a second, closer look.
    const close = ask(near);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      soft[i] *= 0.3;
      if (x >= near.x0 && x < near.x1 && y >= near.y0 && y < near.y1) soft[i] += 0.7 * close[i];
    }
    who = main(solid(soft));
    if (!who.length) return null;
  }
  soft = snapToEdges(soft, lightOf(p), w, h, Math.max(2, Math.round(long / 90)));
  const m = solid(soft), keep = new Uint8Array(n);
  for (const r of main(m)) for (const i of r.list) keep[i] = 255;
  // Small holes inside a person are filled; real gaps, such as under an arm, stay open.
  for (const r of regions(keep, w, h, 0)) {
    if (r.x0 === 0 || r.y0 === 0 || r.x1 === w - 1 || r.y1 === h - 1) continue;
    let sum = 0;
    for (const i of r.list) sum += soft[i];
    if (r.list.length < n * 0.0015 || r.list.length < n * 0.02 && sum / r.list.length > 0.2) for (const i of r.list) keep[i] = 255;
  }
  return keep;
}

/* ---------- Faces ---------- */

const MOST_FACES = 8;
/** Below this the network is guessing: a cat's face scores about two thirds, a person's nine tenths. */
const SURE = 0.75;

/** Faces in a photo, largest first. `mask`, the cutout at the same size, says where to look more closely. */
export function facesIn(weights: Float32Array, p: Planes, mask: Uint8Array | null): Face[] {
  const { width: w, height: h } = p;
  type Seen = FaceFound & { box: Box };
  const seen: Seen[] = [];
  const look = (box: Box, least: number): Seen[] => {
    const W = box.x1 - box.x0, H = box.y1 - box.y0;
    const at = (q: { x: number; y: number }) => ({ x: box.x0 + q.x * W, y: box.y0 + q.y * H });
    return findFaces(weights, view(p, box, FACE_SIZE, -1, 1, true), least).map(f => ({
      ...f, eyes: [at(f.eyes[0]), at(f.eyes[1])] as FaceFound['eyes'], nose: at(f.nose), mouth: at(f.mouth), ears: [at(f.ears[0]), at(f.ears[1])] as FaceFound['ears'],
      box: { x0: box.x0 + f.x0 * W, x1: box.x0 + f.x1 * W, y0: box.y0 + f.y0 * H, y1: box.y0 + f.y1 * H }
    }));
  };
  const square = (cx: number, cy: number, r: number): Box => ({ x0: cx - r, x1: cx + r, y0: cy - r, y1: cy + r });
  const overlap = (a: Box, b: Box) => {
    const both = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
    return both / Math.max(1e-9, Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0)));
  };
  const add = (list: Seen[]) => { for (const f of list) if (!seen.some(s => overlap(s.box, f.box) > 0.35)) seen.push(f); };

  add(look(square(w / 2, h / 2, Math.max(w, h) / 2), 0.55));
  if (mask) for (const r of regions(Uint8Array.from(mask, v => v ? 1 : 0), w, h, 1).slice(0, 4)) {
    // The head is in the upper part of a standing figure, and faces this network misses are small ones.
    const W = r.x1 - r.x0 + 1, H = r.y1 - r.y0 + 1, side = Math.min(Math.max(W, 0.35 * H), H) * 1.1;
    add(look(square((r.x0 + r.x1) / 2, r.y0 + side * 0.46, side / 2), 0.55));
    // The top of the figure, wherever it stands off centre.
    let sum = 0, count = 0;
    const band = r.y0 + H * 0.12;
    for (const i of r.list) { const x = i % w, y = (i - x) / w; if (y <= band) { sum += x; count++; } }
    if (count) add(look(square(sum / count, r.y0 + side * 0.3, side * 0.34), 0.6));
  }
  // Found once, each face is looked at again up close, which places the eyes and mouth more exactly.
  const out = seen.map(f => {
    const cx = (f.box.x0 + f.box.x1) / 2, cy = (f.box.y0 + f.box.y1) / 2, r = Math.max(f.box.x1 - f.box.x0, f.box.y1 - f.box.y0) * 1.05;
    const again = look(square(cx, cy, r), 0.4).filter(g => overlap(g.box, f.box) > 0.5)[0];
    return again ? { ...again, score: Math.max(f.score, again.score) } : f;
  });
  const share = (q: { x: number; y: number }) => ({ x: q.x / w, y: q.y / h });
  return out.map((f): Face => {
    const ex = (f.eyes[0].x + f.eyes[1].x) / 2, ey = (f.eyes[0].y + f.eyes[1].y) / 2;
    const between = Math.hypot(f.eyes[1].x - f.eyes[0].x, f.eyes[1].y - f.eyes[0].y), down = Math.hypot(f.mouth.x - ex, f.mouth.y - ey);
    // Turned away, the eyes come closer together; tipped up or down, the mouth does. The larger of the two holds.
    return {
      eyes: [share(f.eyes[0]), share(f.eyes[1])], nose: share(f.nose), mouth: share(f.mouth), ears: [share(f.ears[0]), share(f.ears[1])],
      middle: share({ x: (ex + f.mouth.x) / 2, y: (ey + f.mouth.y) / 2 }), scale: Math.max(between, 0.92 * down) / w, score: f.score
    };
  }).filter((f, _, all) => f.score >= SURE && f.scale > 0.25 * Math.max(...all.map(g => g.scale))).sort((a, b) => b.scale - a.scale).slice(0, MOST_FACES);
}

/** A face's own directions and size, in pixels of a w × h picture. */
function pose(f: Face, w: number, h: number) {
  const at = (q: { x: number; y: number }) => ({ x: q.x * w, y: q.y * h });
  const l = at(f.eyes[0]), r = at(f.eyes[1]), mouth = at(f.mouth), el = at(f.ears[0]), er = at(f.ears[1]);
  const eyes = { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2 };
  const unit = (x: number, y: number) => { const d = Math.hypot(x, y) || 1; return { x: x / d, y: y / d }; };
  const across = unit(r.x - l.x, r.y - l.y), chinward = unit(mouth.x - eyes.x, mouth.y - eyes.y);
  // Square to the eyes, leaning toward the mouth: a turned head's mouth is not straight below its eyes.
  const down = unit(-across.y * 0.6 + chinward.x * 0.4, across.x * 0.6 + chinward.y * 0.4);
  const s = f.scale * w, side = { x: down.y, y: -down.x };
  const local = (x: number, y: number) => { const dx = x - eyes.x, dy = y - eyes.y; return { a: (dx * side.x + dy * side.y) / s, b: (dx * down.x + dy * down.y) / s }; };
  const chin = local(mouth.x + (mouth.x - eyes.x) * 0.62, mouth.y + (mouth.y - eyes.y) * 0.62), ears = local((el.x + er.x) / 2, (el.y + er.y) / 2);
  return { s, eyes, local, l, r, mouth, nose: at(f.nose), across: side, down, chin, neck: (chin.a + ears.a) / 2 };
}

/* ---------- The frame ---------- */

/** The square or round part of the photo to make, when nobody has framed it by hand. */
export function autoFrame(photo: { width: number; height: number }, faces: Face[], mask: Uint8Array | null, grid: { width: number; height: number }, shape: PaintShape): Frame {
  const { width: w, height: h } = photo, ratio = shapeRatio(shape);
  let x0 = 0, x1 = w, y0 = 0, y1 = h;
  if (mask) {
    let a = grid.width, b = -1, c = grid.height, d = -1;
    for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) if (mask[y * grid.width + x]) { if (x < a) a = x; if (x > b) b = x; if (y < c) c = y; if (y > d) d = y; }
    if (b >= a) { x0 = a * w / grid.width; x1 = (b + 1) * w / grid.width; y0 = c * h / grid.height; y1 = (d + 1) * h / grid.height; }
  }
  if (!faces.length) {
    // Whatever was cut out, whole, with a little air. Where it runs off the photo the piece stops there too.
    const size = mask ? Math.max(x1 - x0, (y1 - y0) / ratio) * (shape === 'circle' ? 1.16 : 1.08) : Math.min(w, h / ratio);
    const left = x0 <= 1 ? 0 : -Infinity, right = x1 >= w - 1 ? w : Infinity, top = y0 <= 1 ? 0 : -Infinity, bottom = y1 >= h - 1 ? h : Infinity;
    const fit = Math.min(size, right - left, (bottom - top) / ratio);
    const hold = (v: number, half: number, lo: number, hi: number) => Math.max(lo + half, Math.min(hi - half, v));
    return { x: hold((x0 + x1) / 2, fit / 2, left, right) / w, y: hold((y0 + y1) / 2, fit * ratio / 2, top, bottom) / h, size: fit / w };
  }
  // Heads and shoulders: the top of the head a little inside the edge, the chins about two thirds down.
  const poses = faces.map(f => pose(f, w, h));
  let top = Infinity, chin = -Infinity, left = Infinity, right = -Infinity;
  for (const p of poses) {
    // The top of the hat or hair is read off the cutout above the face; failing that it is about as far above the eyes as the chin is below.
    let t = p.eyes.y - 1.75 * p.s;
    if (mask) {
      const gx = grid.width / w, gy = grid.height / h, a = Math.max(0, Math.floor((p.eyes.x - 0.8 * p.s) * gx)), b = Math.min(grid.width - 1, Math.ceil((p.eyes.x + 0.8 * p.s) * gx));
      let found = Infinity;
      for (let x = a; x <= b; x++) { let y = Math.max(0, Math.min(grid.height - 1, Math.round(p.eyes.y * gy))); while (y > 0 && mask[(y - 1) * grid.width + x]) y--; if (y < found) found = y; }
      if (Number.isFinite(found)) t = Math.min(p.eyes.y - 1.1 * p.s, Math.max(found / gy, p.eyes.y - 4 * p.s));
    }
    top = Math.min(top, t);
    chin = Math.max(chin, p.eyes.y + 1.7 * p.s);
    left = Math.min(left, p.eyes.x - 1.5 * p.s);
    right = Math.max(right, p.eyes.x + 1.5 * p.s);
  }
  const head = chin - top, share = shape === 'circle' ? 0.6 : 0.62, wide = (right - left) / (faces.length > 1 ? 0.78 : 0.7);
  // A head the photo itself cuts off is cut by the piece's edge too, not by a straight line with board above it.
  let cut = 0;
  if (mask) for (let x = 0; x < grid.width; x++) if (mask[x] && mask[grid.width + x] && Math.abs((x + 0.5) * w / grid.width - (left + right) / 2) < head) cut++;
  const air = cut * w / grid.width > 0.2 * head ? 0 : 0.1;
  // Below the photo there is nothing but more of its last row, so reach past it only a little unless the chin would be cut.
  const room = (h - top) / (1 - air - 0.03), tight = head / 0.8;
  const tall = Math.max(Math.min(Math.max(head / share, wide * ratio), Math.max(room, tight)), 1), size = tall / ratio, y = top - air * tall;
  // Middle of the heads, pulled a little toward the middle of the shoulders.
  const heads = (left + right) / 2, pull = 0.5 * poses[0].s, body = Math.max(heads - pull, Math.min(heads + pull, (Math.max(x0, heads - size / 2) + Math.min(x1, heads + size / 2)) / 2));
  return { x: (0.6 * heads + 0.4 * body) / w, y: (y + tall / 2) / h, size: size / w };
}

/* ---------- Marks ---------- */

/** In a map of marks, the low four bits say how firmly a spot is held low, the high four how much fine detail it keeps. */
export const packMarks = (low: number, fine: number) => Math.round(Math.max(0, Math.min(1, low)) * 15) | Math.round(Math.max(0, Math.min(1, fine)) * 15) << 4;

/**
 * True for a colour photo, false for black and white, toned prints included. In a toned print every
 * spot of one brightness has one tint; in a colour photo spots of one brightness differ.
 */
export function inColour(p: Planes): boolean {
  const n = p.width * p.height, bins = 32, count = new Float64Array(bins), sum = new Float64Array(bins * 2), square = new Float64Array(bins);
  for (let i = 0; i < n; i++) {
    const l = 0.299 * p.r[i] + 0.587 * p.g[i] + 0.114 * p.b[i], u = (p.b[i] - l) * 0.564, v = (p.r[i] - l) * 0.713, k = Math.min(bins - 1, l * bins / 256 | 0);
    count[k]++; sum[2 * k] += u; sum[2 * k + 1] += v; square[k] += u * u + v * v;
  }
  let spread = 0;
  for (let k = 0; k < bins; k++) if (count[k]) spread += square[k] - (sum[2 * k] ** 2 + sum[2 * k + 1] ** 2) / count[k];
  return Math.sqrt(spread / Math.max(1, n)) > 4;
}

const step = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * First marks for a portrait: clothes held low, eyes and mouths kept fine. Works on the cutout's own
 * grid. Where a collar or neckline runs is a guess from the face's place and size, corrected by what
 * the picture shows: whether each spot looks more like the skin of the face or like the clothes well below it.
 */
export function autoMarks(p: Planes, mask: Uint8Array | null, faces: Face[]): Uint8Array {
  const { width: w, height: h } = p, n = w * h, out = new Uint8Array(n);
  if (!faces.length) return out;
  const poses = faces.map(f => pose(f, w, h));
  const body = (i: number) => !mask || mask[i] !== 0;

  // Without colour, shirt fronts and bare throats look alike, so the held part starts right under the
  // neck instead of at the bottom of an open collar.
  const colour = inColour(p);

  // How surely each spot is not clothes, from where it lies on the body, and samples of skin and of cloth.
  const prior = new Float32Array(n), skin = new Float32Array(n), cloth = new Uint8Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!body(i)) continue;
    let free = 0, face = 0, worn = 1;
    for (const q of poses) {
      const { a, b } = q.local(x + 0.5, y + 0.5), side = Math.abs(a - q.chin.a * Math.max(0, Math.min(1, b / 1.65))), neck = Math.abs(a - q.neck);
      // Everything above the mouth is head, hat or hair. Beside the jaw it may be a shoulder already.
      const beside = b < 0.9 ? 0.996 : 0.996 - (colour ? 0.88 : 0.98) * step(0.9, 1.75, b);
      const jaw = side < 1.15 ? (b < 1.45 ? 0.996 : 0.996 - 0.12 * step(1.45, 1.8, b)) * (1 - step(1.75, 2, b)) : 0;
      // The neck, then an open collar narrowing to a point.
      const half = b < 2.05 ? 0.78 : colour ? 0.78 * Math.max(0, 1 - (b - 2.05) / 1.2) : 0;
      const throat = b > 1 ? (1 - step(half * 0.85, half * 1.15 + 0.05, neck)) * (b < 2.05 ? 0.9 : 0.75) : 0;
      free = Math.max(free, beside, jaw * (1 - step(0.9, 1.15, side)), throat);
      const oval = ((a - q.chin.a * 0.5) / 0.85) ** 2 + ((b - 0.72) / 0.85) ** 2;
      if (oval < 1 && b > -0.1) face = 1;
      // The torso and the tops of the shoulders, not the arms, which may be bare.
      if (!(b > 3.3 ? neck < 1.7 : b > 1.95 && neck > half + 0.4 && neck < 1.9)) worn = 0;
    }
    prior[i] = free; skin[i] = face; cloth[i] = worn;
  }

  // What skin looks like in this photo, in light and in shade, and what the clothes look like.
  const Y = 18, C = 24, bins = Y * C * C, key = new Int32Array(n), onSkin = new Float32Array(bins), onCloth = new Float32Array(bins);
  const bin = (l: number, u: number, v: number) => {
    const q = (t: number, k: number, count: number) => Math.max(0, Math.min(count - 1, Math.floor(t * k)));
    return q(l, Y / 256, Y) * C * C + q(u + 72, C / 144, C) * C + q(v + 72, C / 144, C);
  };
  let skins = 0, cloths = 0;
  for (let i = 0; i < n; i++) {
    if (!body(i)) continue;
    const l = 0.299 * p.r[i] + 0.587 * p.g[i] + 0.114 * p.b[i], u = (p.b[i] - l) * 0.564, v = (p.r[i] - l) * 0.713;
    key[i] = bin(l, u, v);
    if (skin[i]) { for (const [dim, weight] of [[1, 1], [0.75, 0.5], [0.52, 0.4]] as const) onSkin[bin(l * dim, u * dim, v * dim)] += weight; skins += 1.9; }
    if (cloth[i]) { onCloth[key[i]]++; cloths++; }
  }
  const smooth = (t: Float32Array) => {
    // A little of each bin spills into its neighbours, so a shade not met exactly still counts.
    for (const [stride, count] of [[1, C], [C, C], [C * C, Y]] as const) {
      const s = Float32Array.from(t);
      for (let i = 0; i < bins; i++) { const at = Math.floor(i / stride) % count; t[i] = 0.5 * s[i] + 0.25 * (at ? s[i - stride] : s[i]) + 0.25 * (at < count - 1 ? s[i + stride] : s[i]); }
    }
  };
  smooth(onSkin); smooth(onCloth);
  const soft = new Float32Array(n), light = lightOf(p), size = poses[0].s;
  for (let i = 0; i < n; i++) {
    if (!body(i)) continue;
    const f = Math.max(0.004, Math.min(0.996, prior[i]));
    let odds = Math.log(f / (1 - f));
    // Without colour a white shirt matches the light side of a face, so a match there counts for little.
    if (skins > 50 && cloths > 50) odds += 1.3 * Math.max(-2.2, Math.min(colour ? 2.2 : 0.4, Math.log((onSkin[key[i]] / skins + 2e-4) / (onCloth[key[i]] / cloths + 2e-4))));
    soft[i] = 1 / (1 + Math.exp(odds));
  }
  const edge = snapToEdges(soft, light, w, h, Math.max(2, Math.round(size * 0.09)), 0.002), held = new Uint8Array(n);
  for (let i = 0; i < n; i++) held[i] = body(i) && edge[i] > 0.5 ? 1 : 0;
  // No islands: a patch of cloth-coloured skin, or a skin-coloured patch out on a sleeve, follows what is around it.
  const least = Math.max(20, 0.35 * size ** 2), whole = dropSmall(dropSmall(held, w, h, least), w, h, least, null, true);
  // Crisp where the picture has an edge of its own, a collar or a neckline; elsewhere, down a scarf or long hair, a fade.
  const crisp = blur(whole, w, h, 0.8), fade = blurInside(whole, Uint8Array.from({ length: n }, (_, i) => body(i) ? 1 : 0), w, h, Math.max(1, size * 0.22));
  const calm = blur(light, w, h, 1), slope = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; slope[i] = Math.hypot(calm[i + 1] - calm[i - 1], calm[i + w] - calm[i - w]); }
  const drawn = boxMean(slope, w, h, 2);

  const spots = poses.flatMap(q => {
    const at = (k: { x: number; y: number }, rx: number, ry: number) => ({ q, x: k.x, y: k.y, rx: rx * q.s, ry: ry * q.s });
    const lip = { x: (q.nose.x + q.mouth.x) / 2 + (q.mouth.x - q.nose.x) * 0.05, y: (q.nose.y + q.mouth.y) / 2 + (q.mouth.y - q.nose.y) * 0.05 };
    return [at(q.l, 0.37, 0.2), at(q.r, 0.37, 0.2), at(q.mouth, 0.52, 0.16), at(lip, 0.33, 0.15)];
  });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!body(i)) continue;
    let fine = 0;
    for (const s of spots) {
      const dx = x + 0.5 - s.x, dy = y + 0.5 - s.y;
      const d = ((dx * s.q.across.x + dy * s.q.across.y) / s.rx) ** 2 + ((dx * s.q.down.x + dy * s.q.down.y) / s.ry) ** 2;
      if (d < 5) fine = Math.max(fine, Math.exp(-d * d * 0.7));
    }
    const sure = step(0.02, 0.055, drawn[i]);
    out[i] = packMarks(sure * Math.max(0, Math.min(1, (crisp[i] - 0.5) * 1.6 + 0.5)) + (1 - sure) * fade[i], fine);
  }
  return out;
}
