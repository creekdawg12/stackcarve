import { describe, expect, it } from 'vitest';
import { START_SETTINGS, applyStyle, styleOf } from '../presets';
import { waveAt, WAVE_PATTERNS } from '../relief/waves';
import { composeHeightmap, panelBase, subjectBox } from '../relief/heightmap';
import { buildResult, sourceReady } from '../engine/generate';
import { nestParts } from '../engine/nest';
import { panelBorder, slabFillFor, slabLayout } from '../relief/slabs';
import { mergeSettings } from '../export/project';
import { fieldFromHeightmap, type FrontField } from '../plan/field';
import { estimatePlan, actualPlan, resolveField } from '../plan/plan';
import { slabStack } from '../plan/cut';
import { hardwareText } from '../plan/format';
import { intersectPolygons } from '../geometry/clipper';
import { area, bounds, pointInPolygon, transformPolyline } from '../geometry/polygon';
import type { Part2D, PipelineResult, Polyline, ProjectSettings, ReliefBase } from '../types';

const WAVE: ProjectSettings = applyStyle(START_SETTINGS, 'wavewall');
const wall = (patch: Partial<ProjectSettings['wallArt']> = {}, relief: Partial<ProjectSettings['relief']> = {}, top: Partial<ProjectSettings> = {}): ProjectSettings =>
  ({ ...WAVE, ...top, wallArt: { ...WAVE.wallArt, ...patch }, relief: { ...WAVE.relief, ...relief } });
const build = (settings: ProjectSettings, base: ReliefBase | null = null, mask: Uint8Array | null = null) => buildResult({ settings, mesh: null, reliefBase: base, mask });
const fins = (r: PipelineResult) => r.layers.flatMap(l => l.parts).filter(p => p.role !== 'backer');
const backers = (r: PipelineResult) => r.layers.flatMap(l => l.parts).filter(p => p.role === 'backer');

/* ---------- the wave surface ---------- */

describe('wave patterns', () => {
  it('stay between trough and crest, and use most of the range', () => {
    for (const { id } of WAVE_PATTERNS) {
      let lo = 1, hi = 0;
      for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) {
        const h = waveAt({ pattern: id, count: 2, angle: 75, seed: 3 }, (x + 0.5) / 60, (y + 0.5) / 60, 1);
        expect(h).toBeGreaterThanOrEqual(0);
        expect(h).toBeLessThanOrEqual(1);
        lo = Math.min(lo, h); hi = Math.max(hi, h);
      }
      expect(hi - lo).toBeGreaterThan(0.6);
    }
  });

  it('give the same surface for the same seed and a new one for the next', () => {
    const o = { pattern: 'swell' as const, count: 2, angle: 75, seed: 5 };
    expect(waveAt(o, 0.31, 0.62, 1)).toBe(waveAt(o, 0.31, 0.62, 1));
    let differ = 0;
    for (let i = 0; i < 50; i++) if (Math.abs(waveAt(o, i / 50, 0.4, 1) - waveAt({ ...o, seed: 6 }, i / 50, 0.4, 1)) > 0.05) differ++;
    expect(differ).toBeGreaterThan(25);
  });

  it('are smooth: neighbouring spots are close in height', () => {
    for (const { id } of WAVE_PATTERNS) {
      const o = { pattern: id, count: 2, angle: 75, seed: 2 };
      let worst = 0;
      for (let i = 0; i < 400; i++) worst = Math.max(worst, Math.abs(waveAt(o, i / 400, 0.5, 1) - waveAt(o, (i + 1) / 400, 0.5, 1)));
      expect(worst).toBeLessThan(0.06);
    }
  });

  it('keep a wave the same size whatever the panel shape', () => {
    // The same spot measured in panel widths gives the same height on a square and on a tall panel.
    const o = { pattern: 'ripple' as const, count: 3, angle: 30, seed: 1 };
    expect(waveAt(o, 0.4, 0.25, 1)).toBeCloseTo(waveAt(o, 0.4, 0.125, 0.5), 9);
  });
});

/* ---------- the panel ---------- */

describe('a whole panel of fins', () => {
  it('needs no picture: an empty base takes the panel\'s shape', () => {
    expect(sourceReady({ settings: WAVE, mesh: null, reliefBase: null })).toBe(true);
    expect(sourceReady({ settings: START_SETTINGS, mesh: null, reliefBase: null })).toBe(false);
    const tall = panelBase({ ...WAVE.relief, finishedWidth: 24, panelHeight: 48 });
    // The grid is measured between its first and last points.
    expect((tall.height - 1) / (tall.width - 1)).toBeCloseTo(2, 9);
    expect(tall.blank).toBe(true);
    expect(panelBase({ ...WAVE.relief, finishedWidth: 24, panelHeight: 48 })).toBe(tall);
  });

  it('is fin everywhere, the waves running between the shallowest and the deepest', () => {
    const map = composeHeightmap(panelBase(WAVE.relief), { settings: WAVE.relief, mask: null, preview: false });
    const thr = WAVE.relief.backgroundThreshold;
    let lo = 1, hi = 0;
    for (const v of map.values) { expect(v).toBeGreaterThanOrEqual(thr); lo = Math.min(lo, v); hi = Math.max(hi, v); }
    expect(map.mask).toBeUndefined();
    // The waves are stretched to the whole range: the crest is the deepest fin asked for, the trough the shallowest.
    expect(hi).toBeCloseTo(1, 6);
    expect(lo).toBeCloseTo(thr, 4);
    const flat = composeHeightmap(panelBase(WAVE.relief), { settings: { ...WAVE.relief, field: 'flat' }, mask: null, preview: false });
    expect(new Set(Array.from(flat.values).map(v => v.toFixed(5))).size).toBe(1);
  });

  it('lets a subject rise out of the field, where it is placed and as big as asked', () => {
    const size = 80;
    const values = new Float32Array(size * size), mask = new Uint8Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const r = Math.hypot(x - 40, y - 40) / 30;
      if (r < 1) { mask[y * size + x] = 255; values[y * size + x] = Math.sqrt(1 - r * r); }
    }
    const base: ReliefBase = { source: 'depth', width: size, height: size, values };
    const relief = { ...WAVE.relief, source: 'depth' as const, blurPx: 0, waveHeight: 0.3, subjectStep: 0.1, subjectSize: 0.8, subjectX: 0.5, subjectY: 0.5 };
    const map = composeHeightmap(base, { settings: relief, mask, preview: false });
    // The panel keeps the size typed: the picture is placed on it, not wrapped in a margin.
    const grid = panelBase(relief);
    expect(map.panel).toBe(true);
    expect([map.width, map.height]).toEqual([grid.width, grid.height]);
    const peak = (m: typeof map) => {
      let best = -1, at = 0;
      for (let i = 0; i < m.values.length; i++) if (m.values[i] > best) { best = m.values[i]; at = i; }
      return { value: best, x: at % m.width, y: Math.floor(at / m.width) };
    };
    // The middle of the subject is the closest point, and it sits in the middle of the panel.
    const top = peak(map);
    expect(top.value).toBeGreaterThan(0.97);
    expect(Math.abs(top.x - (map.width - 1) / 2)).toBeLessThan(3);
    expect(Math.abs(top.y - (map.height - 1) / 2)).toBeLessThan(3);
    // The field never rises past the wave height away from the subject.
    let field = 0;
    for (let x = 0; x < map.width; x++) field = Math.max(field, map.values[2 * map.width + x]);
    expect(field).toBeLessThan(0.36);
    // Moved and shrunk, the subject goes where it is put and covers less of the panel.
    const covered = (m: typeof map, over: number) => { let n = 0; for (const v of m.values) if (v > over) n++; return n; };
    const flatPlain = { ...relief, field: 'flat' as const };
    const moved = composeHeightmap(base, { settings: { ...flatPlain, subjectX: 0.25, subjectY: 0.3, subjectSize: 0.4 }, mask, preview: false });
    const where = peak(moved);
    expect(Math.abs(where.x - 0.25 * (moved.width - 1))).toBeLessThan(3);
    expect(Math.abs(where.y - 0.3 * (moved.height - 1))).toBeLessThan(3);
    const big = composeHeightmap(base, { settings: { ...flatPlain, subjectSize: 0.8 }, mask, preview: false });
    const ground = moved.values[0];
    expect(covered(moved, ground + 0.05) / covered(big, ground + 0.05)).toBeCloseTo(0.25, 1);
    // The subject's width on the panel, in inches, is what the box says.
    const box = subjectBox({ ...flatPlain, subjectSize: 0.8 }, size, size);
    expect(box.widthIn).toBeCloseTo(0.8 * Math.min(relief.finishedWidth, relief.panelHeight), 6);
    // Half off the edge is allowed: the panel crops it.
    const off = composeHeightmap(base, { settings: { ...flatPlain, subjectX: 1 }, mask, preview: false });
    expect(peak(off).x).toBeGreaterThan(off.width - 4);
    // Even the subject's rim stands off the flat field by the step.
    const rimRow = Math.round((big.height - 1) / 2);
    let rim = Infinity;
    for (let x = 0; x < big.width; x++) { const v = big.values[rimRow * big.width + x]; if (v > ground + 0.05) rim = Math.min(rim, v); }
    expect(rim - ground).toBeGreaterThan(0.08);
    // With the field off the same picture is cut out as before.
    const cut = composeHeightmap(base, { settings: { ...relief, field: 'none' }, mask, preview: false });
    expect(cut.width).toBe(size);
    expect(cut.panel).toBeUndefined();
    expect(cut.values[0]).toBe(0);
  });
});

/* ---------- the size typed is the size cut ---------- */

describe('the size of a panel', () => {
  it('lays slabs out three ways: nearest count, inside the span, or spread to fill it', () => {
    // 36 in of 1/2 in slabs on 1/2 in gaps: 37 would overhang by half an inch.
    expect(slabLayout(36, 0.5, 0.5, 'round')).toEqual({ count: 37, pitch: 1, start: 0 });
    // Inside the span they are centred, a quarter inch to spare each side.
    expect(slabLayout(36, 0.5, 0.5, 'inside')).toEqual({ count: 36, pitch: 1, start: 0.25 });
    const exact = slabLayout(36, 0.5, 0.5, 'exact');
    expect(exact.count).toBe(36);
    expect(exact.start).toBeCloseTo(0, 9);
    expect((exact.count - 1) * exact.pitch + 0.5).toBeCloseTo(36, 9);
    // With a border kept clear each side, the first and last slab land on the borders.
    const bordered = slabLayout(36, 0.5, 0.5, 'exact', 0.5);
    expect(bordered.count).toBe(35);
    expect(bordered.start).toBeCloseTo(0.5, 9);
    expect(bordered.start + (bordered.count - 1) * bordered.pitch + 0.5).toBeCloseTo(35.5, 9);
    // Gaps only ever open, and never by as much as would fit one more slab.
    for (const [span, t, gap, border] of [[36, 0.5, 0.5, 0], [47.25, 0.75, 0.6, 0.6], [20, 0.25, 0.25, 0.375], [61.3, 0.5, 1, 1], [12, 0.5, 0, 0.375]]) {
      const l = slabLayout(span, t, gap, 'exact', border);
      expect(l.pitch).toBeGreaterThanOrEqual(t + gap - 1e-9);
      expect(l.start).toBeCloseTo(border, 6);
      expect(l.start + (l.count - 1) * l.pitch + t).toBeCloseTo(span - border, 6);
      expect(l.count * (t + gap) + t).toBeGreaterThan(span - 2 * border + 1e-9);
    }
    expect(slabLayout(0.3, 0.5, 0.5, 'exact')).toEqual({ count: 1, pitch: 1, start: 0 });
  });

  it('comes out the width and height typed, in a slotted backer', async () => {
    for (const [w, h] of [[36, 36], [48, 30], [30, 44.5], [61.25, 23.75]]) {
      const settings = wall({}, { finishedWidth: w, panelHeight: h });
      const r = await build(settings);
      const t = settings.materialThickness;
      // The backer is the width typed, in one board or several side by side.
      expect(r.stackExtent).toBeCloseTo(w, 6);
      expect(backers(r).reduce((sum, b) => sum + bounds(b.outer).width, 0)).toBeCloseTo(w, 6);
      // The outer fins sit one border inside its edges and the rest are spread evenly between them.
      const border = r.slots!.border;
      expect(border).toBeCloseTo(Math.max(0.375, settings.wallArt.slabGap), 9);
      expect((fins(r).length - 1) * r.pitch + t).toBeCloseTo(w - 2 * border, 6);
      // The gap asked for, opened by less than a sixteenth.
      expect(r.pitch - t).toBeGreaterThanOrEqual(settings.wallArt.slabGap - 1e-9);
      expect(r.pitch - t).toBeLessThan(settings.wallArt.slabGap + 0.0625);
      for (const fin of fins(r)) expect(bounds(fin.outer).width).toBeCloseTo(h, 2);
      const plan = actualPlan(r, settings);
      expect(plan.size.width).toBeCloseTo(w, 6);
      expect(plan.size.height).toBeCloseTo(h, 2);
    }
  });

  it('does the same with fins running side to side', async () => {
    const settings = wall({ slabDirection: 'horizontal' }, { finishedWidth: 40, panelHeight: 27.5 });
    const r = await build(settings);
    expect(r.stackExtent).toBeCloseTo(27.5, 2);
    expect(bounds(backers(r)[0].outer).height).toBeCloseTo(27.5, 2);
    for (const fin of fins(r)) expect(bounds(fin.outer).width).toBeCloseTo(40, 6);
    const plan = actualPlan(r, settings);
    expect(plan.size.width).toBeCloseTo(40, 6);
    expect(plan.size.height).toBeCloseTo(27.5, 2);
  });

  it('stays inside the width on rods, where spacers keep their round length', async () => {
    const settings = wall({ mount: 'rods' });
    const r = await build(settings);
    expect(r.pitch).toBeCloseTo(settings.materialThickness + settings.wallArt.slabGap, 9);
    expect(r.stackExtent).toBeLessThanOrEqual(settings.relief.finishedWidth + 1e-9);
    expect(r.stackExtent).toBeGreaterThan(settings.relief.finishedWidth - r.pitch);
  });

  it('cuts fin ends square: the back edge runs the whole length, with nothing overhanging it', async () => {
    for (const direction of ['vertical', 'horizontal'] as const) {
      const r = await build(wall({ mount: 'rods', slabDirection: direction }));
      for (const fin of fins(r)) {
        const b = bounds(fin.outer);
        const back = fin.outer.filter(p => Math.abs(p.y) < 1e-6).map(p => p.x);
        expect(Math.min(...back)).toBeCloseTo(b.minX, 6);
        expect(Math.max(...back)).toBeCloseTo(b.maxX, 6);
      }
    }
  });

  it('reaches the deepest and the shallowest fin asked for, and counts the backer in the depth', async () => {
    const r = await build(WAVE);
    const t = WAVE.materialThickness;
    let deepest = 0, shallowest = Infinity;
    for (const fin of fins(r)) for (const p of fin.outer) {
      if (p.y > deepest) deepest = p.y;
      // Front edge points only: skip the back edge and the tabs behind it.
      if (p.y > 0.2 && p.y < shallowest) shallowest = p.y;
    }
    expect(deepest).toBeGreaterThan(WAVE.relief.depth - 0.06);
    expect(deepest).toBeLessThanOrEqual(WAVE.relief.depth + 1e-6);
    expect(shallowest).toBeGreaterThanOrEqual(WAVE.relief.baseDepth - 1e-6);
    expect(shallowest).toBeLessThan(WAVE.relief.baseDepth + 0.25);
    // Off the wall is the fin plus the board it sits on.
    expect(r.achievedDepth).toBeCloseTo(WAVE.relief.depth + t, 6);
    expect(actualPlan(r, WAVE).size.depth).toBeCloseTo(WAVE.relief.depth + t, 6);
    // A flat panel with no picture is only as deep as its shallowest fin.
    const flat = await build(wall({}, { field: 'flat' }));
    expect(flat.achievedDepth).toBeCloseTo(WAVE.relief.baseDepth + t, 3);
    // Half-height waves stop halfway between the two.
    const low = await build(wall({}, { waveHeight: 0.5 }));
    expect(low.achievedDepth).toBeCloseTo(WAVE.relief.baseDepth + 0.5 * (WAVE.relief.depth - WAVE.relief.baseDepth) + t, 3);
  });

  it('plans the same count, size and depth it then cuts', async () => {
    const cases: [Partial<ProjectSettings['wallArt']>, Partial<ProjectSettings['relief']>][] = [
      [{}, {}], [{}, { finishedWidth: 48, panelHeight: 30 }], [{}, { finishedWidth: 30, panelHeight: 44.5, depth: 3 }],
      [{}, { field: 'flat' }], [{}, { waveHeight: 0.5 }], [{}, { finishedWidth: 84, panelHeight: 30 }],
      [{ slabGap: 0.125 }, {}], [{ slabDirection: 'horizontal' }, { finishedWidth: 40, panelHeight: 27.5 }], [{ slabGap: 0.875, tabRowSpacing: 8 }, { finishedWidth: 59.5, panelHeight: 41 }]
    ];
    for (const [art, relief] of cases) {
      const settings = wall(art, relief);
      const map = composeHeightmap(panelBase(settings.relief), { settings: settings.relief, mask: null, preview: false });
      const plan = estimatePlan(settings, { ...fieldFromHeightmap(map, settings.relief.backgroundThreshold), blank: true });
      const r = await build(settings);
      const actual = actualPlan(r, settings);
      expect(plan.pieces).toBe(actual.pieces);
      expect(plan.pitch).toBeCloseTo(actual.pitch, 3);
      expect(plan.size.width).toBeCloseTo(actual.size.width, 1);
      expect(plan.size.height).toBeCloseTo(actual.size.height, 0);
      expect(plan.size.depth).toBeCloseTo(actual.size.depth, 1);
      expect(plan.hardware).toMatchObject({ kind: 'slots', boards: r.slots!.boards, rows: r.slots!.rows, tabs: r.slots!.tabs });
    }
  });
});

describe('the slab stack the previews and carve checks share', () => {
  it('holds every line of the frame under a slab, even when the pitch is a whole number of cells', () => {
    for (const style of ['lineart', 'stack', 'wavewall'] as const) for (const cols of [120, 200, 240, 256]) for (const width of [12, 20, 30, 36]) for (const t of [0.25, 0.5]) {
      const from = applyStyle(START_SETTINGS, style);
      const settings: ProjectSettings = { ...from, materialThickness: t, relief: { ...from.relief, finishedWidth: width, sizeTo: 'frame' } };
      const field: FrontField = {
        kind: 'photo', cols, rows: cols, behind: new Float32Array(cols * cols), behindBack: null, inside: new Uint8Array(cols * cols).fill(1),
        box: { x0: 0, y0: 0, x1: cols - 1, y1: cols - 1 }, span: { width: cols, height: cols }, maxBehind: 0, volume: 0
      };
      const stack = slabStack(settings, resolveField(settings, field));
      const held = new Uint8Array(stack.lines);
      for (const slab of stack.slabs) for (let a = slab.hold0; a <= slab.hold1; a++) held[a] = 1;
      const first = stack.slabs[0].hold0, last = stack.slabs[stack.slabs.length - 1].hold1;
      let unheld = 0;
      for (let a = first; a <= last; a++) if (!held[a]) unheld++;
      expect(unheld, `${style} ${cols} cells, ${width} in, ${t} in stock`).toBe(0);
    }
  });
});

/* ---------- tabs and the slotted backer ---------- */

/** Every tab found on a fin's back edge, as [from, to] along the fin. */
function tabsOf(part: Part2D, depth: number): [number, number][] {
  const xs = part.outer.filter(p => Math.abs(p.y + depth) < 1e-3).map(p => p.x).sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < xs.length; i += 2) out.push([xs[i], xs[i + 1]]);
  return out;
}

describe('fins in a slotted backer', () => {
  it('gives every fin tabs and the backer one slot for each', async () => {
    const r = await build(WAVE);
    const t = WAVE.materialThickness;
    expect(r.slots).toBeDefined();
    expect(r.rods).toHaveLength(0);
    expect(backers(r)).toHaveLength(1);
    const all = fins(r);
    expect(all.length).toBeGreaterThan(20);
    let tabs = 0;
    for (const fin of all) {
      const mine = tabsOf(fin, r.slots!.tabDepth);
      expect(mine.length).toBe(r.slots!.rows);
      for (const [a, b] of mine) expect(b - a).toBeCloseTo(WAVE.wallArt.tabLength, 3);
      tabs += mine.length;
    }
    expect(tabs).toBe(r.slots!.tabs);
    expect(backers(r)[0].structuralHoles).toHaveLength(tabs);
    // A tab stops a hair short of the back of the board, so the fin seats on the board's face.
    expect(r.slots!.tabDepth).toBeLessThan(t);
    expect(r.slots!.tabDepth).toBeGreaterThan(t - 0.04);
  });

  it('cuts each slot where its tab lands, long enough for the bit\'s round corners', async () => {
    const settings = wall({ bitDiameter: 0.25, slotClearance: 0.01 });
    const r = await build(settings);
    const t = settings.materialThickness, bit = 0.25;
    const board = backers(r)[0];
    const slots = board.structuralHoles.map(bounds);
    fins(r).forEach((fin, i) => {
      // Vertical fins: the backer is drawn with x running back along the stack.
      const mid = -(i * r.pitch + t / 2);
      for (const [a, b] of tabsOf(fin, r.slots!.tabDepth)) {
        const slot = slots.find(s => Math.abs((s.minX + s.maxX) / 2 - mid) < 1e-3 && s.minY < a && s.maxY > b);
        expect(slot, `slot for fin ${i + 1} tab at ${a.toFixed(2)}`).toBeDefined();
        // Wide enough for the fin; the tab plus a fillet at each end sits clear of the slot's round ends.
        expect(slot!.width).toBeCloseTo(t + 0.01, 3);
        expect(a - slot!.minY).toBeGreaterThanOrEqual(bit - 1e-6);
        expect(slot!.maxY - b).toBeGreaterThanOrEqual(bit - 1e-6);
      }
    });
    // The fin hides its slots: each is no longer than the tab plus two bit widths and a hair.
    for (const s of slots) expect(s.height).toBeLessThanOrEqual(settings.wallArt.tabLength + 2 * bit + 0.03);
  });

  it('steps every other fin\'s slots along the board when the fins sit close', async () => {
    // A wide gap leaves plenty of board between slots that share a line.
    expect((await build(WAVE)).slots!.staggered).toBe(false);
    for (const slabGap of [0.125, 0]) {
      const settings = wall({ slabGap });
      const r = await build(settings);
      const t = settings.materialThickness;
      expect(r.slots!.staggered).toBe(true);
      expect(r.warnings.some(w => w.id === 'slots-stagger')).toBe(true);
      const board = backers(r)[0];
      const slots = board.structuralHoles.map(bounds);
      // Still one slot under every tab.
      fins(r).forEach((fin, i) => {
        const mid = -(i * r.pitch + t / 2);
        const mine = tabsOf(fin, r.slots!.tabDepth);
        expect(mine.length).toBe(r.slots!.rows);
        for (const [a, b] of mine) expect(slots.some(k => Math.abs((k.minX + k.maxX) / 2 - mid) < 1e-3 && k.minY < a && k.maxY > b)).toBe(true);
      });
      // And at least a quarter inch of board between any two slots, whichever way you measure.
      for (let i = 0; i < slots.length; i++) for (let j = i + 1; j < slots.length; j++) {
        const dx = Math.max(0, Math.max(slots[i].minX, slots[j].minX) - Math.min(slots[i].maxX, slots[j].maxX));
        const dy = Math.max(0, Math.max(slots[i].minY, slots[j].minY) - Math.min(slots[i].maxY, slots[j].maxY));
        expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(0.25);
      }
      // The stepped rows stay on the board, clear of its ends.
      const edge = bounds(board.outer);
      for (const k of slots) { expect(k.minY - edge.minY).toBeGreaterThan(0.8); expect(edge.maxY - k.maxY).toBeGreaterThan(0.8); }
      // The label still finds clear board.
      expect(board.etch?.polylines.length ?? 0).toBeGreaterThan(0);
    }
  });

  it('keeps the outer slots closed and the board inside the fins\' ends', async () => {
    const r = await build(WAVE);
    const board = bounds(backers(r)[0].outer);
    for (const hole of backers(r)[0].structuralHoles) {
      const b = bounds(hole);
      // Beside the outer slots: the border less half the clearance. Beyond the end rows: most of an inch.
      expect(b.minX - board.minX).toBeGreaterThan(0.37);
      expect(board.maxX - b.maxX).toBeGreaterThan(0.37);
      expect(b.minY - board.minY).toBeGreaterThan(0.8);
      expect(board.maxY - b.maxY).toBeGreaterThan(0.8);
    }
    const long = Math.max(...fins(r).map(f => bounds(f.outer).width));
    expect(board.height).toBeLessThan(long);
  });

  it('adds rows as the fins get longer', async () => {
    const short = await build(wall({}, { panelHeight: 14 }));
    const tall = await build(wall({}, { panelHeight: 44 }));
    expect(short.slots!.rows).toBe(2);
    expect(tall.slots!.rows).toBeGreaterThan(short.slots!.rows);
    const close = await build(wall({ tabRowSpacing: 6 }, { panelHeight: 44 }));
    expect(close.slots!.rows).toBeGreaterThan(tall.slots!.rows);
  });

  it('splits a wide backer into boards that fit the sheet and meet behind a fin', async () => {
    const settings = wall({}, { finishedWidth: 84, panelHeight: 30 });
    const r = await build(settings);
    const boards = backers(r);
    expect(boards.length).toBe(2);
    const usable = settings.sheetWidth - 2 * settings.sheetEdgeMargin;
    for (const b of boards) {
      const bb = bounds(b.outer);
      expect(Math.max(bb.width, bb.height)).toBeLessThanOrEqual(usable + 1e-6);
      expect(b.label).toMatch(/^BK\d \d+-\d+$/);
    }
    // The fin on the seam is named by both boards, and its slots are open notches on each edge.
    const [, to] = boards[0].label.match(/(\d+)$/)!, [, from] = boards[1].label.match(/ (\d+)-/)!;
    expect(to).toBe(from);
    expect(boards[0].outer.length).toBeGreaterThan(4);
    expect(boards[1].outer.length).toBeGreaterThan(4);
    const slots = boards.reduce((n, b) => n + b.structuralHoles.length, 0);
    expect(r.slots!.tabs - slots).toBe(r.slots!.rows);
    expect(r.warnings.some(w => w.id === 'slots-board' || w.id === 'slots-long')).toBe(false);
  });

  it('says so when the fins are longer than the sheet or the stock is thinner than the bit', async () => {
    await expect(build(wall({}, { panelHeight: 60 }))).rejects.toThrow(/fins come out (59|60)\.\d in long, but the sheet only fits 46\.5 in/);
    const thin = await build(wall({ bitDiameter: 0.25 }, {}, { materialThickness: 0.125 }));
    expect(thin.warnings.some(w => w.id === 'slots-bit')).toBe(true);
    const fine = await build(WAVE);
    expect(fine.warnings.filter(w => w.severity !== 'info')).toEqual([]);
  });

  it('works with fins running side to side', async () => {
    const r = await build(wall({ slabDirection: 'horizontal' }));
    expect(backers(r)).toHaveLength(1);
    expect(backers(r)[0].structuralHoles).toHaveLength(r.slots!.tabs);
    const board = bounds(backers(r)[0].outer);
    for (const hole of backers(r)[0].structuralHoles) { const b = bounds(hole); expect(b.width).toBeGreaterThan(b.height); expect(b.minY).toBeGreaterThan(board.minY); }
  });

  it('nests every part on a sheet without overlap', async () => {
    const r = await build(WAVE);
    const byId = new Map(r.layers.flatMap(l => l.parts).map(p => [p.id, p]));
    let placed = 0;
    for (const sheet of r.sheets) {
      const shapes: Polyline[] = sheet.placements.filter(pl => !pl.nestedInPartId).map(pl => transformPolyline(byId.get(pl.partId)!.outer, pl.x, pl.y, pl.rotation));
      placed += sheet.placements.length;
      for (const s of shapes) { const b = bounds(s); expect(b.minX).toBeGreaterThanOrEqual(-1e-6); expect(b.minY).toBeGreaterThanOrEqual(-1e-6); expect(b.maxX).toBeLessThanOrEqual(sheet.width + 1e-6); expect(b.maxY).toBeLessThanOrEqual(sheet.height + 1e-6); }
      for (let i = 0; i < shapes.length; i++) for (let j = i + 1; j < shapes.length; j++) {
        const overlap = intersectPolygons([shapes[i]], [shapes[j]]).reduce((n, p) => n + area(p), 0);
        expect(overlap).toBeLessThan(1e-3);
      }
    }
    expect(placed).toBe(byId.size);
  });

  it('nests slabs on rods without overlap too', async () => {
    // The same wavy outlines with long straight runs between points: what used to slip past the nester.
    const r = await build(wall({ mount: 'rods' }));
    const byId = new Map(r.layers.flatMap(l => l.parts).map(p => [p.id, p]));
    for (const sheet of r.sheets) {
      const shapes: Polyline[] = sheet.placements.filter(pl => !pl.nestedInPartId).map(pl => transformPolyline(byId.get(pl.partId)!.outer, pl.x, pl.y, pl.rotation));
      for (let i = 0; i < shapes.length; i++) for (let j = i + 1; j < shapes.length; j++) {
        expect(intersectPolygons([shapes[i]], [shapes[j]]).reduce((n, p) => n + area(p), 0)).toBeLessThan(1e-3);
      }
    }
  });

  it('tries the fins turned and all one way, and keeps the layout on fewer sheets', async () => {
    for (const relief of [{}, { finishedWidth: 72, depth: 5 }, { finishedWidth: 48, panelHeight: 30 }]) {
      const settings = wall({}, relief);
      const r = await build(settings);
      const parts = r.layers.flatMap(l => l.parts);
      const opts = { width: settings.sheetWidth, height: settings.sheetHeight, margin: settings.sheetEdgeMargin, gap: settings.partGap, nestInCutouts: settings.nestInCutouts };
      const turned = nestParts(parts, { ...opts, rotate90: true }).length;
      const oneWay = nestParts(parts, { ...opts, rotate90: false }).length;
      expect(r.sheets.length).toBe(Math.min(turned, oneWay));
    }
  });

  it('labels the backer on clear board, never across a slot', async () => {
    for (const settings of [WAVE, wall({}, { panelHeight: 44 })]) {
      const r = await build(settings);
      const board = backers(r)[0];
      expect(board.etch?.omitted).toBeFalsy();
      expect(board.etch?.polylines.length ?? 0).toBeGreaterThan(0);
      for (const stroke of board.etch!.polylines) for (const p of stroke) for (const hole of board.structuralHoles) expect(pointInPolygon(p, hole)).toBe(false);
    }
  });
});

/* ---------- the style and the plan ---------- */

describe('the Wave wall style', () => {
  it('turns on the panel, the waves and the slotted backer, with stock stiff enough for fins', () => {
    expect(styleOf(WAVE)).toBe('wavewall');
    expect(WAVE.inputMode).toBe('relief');
    expect(WAVE.wallArt.mount).toBe('slots');
    expect(WAVE.relief.field).toBe('waves');
    expect(WAVE.hollowEnabled).toBe(false);
    expect(WAVE.materialThickness).toBeGreaterThanOrEqual(0.375);
    expect(WAVE.wallArt.slabGap).toBe(WAVE.materialThickness);
    // Picking it again changes nothing the user set.
    const tuned = wall({ slabGap: 0.75 }, { finishedWidth: 60, depth: 6 });
    const again = applyStyle(tuned, 'wavewall');
    expect(again.wallArt.slabGap).toBe(0.75);
    expect(again.relief.finishedWidth).toBe(60);
    expect(again.relief.depth).toBe(6);
  });

  it('hands back to rods and a cut-out subject when another style is picked', () => {
    for (const id of ['lineart', 'plaque', 'stack'] as const) {
      const s = applyStyle(WAVE, id);
      expect(s.wallArt.mount).toBe('rods');
      expect(s.relief.field).toBe('none');
      expect(styleOf(s)).toBe(id);
    }
  });

  it('leaves projects saved before it as they were: a cut-out subject on rods', () => {
    const old = { inputMode: 'relief', buildMode: 'slabs', relief: { finishedWidth: 20, depth: 3, source: 'depth', sizeTo: 'subject' }, wallArt: { slabGap: 0.25, slabDirection: 'vertical' } } as unknown as Partial<ProjectSettings>;
    const s = mergeSettings(old);
    expect(s.relief.field).toBe('none');
    expect(s.wallArt.mount).toBe('rods');
    expect(slabFillFor(s)).toBe('round');
    expect(panelBorder(s)).toBe(0);
    expect(styleOf(s)).not.toBe('wavewall');
  });

  it('plans the backer instead of rods, before and after generating', async () => {
    const map = composeHeightmap(panelBase(WAVE.relief), { settings: WAVE.relief, mask: null, preview: false });
    const plan = estimatePlan(WAVE, { ...fieldFromHeightmap(map, WAVE.relief.backgroundThreshold), blank: true });
    expect(plan.pieceWord).toBe('fin');
    expect(plan.blank).toBe(true);
    expect(plan.hardware.kind).toBe('slots');
    expect(plan.extraParts).toBe(1);
    expect(hardwareText(plan)).toMatchObject({ label: 'Backer', value: '1 slotted board' });
    const r = await build(WAVE);
    const actual = actualPlan(r, WAVE);
    expect(actual.hardware).toMatchObject({ kind: 'slots', boards: 1, rows: r.slots!.rows });
    // The estimate is the same panel that gets cut.
    expect(plan.pieces).toBe(actual.pieces);
    if (plan.hardware.kind === 'slots') expect(plan.hardware.rows).toBe(r.slots!.rows);
    expect(plan.size.width).toBeCloseTo(actual.size.width, 1);
    expect(plan.size.height).toBeCloseTo(actual.size.height, 0);
  });
});
