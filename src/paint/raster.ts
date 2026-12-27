/**
 * Pixel work shared by the painted portrait: blurs, an edge-keeping smoother, and shape clean-up on
 * maps of layer numbers. All of it is plain arithmetic on flat arrays, row by row from the top left,
 * so it runs the same in the page, in a worker and in tests.
 *
 * The clean-up works on the whole stack at once. A map that holds the number of the highest layer at
 * each spot describes every layer (layer k is wherever the number is k or more), so any filter that
 * turns one such map into another leaves each layer lying on the one below it.
 */

function boxRows(s: ArrayLike<number>, d: Float32Array, w: number, h: number, r: number) {
  const k = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let a = s[o] * (r + 1);
    for (let i = 1; i <= r; i++) a += s[o + (i < w ? i : w - 1)];
    for (let x = 0; x < w; x++) {
      d[o + x] = a * k;
      const p = x + r + 1, q = x - r;
      a += s[o + (p < w ? p : w - 1)] - s[o + (q > 0 ? q : 0)];
    }
  }
}

function boxColumns(s: ArrayLike<number>, d: Float32Array, w: number, h: number, r: number) {
  const k = 1 / (2 * r + 1), a = new Float64Array(w);
  for (let x = 0; x < w; x++) a[x] = s[x] * (r + 1);
  for (let i = 1; i <= r; i++) { const o = (i < h ? i : h - 1) * w; for (let x = 0; x < w; x++) a[x] += s[o + x]; }
  for (let y = 0; y < h; y++) {
    const o = y * w, p = (y + r + 1 < h ? y + r + 1 : h - 1) * w, q = (y - r > 0 ? y - r : 0) * w;
    for (let x = 0; x < w; x++) { d[o + x] = a[x] * k; a[x] += s[p + x] - s[q + x]; }
  }
}

/** The mean of a square 2r + 1 cells across, centred on each cell. The edge cells stand in for what lies past them. */
export function boxMean(s: ArrayLike<number>, w: number, h: number, r: number): Float32Array {
  const t = new Float32Array(w * h), d = new Float32Array(w * h);
  boxRows(s, t, w, h, r);
  boxColumns(t, d, w, h, r);
  return d;
}

/** Half widths of three box passes that together spread as far as a Gaussian of this sigma. */
export function threeBoxes(sigma: number): [number, number, number] {
  const ideal = Math.sqrt(4 * sigma * sigma + 1);
  let low = Math.floor(ideal);
  if (low % 2 === 0) low--;
  const lows = Math.round((12 * sigma * sigma - 3 * low * low - 12 * low - 9) / (-4 * low - 4));
  return [0, 1, 2].map(i => ((i < lows ? low : low + 2) - 1) / 2) as [number, number, number];
}

/** Gaussian blur. Small ones are exact; from about three cells up, three box passes stand in for the bell curve. */
export function blur(s: ArrayLike<number>, w: number, h: number, sigma: number): Float32Array {
  if (sigma < 0.3) return Float32Array.from(s);
  if (sigma <= 2.2) {
    const r = Math.max(1, Math.ceil(sigma * 2.8)), k = new Float32Array(r + 1);
    let sum = 0;
    for (let i = 0; i <= r; i++) { k[i] = Math.exp(-i * i / (2 * sigma * sigma)); sum += i ? 2 * k[i] : k[i]; }
    for (let i = 0; i <= r; i++) k[i] /= sum;
    const t = new Float32Array(w * h), d = new Float32Array(w * h), line = new Float32Array(w + 2 * r);
    for (let y = 0; y < h; y++) {
      const o = y * w;
      line.fill(s[o], 0, r);
      for (let x = 0; x < w; x++) line[x + r] = s[o + x];
      line.fill(s[o + w - 1], w + r);
      for (let x = 0; x < w; x++) t[o + x] = line[x + r] * k[0];
      for (let i = 1; i <= r; i++) {
        const c = k[i], a = r - i, b = r + i;
        for (let x = 0; x < w; x++) t[o + x] += c * (line[x + a] + line[x + b]);
      }
    }
    for (let y = 0; y < h; y++) {
      const o = y * w;
      for (let x = 0; x < w; x++) d[o + x] = t[o + x] * k[0];
      for (let i = 1; i <= r; i++) {
        const p = (y - i > 0 ? y - i : 0) * w, q = (y + i < h ? y + i : h - 1) * w, c = k[i];
        for (let x = 0; x < w; x++) d[o + x] += c * (t[p + x] + t[q + x]);
      }
    }
    return d;
  }
  let from: ArrayLike<number> = s, to = new Float32Array(w * h);
  const t = new Float32Array(w * h);
  threeBoxes(sigma).forEach((r, i) => {
    boxRows(from, t, w, h, r);
    boxColumns(t, to, w, h, r);
    from = to;
    if (i === 0) to = new Float32Array(w * h);
  });
  return from as Float32Array;
}

/** Blur that only counts cells inside the subject, so its edge keeps its own tone and takes none from the background. */
export function blurInside(s: ArrayLike<number>, inside: Uint8Array, w: number, h: number, sigma: number): Float32Array {
  const a = new Float32Array(w * h), b = new Float32Array(w * h);
  for (let i = 0; i < a.length; i++) if (inside[i]) { a[i] = s[i]; b[i] = 1; }
  const num = blur(a, w, h, sigma), den = blur(b, w, h, sigma);
  for (let i = 0; i < num.length; i++) num[i] = den[i] > 1e-3 ? num[i] / den[i] : 0;
  return num;
}

/** Edge-keeping smoother (a guided filter steered by the picture itself): flattens skin and cloth texture, leaves real edges where they are. */
export function flatten(g: ArrayLike<number>, w: number, h: number, r: number, eps: number): Float32Array {
  const n = w * h, sq = new Float32Array(n);
  for (let i = 0; i < n; i++) sq[i] = g[i] * g[i];
  const m = boxMean(g, w, h, r), c = boxMean(sq, w, h, r);
  for (let i = 0; i < n; i++) { const v = Math.max(0, c[i] - m[i] * m[i]), a = v / (v + eps); c[i] = a; m[i] *= 1 - a; }
  const a = boxMean(c, w, h, r), b = boxMean(m, w, h, r);
  for (let i = 0; i < n; i++) b[i] += a[i] * g[i];
  return b;
}

/** Slide a soft mask's edge onto the nearest edge in the picture (a guided filter steered by its brightness). */
export function snapToEdges(mask: Float32Array, g: Float32Array, w: number, h: number, r: number, eps = 0.0025): Float32Array {
  const n = w * h, gp = new Float32Array(n), gg = new Float32Array(n);
  for (let i = 0; i < n; i++) { gp[i] = g[i] * mask[i]; gg[i] = g[i] * g[i]; }
  const mg = boxMean(g, w, h, r), mp = boxMean(mask, w, h, r), a = boxMean(gp, w, h, r), v = boxMean(gg, w, h, r);
  for (let i = 0; i < n; i++) { a[i] = (a[i] - mg[i] * mp[i]) / (v[i] - mg[i] * mg[i] + eps); mp[i] -= a[i] * mg[i]; }
  const ma = boxMean(a, w, h, r), mb = boxMean(mp, w, h, r);
  for (let i = 0; i < n; i++) mb[i] += ma[i] * g[i];
  return mb;
}

/* ---------- Clean-up on a map of layer numbers ---------- */

/**
 * Round the outline of every layer at once: each is blurred, then cut again at half, so corners turn
 * into curves and ragged edges even out. Several layers ride in one number, each in its own few binary
 * digits, and because the box passes only ever add and subtract whole numbers they never mix.
 */
export function roundOff(f: Uint8Array, w: number, h: number, sigma: number): Uint8Array<ArrayBuffer> {
  const n = w * h, out = new Uint8Array(n);
  let top = 0;
  for (let i = 0; i < n; i++) if (f[i] > top) top = f[i];
  const boxes = sigma < 0.3 ? [] : threeBoxes(sigma).filter(r => r > 0);
  if (!boxes.length || !top) return Uint8Array.from(f);
  const weight = boxes.reduce((p, r) => p * (2 * r + 1) ** 2, 1), digits = Math.ceil(Math.log2(weight + 1));
  const each = 2 ** digits, fit = Math.max(1, Math.floor(52 / digits)), half = weight / 2;
  const a = new Float64Array(n), b = new Float64Array(n), run = new Float64Array(w), packed = new Float64Array(fit + 1);
  for (let j = 0; j < fit; j++) packed[j + 1] = packed[j] + each ** j;
  for (let k = 0; k < top; k += fit) {
    for (let i = 0; i < n; i++) { const m = f[i] - k; a[i] = m <= 0 ? 0 : packed[m < fit ? m : fit]; }
    for (const r of boxes) {
      for (let y = 0; y < h; y++) {
        const o = y * w;
        let s = a[o] * (r + 1);
        for (let i = 1; i <= r; i++) s += a[o + (i < w ? i : w - 1)];
        for (let x = 0; x < w; x++) { b[o + x] = s; s += a[o + (x + r + 1 < w ? x + r + 1 : w - 1)] - a[o + (x > r ? x - r : 0)]; }
      }
      for (let x = 0; x < w; x++) run[x] = b[x] * (r + 1);
      for (let i = 1; i <= r; i++) { const o = (i < h ? i : h - 1) * w; for (let x = 0; x < w; x++) run[x] += b[o + x]; }
      for (let y = 0; y < h; y++) {
        const o = y * w, p = (y + r + 1 < h ? y + r + 1 : h - 1) * w, q = (y > r ? y - r : 0) * w;
        for (let x = 0; x < w; x++) { a[o + x] = run[x]; run[x] += b[p + x] - b[q + x]; }
      }
    }
    for (let i = 0; i < n; i++) {
      let v = a[i];
      // Lower layers cover more, so the first one short of half ends the count.
      for (let j = 0; j < fit && v > 0; j++) { const rest = Math.floor(v / each); if (v - rest * each <= half) break; out[i]++; v = rest; }
    }
  }
  return out;
}

/** Highest (or lowest) number within a disc of radius r around each cell. Past the edge of the map there is nothing: layer 0. */
function disc(f: Uint8Array, w: number, h: number, r: number, lowest: boolean): Uint8Array<ArrayBuffer> {
  const reach = Math.floor(r + 1e-6);
  if (reach < 1) return Uint8Array.from(f);
  const width = Array.from({ length: reach + 1 }, (_, dy) => Math.floor(Math.sqrt(Math.max(0, r * r - dy * dy)) + 1e-6));
  // rows[k] holds the extreme over the 2k + 1 cells centred on each cell of its row.
  const rows: Uint8Array[] = [f];
  for (let k = 1; k <= width[0]; k++) {
    const p = rows[k - 1], q = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const o = y * w;
      for (let x = 0; x < w; x++) {
        const a = p[o + x], b = x ? p[o + x - 1] : 0, c = x < w - 1 ? p[o + x + 1] : 0;
        q[o + x] = lowest ? (a < b ? (a < c ? a : c) : b < c ? b : c) : (a > b ? (a > c ? a : c) : b > c ? b : c);
      }
    }
    rows.push(q);
  }
  const out = Uint8Array.from(rows[width[0]]);
  for (let dy = 1; dy <= reach; dy++) {
    const p = rows[width[dy]];
    for (let y = 0; y < h; y++) {
      const o = y * w, up = y - dy, down = y + dy;
      for (let x = 0; x < w; x++) {
        const a = up >= 0 ? p[up * w + x] : 0, b = down < h ? p[down * w + x] : 0, i = o + x;
        if (lowest) { if (a < out[i]) out[i] = a; if (b < out[i]) out[i] = b; }
        else { if (a > out[i]) out[i] = a; if (b > out[i]) out[i] = b; }
      }
    }
  }
  return out;
}

/** Take out of every layer what is thinner than twice this radius: slivers, whiskers, narrow necks. */
export function dropThin(f: Uint8Array, w: number, h: number, r: number): Uint8Array<ArrayBuffer> {
  return disc(disc(f, w, h, r, true), w, h, r, false);
}

/** Fill in every layer what a round cutter of this radius cannot get into: tight inside corners and narrow gaps. */
export function fillTight(f: Uint8Array, w: number, h: number, r: number): Uint8Array<ArrayBuffer> {
  return disc(disc(f, w, h, r, false), w, h, r, true);
}

/**
 * Remove pieces smaller than an area from every layer at once, letting each fall to the layer
 * around it; or, with `holes`, fill holes smaller than that. `weight` makes some cells count for
 * more, so a small piece worth keeping (part of an eye) measures large enough to stay.
 *
 * One pass over the cells from the highest number down, joining each to the neighbours already
 * seen (Meijster and Wilkinson's area opening).
 */
export function dropSmall(f: Uint8Array, w: number, h: number, least: number, weight?: Float32Array | null, holes = false): Uint8Array<ArrayBuffer> {
  const n = w * h;
  if (least <= 1) return Uint8Array.from(f);
  // Sizes are kept as 32-bit floats: compare against the same rounding, or "just enough" reads as too little.
  least = Math.fround(least);
  // Holes are pieces of the map turned upside down.
  let top = 0;
  for (let i = 0; i < n; i++) if (f[i] > top) top = f[i];
  const value = holes ? Uint8Array.from(f, v => top - v) : f;
  const start = new Int32Array(top + 2);
  for (let i = 0; i < n; i++) start[top - value[i] + 1]++;
  for (let k = 0; k <= top; k++) start[k + 1] += start[k];
  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) order[start[top - value[i]]++] = i;
  const parent = new Int32Array(n).fill(-1), size = new Float32Array(n);
  // The space around pieces joins at corners as well, so a hole is only a hole when it is closed all round.
  const reach = holes ? 8 : 4, dx = [-1, 1, 0, 0, -1, 1, -1, 1], dy = [0, 0, -1, 1, -1, -1, 1, 1];
  for (let k = 0; k < n; k++) {
    const p = order[k], x = p % w, y = (p - x) / w, v = value[p];
    parent[p] = p;
    let mine = weight ? weight[p] : 1;
    for (let d = 0; d < reach; d++) {
      const X = x + dx[d], Y = y + dy[d];
      if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
      let r = Y * w + X;
      if (parent[r] < 0) continue;
      // Find the neighbour's piece, pointing everything passed straight at it.
      let i = r;
      while (parent[r] !== r) r = parent[r];
      while (parent[i] !== r) { const next = parent[i]; parent[i] = r; i = next; }
      if (r === p) continue;
      if (value[r] === v || size[r] < least) { mine += size[r]; parent[r] = p; }
      // A neighbour big enough to stand on its own keeps its number, and what it stands on is bigger still.
      else if (mine < least) mine = least;
    }
    size[p] = mine;
  }
  const out = new Uint8Array(n);
  for (let k = n - 1; k >= 0; k--) { const p = order[k]; out[p] = parent[p] === p ? value[p] : out[parent[p]]; }
  if (holes) for (let i = 0; i < n; i++) out[i] = top - out[i];
  return out;
}
