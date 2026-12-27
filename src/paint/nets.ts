/**
 * Two small networks from Google's MediaPipe, written out in plain TypeScript so a photo can be
 * read on the device with nothing to download from another site: one finds the person in a photo,
 * the other finds faces and where the eyes, nose and mouth are.
 *
 * Weights: MediaPipe Selfie Segmentation (npm @mediapipe/selfie_segmentation 0.1.1675465747) and
 * MediaPipe Face Detection, short range (npm @mediapipe/face_detection 0.4.1646425229), Copyright
 * Google LLC, Apache License 2.0. Changed here: the weights are repacked as plain 16-bit floats in
 * public/models, and the layers are written out below. See public/models/NOTICE.txt.
 */

/** 16-bit floats, little endian, to 32-bit. */
export function halfFloats(bytes: Uint8Array): Float32Array {
  const n = bytes.length >> 1, out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const h = bytes[2 * i] | bytes[2 * i + 1] << 8, e = h >> 10 & 31, f = h & 1023;
    out[i] = (h & 32768 ? -1 : 1) * (e ? Math.pow(2, e - 15) * (1 + f / 1024) : f / 16777216);
  }
  return out;
}

const relu = (x: Float32Array) => { for (let i = 0; i < x.length; i++) if (x[i] < 0) x[i] = 0; return x; };
const sigmoid = (x: Float32Array) => { for (let i = 0; i < x.length; i++) x[i] = 1 / (1 + Math.exp(-x[i])); return x; };
const hardSwish = (x: Float32Array) => { for (let i = 0; i < x.length; i++) { const v = x[i]; x[i] = v <= -3 ? 0 : v >= 3 ? v : v * (v + 3) / 6; } return x; };
const sum = (x: Float32Array, y: Float32Array) => { const z = new Float32Array(x.length); for (let i = 0; i < z.length; i++) z[i] = x[i] + y[i]; return z; };

/** Reads a network's weights in the order its layers use them. Rasters are square, channels last. */
class Layers {
  private at = 0;
  constructor(private readonly w: Float32Array) {}
  take(n: number) { return this.w.subarray(this.at, this.at += n); }

  /** 1 × 1 convolution, a channels to b. */
  mix(x: Float32Array, a: number, b: number): Float32Array {
    const w = this.take(a * b), c = this.take(b), n = x.length / a, y = new Float32Array(n * b), whole = a & ~3;
    for (let p = 0, i = 0, o = 0; p < n; p++, i += a, o += b) for (let j = 0, k = 0; j < b; j++, k += a) {
      let s = c[j], q = 0;
      for (; q < whole; q += 4) s += x[i + q] * w[k + q] + x[i + q + 1] * w[k + q + 1] + x[i + q + 2] * w[k + q + 2] + x[i + q + 3] * w[k + q + 3];
      for (; q < a; q++) s += x[i + q] * w[k + q];
      y[o + j] = s;
    }
    return y;
  }

  /** Depthwise k × k convolution at a stride, padded the way TensorFlow's SAME is. */
  each(x: Float32Array, n: number, c: number, k: number, stride: number): Float32Array {
    const w = this.take(k * k * c), b = this.take(c), m = Math.ceil(n / stride), pad = Math.max(0, (m - 1) * stride + k - n) >> 1, y = new Float32Array(m * m * c);
    for (let Y = 0; Y < m; Y++) for (let X = 0; X < m; X++) {
      const o = (Y * m + X) * c;
      for (let q = 0; q < c; q++) y[o + q] = b[q];
      for (let j = 0; j < k; j++) {
        const sy = Y * stride - pad + j;
        if (sy < 0 || sy >= n) continue;
        for (let i = 0; i < k; i++) {
          const sx = X * stride - pad + i;
          if (sx < 0 || sx >= n) continue;
          const s = (sy * n + sx) * c, v = (j * k + i) * c;
          for (let q = 0; q < c; q++) y[o + q] += x[s + q] * w[v + q];
        }
      }
    }
    return y;
  }

  /** The first layer: a full k × k convolution from 3 channels, stride 2. */
  stem(x: Float32Array, n: number, c: number, k: number): Float32Array {
    const w = this.take(c * k * k * 3), b = this.take(c), m = n / 2, pad = Math.max(0, (m - 1) * 2 + k - n) >> 1, y = new Float32Array(m * m * c);
    for (let Y = 0; Y < m; Y++) for (let X = 0; X < m; X++) for (let j = 0; j < c; j++) {
      let s = b[j], p = j * k * k * 3;
      for (let v = 0; v < k; v++) {
        const sy = 2 * Y - pad + v;
        if (sy < 0 || sy >= n) { p += k * 3; continue; }
        for (let u = 0; u < k; u++, p += 3) {
          const sx = 2 * X - pad + u;
          if (sx < 0 || sx >= n) continue;
          const i = (sy * n + sx) * 3;
          s += x[i] * w[p] + x[i + 1] * w[p + 1] + x[i + 2] * w[p + 2];
        }
      }
      y[(Y * m + X) * c + j] = s;
    }
    return y;
  }
}

/* ---------- The person ---------- */

const average = (x: Float32Array, c: number) => { const y = new Float32Array(c), n = x.length / c; for (let i = 0; i < x.length; i += c) for (let q = 0; q < c; q++) y[q] += x[i + q]; for (let q = 0; q < c; q++) y[q] /= n; return y; };
const weigh = (x: Float32Array, s: Float32Array) => { const c = s.length, y = new Float32Array(x.length); for (let i = 0; i < x.length; i += c) for (let q = 0; q < c; q++) y[i + q] = x[i + q] * s[q]; return y; };

/** Bilinear, two times larger. */
function twice(x: Float32Array, n: number, c: number): Float32Array {
  const m = 2 * n, y = new Float32Array(m * m * c);
  for (let Y = 0; Y < m; Y++) {
    const fy = Math.max(0, (Y + 0.5) / 2 - 0.5), y0 = Math.min(n - 1, fy | 0), y1 = Math.min(n - 1, y0 + 1), ty = fy - y0;
    for (let X = 0; X < m; X++) {
      const fx = Math.max(0, (X + 0.5) / 2 - 0.5), x0 = Math.min(n - 1, fx | 0), x1 = Math.min(n - 1, x0 + 1), tx = fx - x0;
      const a = (y0 * n + x0) * c, b = (y0 * n + x1) * c, d = (y1 * n + x0) * c, e = (y1 * n + x1) * c, o = (Y * m + X) * c;
      for (let q = 0; q < c; q++) y[o + q] = (x[a + q] * (1 - tx) + x[b + q] * tx) * (1 - ty) + (x[d + q] * (1 - tx) + x[e + q] * tx) * ty;
    }
  }
  return y;
}

export const PERSON_SIZE = 256;

/** 256 × 256 × 3 values from 0 to 1 in; how likely each of the 256 × 256 pixels is part of a person out. */
export function personNet(weights: Float32Array, image: Float32Array): Float32Array {
  const L = new Layers(weights);
  const squeeze = (x: Float32Array, c: number, d: number) => weigh(x, sigmoid(L.mix(relu(L.mix(average(x, c), c, d)), d, c)));
  const block = (x: Float32Array, wide: number, slim: number) => sum(L.mix(squeeze(hardSwish(L.each(hardSwish(L.mix(x, 32, wide)), 16, wide, 5, 1)), wide, slim), wide, 32), x);
  const join = (skip: Float32Array, up: Float32Array, n: number, c: number) => {
    const s = sum(skip, up), a = sigmoid(L.mix(relu(L.mix(average(s, c), c, c)), c, c)), t = relu(L.mix(sum(weigh(skip, a), up), c, c));
    return sum(t, relu(L.each(t, n, c, 3, 1)));
  };
  const s128 = hardSwish(L.stem(image, 256, 16, 3));
  const s64 = L.mix(squeeze(relu(L.each(relu(L.mix(s128, 16, 16)), 128, 16, 3, 2)), 16, 8), 16, 16);
  const t32 = L.mix(relu(L.each(relu(L.mix(s64, 16, 72)), 64, 72, 3, 2)), 72, 24);
  const s32 = sum(L.mix(relu(L.each(relu(L.mix(t32, 24, 88)), 32, 88, 3, 1)), 88, 24), t32);
  let x = L.mix(squeeze(hardSwish(L.each(hardSwish(L.mix(s32, 24, 96)), 32, 96, 5, 2)), 96, 24), 96, 32);
  x = block(block(block(block(x, 128, 32), 128, 32), 96, 24), 96, 24);
  const deep = relu(L.mix(x, 32, 128));
  x = twice(weigh(deep, sigmoid(L.mix(average(x, 32), 32, 128))), 16, 128);
  x = twice(join(s32, L.mix(x, 128, 24), 32, 24), 32, 24);
  x = twice(join(s64, L.mix(x, 24, 16), 64, 16), 64, 16);
  x = join(s128, L.mix(x, 16, 16), 128, 16);
  const w = L.take(64), b = L.take(1)[0], out = new Float32Array(256 * 256);
  for (let Y = 0; Y < 128; Y++) for (let X = 0; X < 128; X++) {
    const i = (Y * 128 + X) * 16;
    for (let v = 0; v < 2; v++) for (let u = 0; u < 2; u++) {
      let s = b;
      const k = (v * 2 + u) * 16;
      for (let q = 0; q < 16; q++) s += x[i + q] * w[k + q];
      out[(2 * Y + v) * 256 + 2 * X + u] = 1 / (1 + Math.exp(-s));
    }
  }
  return out;
}

/* ---------- The face ---------- */

export const FACE_SIZE = 128;

export interface FaceFound {
  /** 0 to 1. */
  score: number;
  /** Shares of the picture looked at: 0 at its left or top, 1 at its right or bottom. */
  x0: number; y0: number; x1: number; y1: number;
  /** Viewer's left eye first: the eye on the left of the picture for a face looking out. */
  eyes: [{ x: number; y: number }, { x: number; y: number }];
  nose: { x: number; y: number };
  mouth: { x: number; y: number };
  ears: [{ x: number; y: number }, { x: number; y: number }];
}

/** Scores and boxes for the 896 places the network looks: 512 on a 16 × 16 grid, 384 on an 8 × 8 one. */
export function faceNet(weights: Float32Array, image: Float32Array): { scores: Float32Array; boxes: Float32Array } {
  const L = new Layers(weights);
  // Each block: a depthwise 3 × 3, a 1 × 1, and the input added back in, padded with empty channels where the output is wider.
  const block = (x: Float32Array, n: number, a: number, b: number, stride: 1 | 2) => {
    const y = L.mix(L.each(x, n, a, 3, stride), a, b), m = n / stride;
    for (let Y = 0; Y < m; Y++) for (let X = 0; X < m; X++) {
      const o = (Y * m + X) * b;
      for (let q = 0; q < a; q++) {
        let v: number;
        if (stride === 1) v = x[(Y * n + X) * a + q];
        else {
          const i = (2 * Y * n + 2 * X) * a + q, d = n * a;
          v = Math.max(x[i], x[i + a], x[i + d], x[i + d + a]);
        }
        y[o + q] += v;
      }
    }
    return relu(y);
  };
  let x = relu(L.stem(image, 128, 24, 5));
  x = block(x, 64, 24, 24, 1); x = block(x, 64, 24, 28, 1); x = block(x, 64, 28, 32, 2);
  x = block(x, 32, 32, 36, 1); x = block(x, 32, 36, 42, 1); x = block(x, 32, 42, 48, 2);
  x = block(x, 16, 48, 56, 1); x = block(x, 16, 56, 64, 1); x = block(x, 16, 64, 72, 1); x = block(x, 16, 72, 80, 1);
  const fine = x = block(x, 16, 80, 88, 1);
  x = block(x, 16, 88, 96, 2);
  for (let i = 0; i < 4; i++) x = block(x, 8, 96, 96, 1);
  const s0 = L.mix(fine, 88, 2), s1 = L.mix(x, 96, 6), b0 = L.mix(fine, 88, 32), b1 = L.mix(x, 96, 96);
  const scores = new Float32Array(896), boxes = new Float32Array(896 * 16);
  scores.set(s0); scores.set(s1, 512); boxes.set(b0); boxes.set(b1, 512 * 16);
  return { scores, boxes };
}

/** Faces in a square 128 × 128 × 3 picture with values from -1 to 1, surest first. Overlapping finds are averaged into one. */
export function findFaces(weights: Float32Array, image: Float32Array, least = 0.5): FaceFound[] {
  const { scores, boxes } = faceNet(weights, image);
  const found: { score: number; v: Float32Array }[] = [];
  for (let i = 0; i < 896; i++) {
    const score = 1 / (1 + Math.exp(-Math.max(-100, Math.min(100, scores[i]))));
    if (score < least) continue;
    const small = i < 512, cell = small ? i >> 1 : Math.floor((i - 512) / 6), n = small ? 16 : 8;
    const ax = (cell % n + 0.5) / n, ay = (Math.floor(cell / n) + 0.5) / n, r = boxes.subarray(i * 16, i * 16 + 16), v = new Float32Array(16);
    const cx = r[0] / 128 + ax, cy = r[1] / 128 + ay, w = r[2] / 128, h = r[3] / 128;
    v[0] = cx - w / 2; v[1] = cy - h / 2; v[2] = cx + w / 2; v[3] = cy + h / 2;
    for (let k = 4; k < 16; k += 2) { v[k] = r[k] / 128 + ax; v[k + 1] = r[k + 1] / 128 + ay; }
    found.push({ score, v });
  }
  found.sort((a, b) => b.score - a.score);
  const out: FaceFound[] = [];
  const area = (v: Float32Array) => Math.max(0, v[2] - v[0]) * Math.max(0, v[3] - v[1]);
  while (found.length) {
    const best = found[0], same: typeof found = [], rest: typeof found = [];
    for (const f of found) {
      const w = Math.max(0, Math.min(best.v[2], f.v[2]) - Math.max(best.v[0], f.v[0])), h = Math.max(0, Math.min(best.v[3], f.v[3]) - Math.max(best.v[1], f.v[1])), both = w * h;
      (both / Math.max(1e-9, area(best.v) + area(f.v) - both) > 0.3 ? same : rest).push(f);
    }
    const v = new Float32Array(16);
    let total = 0;
    for (const f of same.length ? same : [best]) { total += f.score; for (let k = 0; k < 16; k++) v[k] += f.v[k] * f.score; }
    for (let k = 0; k < 16; k++) v[k] /= total;
    const at = (k: number) => ({ x: v[4 + 2 * k], y: v[5 + 2 * k] });
    // The network names points from the face's own side; a face looking out has its right eye on the viewer's left.
    out.push({ score: best.score, x0: v[0], y0: v[1], x1: v[2], y1: v[3], eyes: [at(0), at(1)], nose: at(2), mouth: at(3), ears: [at(4), at(5)] });
    found.splice(0, found.length, ...(same.length ? rest : found.slice(1)));
  }
  return out;
}
