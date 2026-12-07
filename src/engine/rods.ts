import type { DowelHole, Part2D, Polyline, RodEnd, RodInfo, SliceLayer, WarningItem } from '../types';
import { differencePolygons, intersectPolygons, offsetPolygons, unionPolygons } from '../geometry/clipper';
import { pointInSolid } from '../geometry/polygon';
import { rect, type RodPlacement } from './wallart';

/**
 * Rods for slabs that stand apart from each other.
 *
 * Touching slabs are glued face to face, so two rods through a hidden strip are only there to line
 * them up. Slabs with air between them have nothing but the rods: a thin plate standing a hand's
 * width off the wall, held only along its back edge, bows and its gap closes at the front, where it
 * shows. So these rods go through the body of the slabs as well: two along the back edge that
 * nearly every slab shares, then as many more as it takes for no part of a slab to be further than
 * `reach` from a rod. A spacer on every rod in every gap sets the spacing; nuts on the ends clamp
 * the stack into one rigid piece.
 *
 * A rod runs through a row of neighbouring slabs and stops where the next one is too small to take
 * a hole there. Rods are kept back from the edges you look at (the profile, the top and the
 * bottom) so they sit in the shadow between the slabs; only a slab too small for that gets a hole
 * closer to its edge.
 */
export interface ThroughRodOptions {
  /** Drawing y of the flat back edge. */
  backY: number;
  /** Depth of the strip along the back edge that the two back rods run through. */
  zoneDepth: number;
  holeDiameter: number;
  /** Wood left between a hole and any edge. */
  edgeClearance: number;
  thickness: number;
  /** Distance from one slab's start to the next (thickness plus gap). */
  pitch: number;
  gap: number;
  /** No part of a slab should be further than this from a rod, in inches. */
  reach: number;
  /** False when the slabs keep a curved back, so there is no strip for back rods. Default true. */
  flatBack?: boolean;
}

/** How far a rod is kept behind the edges you look at, beyond the plain hole clearance. */
export function rodSetback(gap: number): number {
  return Math.max(0.75, 2 * gap);
}

/** Thread left past the outer face of the last slab at each end of a rod, for a washer and a nut. */
export function rodEndAllowance(holeDiameter: number): number {
  return Math.max(0.25, Math.min(0.5, Math.round(holeDiameter * 1.25 * 16) / 16));
}

/** A thin (jam) nut is about five eighths of the rod's diameter; the rod is a little under its hole. */
export function thinNut(holeDiameter: number): number {
  return 0.625 * Math.max(0.1, holeDiameter - 1 / 32);
}

/** True when a thin nut, with a little room to spare, fits in the gap between two slabs. */
export function nutFitsGap(gap: number, holeDiameter: number): boolean {
  return gap >= thinNut(holeDiameter) + 0.02;
}

interface Grid { x0: number; y0: number; step: number; w: number; h: number }

/** Even-odd fill of closed loops onto grid points. */
function fill(loops: Polyline[], g: Grid, out: Uint8Array, value: number, owner?: Uint8Array, ownerValue = 0) {
  const xs: number[] = [];
  for (let j = 0; j < g.h; j++) {
    const y = g.y0 + j * g.step + 1e-7; // a hair off the row so a vertex on it is counted once
    xs.length = 0;
    for (const loop of loops) {
      const n = loop.length;
      for (let i = 0; i < n; i++) {
        const p = loop[i], q = loop[(i + 1) % n];
        if ((p.y > y) === (q.y > y)) continue;
        xs.push(p.x + (y - p.y) * (q.x - p.x) / (q.y - p.y));
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil((xs[k] - g.x0) / g.step - 1e-9)), i1 = Math.min(g.w - 1, Math.floor((xs[k + 1] - g.x0) / g.step + 1e-9));
      for (let i = i0; i <= i1; i++) { out[j * g.w + i] = value; if (owner) owner[j * g.w + i] = ownerValue; }
    }
  }
}

/** Stretches of a slab's outline that lie on the flat back edge, as [from, to] along x. */
function backEdges(outer: Polyline, backY: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < outer.length; i++) {
    const p = outer[i], q = outer[(i + 1) % outer.length];
    if (Math.abs(p.y - backY) < 1e-4 && Math.abs(q.y - backY) < 1e-4 && Math.abs(p.x - q.x) > 1e-6) out.push([Math.min(p.x, q.x), Math.max(p.x, q.x)]);
  }
  return out;
}

interface Candidate { cell: number; from: number; to: number; gain: number; /** Share of its slabs where the rod sits well back from the edges you see. */ hidden: number }

/** A small max-heap on gain, for lazy greedy selection. */
class Heap {
  private items: Candidate[] = [];
  get size() { return this.items.length; }
  peek() { return this.items[0]; }
  push(c: Candidate) {
    const a = this.items; a.push(c);
    let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (a[p].gain >= a[i].gain) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
  }
  pop(): Candidate | undefined {
    const a = this.items;
    if (!a.length) return undefined;
    const top = a[0], last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < a.length && a[l].gain > a[m].gain) m = l;
        if (r < a.length && a[r].gain > a[m].gain) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]]; i = m;
      }
    }
    return top;
  }
}

export function placeThroughRods(layers: SliceLayer[], o: ThroughRodOptions): ThroughRodPlacement {
  const r = o.holeDiameter / 2;
  const clearance = r + o.edgeClearance;
  const setback = rodSetback(o.gap);
  const reach = Math.max(1, o.reach);
  const flatBack = o.flatBack !== false;
  const slices: Part2D[][] = layers.map(l => l.parts.filter(p => p.role !== 'backer'));
  const L = slices.length;

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, count = 0;
  for (const parts of slices) for (const p of parts) for (const q of p.outer) {
    if (q.x < minX) minX = q.x;
    if (q.x > maxX) maxX = q.x;
    if (q.y < minY) minY = q.y;
    if (q.y > maxY) maxY = q.y;
    count++;
  }
  if (!count || maxX - minX < o.holeDiameter || maxY - minY < o.holeDiameter) return { rods: [], warnings: [], summary: null };

  // The grid of places a rod may go. One row lies exactly on the line the back rods share.
  const offBack = Math.max(o.zoneDepth / 2, clearance);
  const ySpine = o.backY + offBack;
  const stepFor = (s: number) => (Math.floor((maxX - minX) / s) + 1) * (Math.floor((maxY - minY) / s) + 2) * L;
  const step = stepFor(0.25) <= 4_000_000 ? 0.25 : 0.5;
  const y0 = ySpine - Math.ceil((ySpine - minY) / step) * step;
  const g: Grid = { x0: minX, y0, step, w: Math.floor((maxX - minX) / step + 1e-9) + 1, h: Math.floor((maxY - y0) / step + 1e-9) + 1 };
  const jSpine = Math.round((ySpine - y0) / step);
  const cells = g.w * g.h;

  // Per slab position: 0 air, 1 wood, 2 a hole fits with clearance, 3 a hole fits well back from the edges you see.
  const cls: Uint8Array[] = [];
  const owner: Uint8Array[] = [];
  for (let l = 0; l < L; l++) {
    const c = new Uint8Array(cells), own = new Uint8Array(cells);
    slices[l].forEach((part, k) => {
      const voids = [...part.structuralHoles, ...part.hollowCuts];
      fill([part.outer, ...voids], g, c, 1, own, k + 1);
      let hard = offsetPolygons([part.outer], -clearance);
      const grown = voids.flatMap(v => offsetPolygons([v], clearance));
      if (grown.length && hard.length) hard = differencePolygons(hard, grown);
      if (!hard.length) return;
      fill(hard, g, c, 2, own, k + 1);
      // Back from the profile, the top and the bottom, but not from the back edge, which nobody sees:
      // grow the slab backward past that edge before shrinking it.
      const strips = flatBack ? backEdges(part.outer, o.backY).map(([a, b]) => rect(a, o.backY - 2 * (clearance + setback), b, o.backY + 1e-3)) : [];
      const grownBack = strips.length ? unionPolygons([part.outer, ...strips]) : [part.outer];
      const deep = intersectPolygons(offsetPolygons(grownBack, -(clearance + setback)), hard);
      if (deep.length) fill(deep, g, c, 3, own, k + 1);
    });
    cls.push(c); owner.push(own);
  }

  // What needs holding: every bit of wood, sampled on a coarser grid, until a rod is within reach of it.
  const sample = (stride: number) => { const rc = Math.ceil(reach / (step * stride)); return (2 * rc + 1) ** 2 * 0.8; };
  let stride = 2;
  if (cells * L * sample(stride) > 120_000_000) stride = 4;
  const cs = step * stride;
  const cw = Math.floor((g.w - 1) / stride) + 1, ch = Math.floor((g.h - 1) / stride) + 1;
  const need: Uint8Array[] = [];
  let totalNeed = 0;
  const partCells = new Map<Part2D, number>();
  for (let l = 0; l < L; l++) {
    const n = new Uint8Array(cw * ch);
    for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
      const k = owner[l][(j * stride) * g.w + i * stride];
      if (!k || !cls[l][(j * stride) * g.w + i * stride]) continue;
      n[j * cw + i] = k;
      totalNeed++;
      const part = slices[l][k - 1];
      partCells.set(part, (partCells.get(part) ?? 0) + 1);
    }
    need.push(n);
  }
  const reachCells = reach / cs;
  const disc: [number, number][] = [];
  for (let dj = -Math.ceil(reachCells); dj <= Math.ceil(reachCells); dj++) for (let di = -Math.ceil(reachCells); di <= Math.ceil(reachCells); di++) {
    if (di * di + dj * dj <= reachCells * reachCells) disc.push([di, dj]);
  }

  const rodsOf = new Map<Part2D, { x: number; y: number }[]>();
  const xyOf = (cell: number) => ({ x: g.x0 + (cell % g.w) * step, y: g.y0 + Math.floor(cell / g.w) * step });
  /** How long each slab is. Two rods lock a slab against turning only when they are a fair way apart, and a short slab does without. */
  const lengthOf = new Map<Part2D, number>();
  for (const parts of slices) for (const part of parts) {
    let lo = Infinity, hi = -Infinity;
    for (const q of part.outer) { if (q.x < lo) lo = q.x; if (q.x > hi) hi = q.x; }
    lengthOf.set(part, hi - lo);
  }
  const sepOf = (part: Part2D) => Math.max(1, Math.min(4, 0.3 * (lengthOf.get(part) ?? 0)));
  // A first rod is what holds a slab at all. A second stops it turning on the first: worth a rod of
  // its own for a big slab, but a small one only gets it from a rod that earns its keep elsewhere too.
  const FIRST = 1_000_000;
  const second = (part: Part2D) => (lengthOf.get(part) ?? 0) >= 3 ? Math.max(4, Math.min(60, 0.25 * (partCells.get(part) ?? 0))) : 0;

  /** Wood newly within reach if a rod went here, plus a bonus for each slab it gives a first or second rod. */
  const gainOf = (c: Candidate, apply = false) => {
    const { x, y } = xyOf(c.cell);
    const ci = (c.cell % g.w) / stride, cj = Math.floor(c.cell / g.w) / stride;
    let gain = 0;
    for (let l = c.from; l <= c.to; l++) {
      const k = owner[l][c.cell];
      if (!k) continue;
      const part = slices[l][k - 1];
      const have = rodsOf.get(part);
      if (!have || !have.length) gain += FIRST + second(part);
      else if (have.length === 1 && Math.hypot(have[0].x - x, have[0].y - y) >= sepOf(part)) gain += second(part);
      const n = need[l];
      for (const [di, dj] of disc) {
        const i = Math.round(ci + di), j = Math.round(cj + dj);
        if (i < 0 || j < 0 || i >= cw || j >= ch) continue;
        if (n[j * cw + i] !== k) continue;
        gain++;
        if (apply) n[j * cw + i] = 0;
      }
      if (apply) { if (have) have.push({ x, y }); else rodsOf.set(part, [{ x, y }]); }
    }
    return gain;
  };

  const chosen: Candidate[] = [];
  const spineCount = { n: 0 };
  // Rods that share slabs, or end in the same gap, keep apart: by choice a good way, so each earns
  // its keep; at the least far enough for wood between the holes and room for two nuts side by side.
  const minSpacing = Math.max(1.5, 4 * o.holeDiameter);
  const leastSpacing = 2 * o.holeDiameter + 0.125;
  const tooClose = (c: Candidate, spacing: number) => {
    const a = xyOf(c.cell);
    return chosen.some(d => d.from <= c.to + 1 && c.from <= d.to + 1 && Math.hypot(xyOf(d.cell).x - a.x, xyOf(d.cell).y - a.y) < spacing);
  };
  /** Rows of neighbouring slabs that can all take a hole at one grid point: each is a rod that could be. */
  const runsAt = (cell: number, into: Candidate[]) => {
    let from = -1, deep = 0;
    for (let l = 0; l <= L; l++) {
      const c = l < L ? cls[l][cell] : 0;
      if (c >= 2) { if (from < 0) { from = l; deep = 0; } if (c === 3) deep++; continue; }
      if (from >= 0) {
        if (l - 1 > from) into.push({ cell, from, to: l - 1, gain: 0, hidden: deep / (l - from) });
        from = -1;
      }
    }
  };
  const take = (c: Candidate, spine = false) => { gainOf(c, true); chosen.push(c); if (spine) spineCount.n++; };

  // 1. Two rods along the back edge, through as many slabs as possible and a good way apart.
  if (flatBack && jSpine >= 0 && jSpine < g.h) {
    const row: Candidate[] = [];
    for (let i = 0; i < g.w; i++) runsAt(jSpine * g.w + i, row);
    // At each place along the strip keep the longest run only.
    const best = new Map<number, Candidate>();
    for (const c of row) { const b = best.get(c.cell); if (!b || c.to - c.from > b.to - b.from) best.set(c.cell, c); }
    const line = [...best.values()];
    const len = (c: Candidate) => c.to - c.from + 1;
    const apart = Math.max(2, 0.3 * (maxX - minX));
    let pair: [Candidate, Candidate] | null = null, pairScore = -1;
    for (let a = 0; a < line.length; a++) for (let b = a + 1; b < line.length; b++) {
      const d = Math.abs(line[a].cell - line[b].cell) * step;
      if (d < apart) continue;
      // Slabs held matter most; between equals, further apart is steadier.
      const score = len(line[a]) + len(line[b]) + 0.02 * d;
      if (score > pairScore) { pairScore = score; pair = [line[a], line[b]]; }
    }
    if (pair) { take(pair[0], true); take(pair[1], true); }
    else if (line.length) take(line.reduce((m, c) => len(c) > len(m) ? c : m), true);
  }

  // 2. Rods through the body, a greedy pick at a time: first those that hide between the slabs for
  // most of their length, then any place a hole fits, for whatever is still not held.
  // A rod that gives a slab its first hold always goes in. Rods that only bring more of a slab within
  // reach stop at a sensible number: past that the piece wants thicker stock, not more hardware.
  const minGain = Math.max(6, Math.ceil(0.0015 * totalNeed));
  const MAX_RODS = 24;
  let capped = false;
  const pool: Candidate[] = [];
  for (let cell = 0; cell < cells; cell++) runsAt(cell, pool);
  for (const hiddenEnough of [0.6, 0]) {
    const heap = new Heap();
    for (const c of pool) {
      if (c.hidden < hiddenEnough) continue;
      c.gain = gainOf(c);
      if (c.gain >= minGain) heap.push(c);
    }
    while (heap.size) {
      const c = heap.pop()!;
      // Gains only fall as rods go in, so a stale figure is an upper bound: refresh it and see if it still leads.
      const fresh = gainOf(c);
      if (fresh < minGain) continue;
      const holds = fresh >= FIRST;
      if (tooClose(c, holds ? leastSpacing : minSpacing)) continue;
      if (!holds && chosen.length >= MAX_RODS) { capped = true; break; }
      const next = heap.peek();
      if (next && fresh < next.gain) { c.gain = fresh; heap.push(c); continue; }
      take(c);
    }
  }

  // Number them: the back rods first, upper one first, then the rest from the back edge forward.
  const spine = chosen.slice(0, spineCount.n).sort((a, b) => xyOf(b.cell).x - xyOf(a.cell).x);
  const body = chosen.slice(spineCount.n).sort((a, b) => xyOf(a.cell).y - xyOf(b.cell).y || xyOf(b.cell).x - xyOf(a.cell).x);
  const rods: RodInfo[] = [];
  [...spine, ...body].forEach((c, n) => {
    const { x, y } = xyOf(c.cell);
    const columnId = `R${n + 1}`;
    for (let l = c.from; l <= c.to; l++) {
      const k = owner[l][c.cell];
      if (!k) continue;
      const hole: DowelHole = { x, y, diameter: o.holeDiameter, columnId };
      slices[l][k - 1].dowels.push(hole);
    }
    const span = (c.to - c.from) * o.pitch + o.thickness;
    rods.push({
      columnId, x, y, offBack: y - o.backY, holeDiameter: o.holeDiameter, fromLayer: c.from, toLayer: c.to,
      length: span, span, spacerCount: c.to - c.from, spacerLength: o.gap, role: n < spine.length ? 'back' : 'body'
    });
  });

  finishRodEnds(rods, layers, o);

  // How it came out, slab by slab.
  const loose: Part2D[] = [], single: Part2D[] = [];
  let far = 0;
  slices.forEach((parts, l) => parts.forEach((part, k) => {
    const n = rodsOf.get(part)?.length ?? 0;
    if (!n) loose.push(part); else if (n === 1) single.push(part);
    let left = 0;
    for (const v of need[l]) if (v === k + 1) left++;
    if (n && left > 0.15 * (partCells.get(part) ?? 1)) far++;
  }));
  const summary: ThroughRodSummary = {
    rods: rods.length, back: spine.length, spacers: rods.reduce((n, x) => n + x.spacerCount, 0), gap: o.gap, reach, holeDiameter: o.holeDiameter,
    loose, single, far, capped, limit: MAX_RODS, glued: gluedEnds(rods)
  };
  return { rods, warnings: throughRodWarnings(summary), summary };
}

/**
 * Decide how each end of each rod is finished, and with that how long the rod is cut. An end in the
 * open takes a washer and a nut. An end inside the stack, facing the wood of the next slab, has only
 * the gap to live in: a thin nut if one fits, and if not the rod is cut flush and glued into its last
 * slab. Run again whenever slabs are taken away, since an end that faced wood may then be in the open.
 */
export function finishRodEnds(rods: RodInfo[], layers: SliceLayer[], o: { gap: number; holeDiameter: number }): void {
  const full = rodEndAllowance(o.holeDiameter);
  const fits = nutFitsGap(o.gap, o.holeDiameter);
  const wood = (index: number, x: number, y: number) => !!layers[index] && layers[index].parts.some(p =>
    p.role !== 'backer' && pointInSolid({ x, y }, p.outer, [...p.structuralHoles, ...p.hollowCuts]));
  const proud = (e: RodEnd) => e === 'nut' ? full : e === 'thin' ? Math.min(full, o.gap - 0.03) : 0;
  for (const rod of rods) {
    const finish = (index: number): RodEnd => wood(index, rod.x, rod.y) ? (fits ? 'thin' : 'glued') : 'nut';
    rod.ends = [finish(rod.fromLayer - 1), finish(rod.toLayer + 1)];
    rod.length = (rod.span ?? rod.length) + proud(rod.ends[0]) + proud(rod.ends[1]);
  }
}

/** Rod ends cut flush and glued, across a set of rods. */
export function gluedEnds(rods: RodInfo[]): number {
  return rods.reduce((n, rod) => n + (rod.ends ?? []).filter(e => e === 'glued').length, 0);
}

/** What a placement came to, kept so its notes can be written again once the slabs have their final numbers. */
export interface ThroughRodSummary {
  rods: number;
  /** How many of them run along the back edge. */
  back: number;
  spacers: number;
  gap: number;
  reach: number;
  holeDiameter: number;
  /** Pieces no rod passes through. */
  loose: Part2D[];
  /** Pieces held by one rod only. */
  single: Part2D[];
  /** Slabs with a good part of their area beyond reach of a rod. */
  far: number;
  /** True when the rods stopped at the limit with more still wanted. */
  capped: boolean;
  limit: number;
  /** Rod ends cut flush and glued because the gap is too small for a nut. */
  glued: number;
}

export interface ThroughRodPlacement extends RodPlacement {
  summary: ThroughRodSummary | null;
}

/** The notes for the checks list. `labelOf` gives each piece's number as it will be etched. */
export function throughRodWarnings(s: ThroughRodSummary, labelOf: (part: Part2D) => string = part => part.label): WarningItem[] {
  const warnings: WarningItem[] = [];
  const list = (parts: Part2D[]) => `${parts.slice(0, 12).map(labelOf).join(', ')}${parts.length > 12 ? '…' : ''}`;
  const reach = Number(s.reach.toFixed(1));
  if (!s.rods) {
    warnings.push({ id: 'rod-none', severity: 'error', message: 'No rod fits through these slabs. Use a smaller rod hole, more depth off the wall, or a bigger piece.' });
    return warnings;
  }
  warnings.push({ id: 'rod-summary', severity: 'info', message: `${s.rods} rods hold the slabs apart: ${s.back} along the back edge and ${s.rods - s.back} through the body, with ${s.spacers} spacers of ${s.gap.toFixed(3)} in between the slabs. They are placed so the slabs are held within about ${reach} in of every edge.` });
  const n = s.loose.length;
  if (n) warnings.push({ id: 'rod-loose', severity: 'warning', message: `No rod reaches ${n === 1 ? 'this piece' : `these ${n} pieces`}, so nothing holds ${n === 1 ? 'it' : 'them'}: ${list(s.loose)}. Glue ${n === 1 ? 'it' : 'them'} to the backer plate, or leave ${n === 1 ? 'it' : 'them'} out.` });
  const one = s.single.length;
  if (one) warnings.push({ id: 'rod-single', severity: 'info', message: `${one} small ${one === 1 ? 'slab is' : 'slabs are'} held by one rod (${list(s.single)}). Snug the nuts well so ${one === 1 ? 'it' : 'they'} cannot turn.` });
  if (s.capped) warnings.push({ id: 'rod-cap', severity: 'warning', message: `Holding every edge within ${reach} in of a rod would take more than ${s.limit} rods, so it stops there and some edges are further out. Thicker stock stays straight over a longer reach: raise Furthest from a rod (Slices step, Rods and spacers) to suit it.` });
  else if (s.far) warnings.push({ id: 'rod-far', severity: 'info', message: `${s.far} ${s.far === 1 ? 'slab has' : 'slabs have'} an edge further than ${reach} in from a rod, where no hole fits. Thicker stock keeps those edges straight.` });
  if (s.glued) warnings.push({ id: 'rod-gap-small', severity: 'info', message: `The ${s.gap.toFixed(3)} in gap is too small for a nut inside the stack, so ${s.glued} rod end${s.glued === 1 ? '' : 's'} that stop${s.glued === 1 ? 's' : ''} against the next slab ${s.glued === 1 ? 'is' : 'are'} cut flush and glued into ${s.glued === 1 ? 'its' : 'their'} last slab. A gap of ${(Math.ceil((thinNut(s.holeDiameter) + 0.02) * 16) / 16).toFixed(3)} in or more gives room for a thin nut.` });
  return warnings;
}
