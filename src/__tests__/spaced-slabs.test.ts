import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DEFAULT_SETTINGS } from '../defaults';
import { runPipeline } from '../engine/pipeline';
import { placeThroughRods, rodEndAllowance, rodSetback } from '../engine/rods';
import { fillEnclosedVoids, rect } from '../engine/wallart';
import { buildChecklist } from '../export/checklist';
import { hangingRod, hasThroughRods, rodMapSvg, rodStock, rodTotals } from '../export/rodmap';
import { distanceToEdges, pointInPolygon } from '../geometry/polygon';
import type { SectionRegion } from '../mesh/slice';
import { fieldFromMesh, sampleField } from '../plan/field';
import { hardwareText } from '../plan/format';
import { actualPlan, estimatePlan, estimateThroughRods, planNotes } from '../plan/plan';
import { SPACED_ROD_HOLE, START_SETTINGS, applyStyle, spacedDepth, spacedGap, styleOf } from '../presets';
import type { MeshModel, Part2D, PipelineResult, Polyline, ProjectSettings, SliceLayer } from '../types';

function model(geometry: THREE.BufferGeometry, name = 'model.stl'): MeshModel {
  const pos = geometry.getAttribute('position');
  const object = new THREE.Group(); object.add(new THREE.Mesh(geometry));
  return { object, geometry, sourceName: name, diagnostics: { vertexCount: pos.count, triangleCount: (geometry.index?.count ?? pos.count) / 3, boundaryEdges: 0, nonManifoldEdges: 0, degenerateTriangles: 0, repaired: true, messages: [] } };
}

/** A watertight "head": an ellipsoid with a nose toward +Z and a brow above it. */
function headGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(1, 64, 48);
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = v.clone().normalize();
    const nose = Math.exp(-(n.x ** 2 + (n.y + 0.15) ** 2) * 30) * Math.max(0, n.z) * 0.35;
    const brow = Math.exp(-((n.y - 0.35) ** 2) * 40) * Math.max(0, n.z) * 0.08;
    const r = 1 + nose + brow;
    pos.setXYZ(i, n.x * 0.8 * r, n.y * 1.1 * r, n.z * 0.9 * r);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Slabs standing apart, cut from a 3D model 16 in tall with the front 6 in kept. */
function spaced(patch: Partial<ProjectSettings['wallArt']> = {}, top: Partial<ProjectSettings> = {}): ProjectSettings {
  const base = applyStyle({ ...DEFAULT_SETTINGS, inputMode: 'mesh' }, 'lineart');
  return { ...base, inputMode: 'mesh', targetHeight: 16, ...top, wallArt: { ...base.wallArt, reliefDepth: 6, ...patch } };
}

const slabsOf = (r: PipelineResult) => r.layers.flatMap(l => l.parts).filter(p => p.role !== 'backer');
const rodHoles = (p: Part2D) => p.dowels.filter(d => d.columnId.startsWith('R'));

describe('rods through slabs that stand apart', () => {
  const head = model(headGeometry());

  it('holds every slab on rods through its body, clear of the edges, with a spacer in every gap', async () => {
    const settings = spaced();
    const result = await runPipeline({ settings, mesh: head });
    const t = settings.materialThickness, gap = settings.wallArt.slabGap;
    expect(gap).toBe(0.375);
    expect(result.pitch).toBeCloseTo(t + gap, 9);
    expect(hasThroughRods(result)).toBe(true);
    const slabs = slabsOf(result);
    expect(slabs.length).toBeGreaterThan(12);
    // A handful of rods, not a forest: two along the back and some through the body.
    expect(result.rods.length).toBeGreaterThanOrEqual(3);
    expect(result.rods.length).toBeLessThanOrEqual(14);
    const back = result.rods.filter(r => r.role === 'back');
    expect(back).toHaveLength(2);
    expect(result.rods.filter(r => r.role === 'body').length).toBeGreaterThanOrEqual(1);
    for (const r of back) expect(r.offBack).toBeLessThanOrEqual(settings.wallArt.backZoneDepth + 1e-6);
    // The two back rods are numbered first, upper one first, and the upper one is the one to hang by.
    expect(back.map(r => r.columnId)).toEqual(['R1', 'R2']);
    expect(back[0].x).toBeGreaterThan(back[1].x);
    expect(hangingRod(result)?.columnId).toBe('R1');

    const clear = settings.wallArt.rodHoleDiameter / 2 + settings.dowelEdgeClearance;
    for (const rod of result.rods) {
      // The same spot on every slab it passes through, and no slab skipped on the way.
      for (let l = rod.fromLayer; l <= rod.toLayer; l++) {
        const on = result.layers[l].parts.flatMap(p => rodHoles(p).filter(d => d.columnId === rod.columnId));
        expect(on, `${rod.columnId} on slab ${l + 1}`).toHaveLength(1);
        expect(on[0].x).toBeCloseTo(rod.x, 6);
        expect(on[0].y).toBeCloseTo(rod.y, 6);
      }
      expect(slabs.flatMap(p => rodHoles(p)).filter(d => d.columnId === rod.columnId)).toHaveLength(rod.toLayer - rod.fromLayer + 1);
      expect(rod.toLayer).toBeGreaterThan(rod.fromLayer);
      // Cut long enough for the slabs it spans and a nut at each end, with one spacer per gap.
      expect(rod.span).toBeCloseTo((rod.toLayer - rod.fromLayer) * result.pitch + t, 6);
      expect(rod.length - rod.span!).toBeGreaterThan(0.3);
      expect(rod.length - rod.span!).toBeLessThanOrEqual(2 * rodEndAllowance(settings.wallArt.rodHoleDiameter) + 1e-9);
      expect(rod.spacerCount).toBe(rod.toLayer - rod.fromLayer);
      expect(rod.spacerLength).toBeCloseTo(gap, 9);
    }
    for (const p of slabs) {
      const holes = rodHoles(p);
      expect(holes.length, `slab ${p.label} is held`).toBeGreaterThanOrEqual(1);
      for (const d of holes) {
        expect(pointInPolygon(d, p.outer)).toBe(true);
        expect(distanceToEdges(d, [p.outer, ...p.structuralHoles]), `hole ${d.columnId} on ${p.label}`).toBeGreaterThanOrEqual(clear - 0.01);
      }
      // Rods through one slab keep their distance from each other.
      for (let a = 0; a < holes.length; a++) for (let b = a + 1; b < holes.length; b++) {
        expect(Math.hypot(holes[a].x - holes[b].x, holes[a].y - holes[b].y)).toBeGreaterThanOrEqual(1.5 - 1e-6);
      }
    }
    // A slab of any size is held in two places, so it cannot swing on one rod.
    const big = slabs.filter(p => Math.max(...p.outer.map(q => q.x)) - Math.min(...p.outer.map(q => q.x)) > 8);
    expect(big.length).toBeGreaterThan(5);
    for (const p of big) expect(rodHoles(p).length, `slab ${p.label}`).toBeGreaterThanOrEqual(2);
    // Nearly all of every outline is within reach of a rod through that slab.
    let near = 0, total = 0;
    for (const p of slabs) for (const q of p.outer) {
      total++;
      if (rodHoles(p).some(d => Math.hypot(d.x - q.x, d.y - q.y) <= settings.wallArt.rodReach + 0.6)) near++;
    }
    expect(near / total).toBeGreaterThan(0.95);
    expect(result.warnings.some(w => w.severity === 'error')).toBe(false);
    expect(result.warnings.find(w => w.id === 'rod-summary')?.message).toMatch(/2 along the back edge and \d+ through the body/);
  });

  it('keeps rods back from the edges you look at where the slab has room', async () => {
    const settings = spaced();
    const result = await runPipeline({ settings, mesh: head });
    const setback = rodSetback(settings.wallArt.slabGap);
    expect(setback).toBe(0.75);
    const clear = settings.wallArt.rodHoleDiameter / 2 + settings.dowelEdgeClearance;
    const backY = Math.min(...slabsOf(result).flatMap(p => p.outer.map(q => q.y)));
    // Distance from a hole to the profile, the top and the bottom: the back edge does not count.
    const toSeen = (p: Part2D, d: { x: number; y: number }) => {
      let best = Infinity;
      for (let i = 0; i < p.outer.length; i++) {
        const a = p.outer[i], b = p.outer[(i + 1) % p.outer.length];
        if (Math.abs(a.y - backY) < 1e-4 && Math.abs(b.y - backY) < 1e-4) continue;
        best = Math.min(best, distanceToEdges(d, [[a, b]]));
      }
      return best;
    };
    let hidden = 0, total = 0;
    for (const p of slabsOf(result)) for (const d of rodHoles(p)) { total++; if (toSeen(p, d) >= clear + setback - 0.02) hidden++; }
    // Most holes sit well inside; only where a rod runs on into a small slab is it nearer the edge.
    expect(hidden / total).toBeGreaterThan(0.6);
  });

  it('adds rods as the reach comes down', async () => {
    const wide = await runPipeline({ settings: spaced({ rodReach: 7 }), mesh: head });
    const tight = await runPipeline({ settings: spaced({ rodReach: 2.5 }), mesh: head });
    expect(tight.rods.length).toBeGreaterThan(wide.rods.length);
    expect(rodTotals(tight).spacers).toBeGreaterThan(rodTotals(wide).spacers);
    expect(rodTotals(wide).nuts + rodTotals(wide).thinNuts).toBe(2 * wide.rods.length);
  });

  it('works for slabs that run side to side as well', async () => {
    const result = await runPipeline({ settings: spaced({ slabDirection: 'horizontal' }), mesh: head });
    expect(result.rods.length).toBeGreaterThanOrEqual(3);
    for (const p of slabsOf(result)) expect(rodHoles(p).length).toBeGreaterThanOrEqual(1);
    // Upright rods give nothing level to hang by.
    expect(hangingRod(result)).toBeNull();
  });

  it('keeps two hidden rods for slabs that touch', async () => {
    const result = await runPipeline({ settings: spaced({ slabGap: 0 }), mesh: head });
    expect(hasThroughRods(result)).toBe(false);
    expect(result.rods.length).toBeLessThanOrEqual(2);
    for (const rod of result.rods) {
      expect(rod.role).toBeUndefined();
      expect(rod.spacerCount).toBe(0);
      expect(rod.offBack).toBeLessThanOrEqual(1 + 1e-6);
    }
  });

  it('finishes a rod end inside the stack with a thin nut, or with glue where the gap has no room for one', async () => {
    const woodBeyond = (r: PipelineResult, rod: PipelineResult['rods'][number], beyond: number) =>
      !!r.layers[beyond] && r.layers[beyond].parts.some(p => p.role !== 'backer' && pointInPolygon({ x: rod.x, y: rod.y }, p.outer));
    // A 3/8 in gap takes a thin nut for 1/4 in rod.
    const settings = spaced();
    const roomy = await runPipeline({ settings, mesh: head });
    const full = rodEndAllowance(settings.wallArt.rodHoleDiameter);
    for (const rod of roomy.rods) {
      // In the open, a washer and a nut; facing the wood of the next slab, a thin nut in the gap.
      expect(rod.ends![0]).toBe(woodBeyond(roomy, rod, rod.fromLayer - 1) ? 'thin' : 'nut');
      expect(rod.ends![1]).toBe(woodBeyond(roomy, rod, rod.toLayer + 1) ? 'thin' : 'nut');
      const proud = rod.ends!.reduce((n, e) => n + (e === 'nut' ? full : Math.min(full, settings.wallArt.slabGap - 0.03)), 0);
      expect(rod.length).toBeCloseTo(rod.span! + proud, 9);
    }
    expect(roomy.rods.flatMap(r => r.ends!)).toContain('thin');
    expect(rodTotals(roomy).glued).toBe(0);
    expect(rodTotals(roomy).nuts + rodTotals(roomy).thinNuts).toBe(2 * roomy.rods.length);
    expect(roomy.warnings.some(w => w.id === 'rod-gap-small')).toBe(false);

    // A 1/8 in gap cannot take even a thin nut: those ends are cut flush and glued.
    const narrow = spaced({ slabGap: 0.125 });
    const tight = await runPipeline({ settings: narrow, mesh: head });
    expect(tight.rods.length).toBeGreaterThanOrEqual(2);
    for (const rod of tight.rods) {
      expect(rod.ends![0]).toBe(woodBeyond(tight, rod, rod.fromLayer - 1) ? 'glued' : 'nut');
      expect(rod.ends![1]).toBe(woodBeyond(tight, rod, rod.toLayer + 1) ? 'glued' : 'nut');
      expect(rod.length).toBeCloseTo(rod.span! + full * rod.ends!.filter(e => e === 'nut').length, 9);
    }
    const totals = rodTotals(tight);
    expect(totals.glued).toBeGreaterThan(0);
    expect(totals.thinNuts).toBe(0);
    expect(tight.warnings.find(w => w.id === 'rod-gap-small')?.message).toMatch(/cut flush and glued/);
    expect(buildChecklist(tight, narrow).some(i => /drop of epoxy/.test(i.text))).toBe(true);
    // Every slab is still held.
    for (const p of slabsOf(tight)) expect(rodHoles(p).length).toBeGreaterThanOrEqual(1);
  });

  it('leaves out a piece no rod can hold, unless there is a backer to glue it to', async () => {
    // A bead beside the head, long enough to cross a few slabs but too slim for a hole: it joins no slab.
    const bead = new THREE.SphereGeometry(0.04, 16, 12).scale(3.5, 1, 1).translate(1.0, 0.1, 0.55);
    const withBead = model(mergeGeometries([headGeometry(), bead])!);
    const leftOut = (r: PipelineResult) => Number(r.warnings.find(w => w.id === 'loose-dropped')?.message.match(/^(\d+) small piece/)?.[1] ?? 0);
    const plain = await runPipeline({ settings: spaced(), mesh: head });
    const bare = await runPipeline({ settings: spaced(), mesh: withBead });
    expect(bare.warnings.find(w => w.id === 'loose-dropped')?.message).toMatch(/left out/);
    // The head on its own only loses the slivers at its two ends; the bead is one more.
    expect(leftOut(plain)).toBeLessThanOrEqual(2);
    expect(leftOut(bare)).toBeGreaterThan(leftOut(plain));
    expect(bare.warnings.some(w => w.id === 'rod-loose')).toBe(false);
    for (const p of slabsOf(bare)) expect(rodHoles(p).length).toBeGreaterThanOrEqual(1);
    // Numbering still starts at 1 and runs without a break.
    const labels = bare.layers.filter(l => l.parts.some(p => p.role !== 'backer')).map(l => l.parts[0].label.replace(/[A-Z]$/, ''));
    expect(labels).toEqual(labels.map((_, i) => String(i + 1)));
    // Notes that name slabs use the numbers the slabs ended up with, and nearly every slab is numbered.
    const named = bare.warnings.find(w => w.id === 'rod-single')?.message.match(/\(([^)]+)\)/)?.[1].replace('…', '').split(', ') ?? [];
    const all = new Set(slabsOf(bare).map(p => p.label));
    for (const label of named) expect(all.has(label), `slab ${label} exists`).toBe(true);
    expect(slabsOf(bare).filter(p => p.etch?.omitted).length).toBeLessThanOrEqual(2);
    // With a backer plate behind, the bead is cut and flagged for gluing instead.
    const backed = await runPipeline({ settings: spaced({ backerPlate: true }), mesh: withBead });
    expect(backed.warnings.some(w => w.id === 'loose-dropped')).toBe(false);
    expect(backed.warnings.find(w => w.id === 'rod-loose')?.message).toMatch(/Glue .* to the backer plate/);
    expect(slabsOf(backed).some(p => rodHoles(p).length === 0)).toBe(true);
    expect(slabsOf(backed).length).toBeGreaterThan(slabsOf(bare).length);
  });

  it('says so when no rod fits at all', () => {
    // Two slabs barely wider than the hole.
    const strip = (i: number): SliceLayer => ({ index: i, z: 0, thickness: 0.25, parts: [{ id: `L${i + 1}A`, layerIndex: i, islandIndex: 0, label: String(i + 1), outer: rect(0, 0, 6, 0.4), structuralHoles: [], hollowCuts: [], dowels: [], sourceArea: 2.4, warnings: [], role: 'slice' }] });
    const placed = placeThroughRods([strip(0), strip(1)], { backY: 0, zoneDepth: 1, holeDiameter: 0.28125, edgeClearance: 0.25, thickness: 0.25, pitch: 0.625, gap: 0.375, reach: 4 });
    expect(placed.rods).toHaveLength(0);
    expect(placed.warnings.find(w => w.id === 'rod-none')?.severity).toBe('error');
  });
});

describe('hollows sealed inside a model', () => {
  const square = (x0: number, y0: number, x1: number, y1: number): Polyline => rect(x0, y0, x1, y1);
  const hole = (): Polyline => [...square(4, 4, 6, 6)].reverse();
  const solid = (): SectionRegion => ({ outer: square(0, 0, 10, 10), holes: [] });
  const holed = (): SectionRegion => ({ outer: square(0, 0, 10, 10), holes: [hole()] });

  it('fills a pocket that solid slabs close off at both ends', () => {
    const sections = [[solid()], [holed()], [holed()], [holed()], [solid()]];
    expect(fillEnclosedVoids(sections)).toBe(3);
    for (const regions of sections) expect(regions[0].holes).toHaveLength(0);
  });

  it('keeps a hole that comes out into the open', () => {
    // The opening runs to the end of the stack: you could see through it.
    const through = [[holed()], [holed()], [holed()]];
    expect(fillEnclosedVoids(through)).toBe(0);
    expect(through[1][0].holes).toHaveLength(1);
    // Closed at one end, but beyond the other there is no wood where the hole was.
    const open = [[solid()], [holed()], [holed()], [{ outer: square(0, 0, 3, 10), holes: [] }]];
    expect(fillEnclosedVoids(open)).toBe(0);
    expect(open[2][0].holes).toHaveLength(1);
  });

  it('takes a piece floating inside a filled pocket with it', () => {
    const island = (): SectionRegion => ({ outer: square(4.6, 4.6, 5.4, 5.4), holes: [] });
    const sections = [[solid()], [holed(), island()], [holed()], [solid()]];
    expect(fillEnclosedVoids(sections)).toBe(2);
    expect(sections[1]).toHaveLength(1);
  });

  it('cuts a hollow model as solid slabs and says so', async () => {
    // A ball with a smaller ball-shaped hollow inside it.
    const hollow = model(mergeGeometries([new THREE.SphereGeometry(1, 48, 32), new THREE.SphereGeometry(0.45, 32, 24)])!);
    const settings: ProjectSettings = { ...spaced({ reliefDepth: 0 }), targetHeight: 12 };
    const result = await runPipeline({ settings, mesh: hollow });
    expect(result.warnings.find(w => w.id === 'voids-filled')?.message).toMatch(/cut solid/);
    for (const p of slabsOf(result)) expect(p.structuralHoles).toHaveLength(0);
    // A ring keeps its opening: slabs across a torus are rings, and nothing closes them off.
    const ring = model(new THREE.TorusGeometry(1, 0.35, 24, 64).rotateY(Math.PI / 2));
    const ringed = await runPipeline({ settings, mesh: ring });
    expect(ringed.warnings.some(w => w.id === 'voids-filled')).toBe(false);
    expect(slabsOf(ringed).some(p => p.structuralHoles.length === 1)).toBe(true);
  });
});

describe('what to buy and how it goes together', () => {
  const head = model(headGeometry());

  it('lists the rods, spacers and nuts, the build order and how to hang it', async () => {
    const settings = spaced();
    const result = await runPipeline({ settings, mesh: head });
    const items = buildChecklist(result, settings);
    const groups = new Set(items.map(i => i.group));
    for (const g of ['Stock', 'CAM', 'Hardware', 'Rods', 'Assembly', 'Labels']) expect(groups.has(g), g).toBe(true);
    const totals = rodTotals(result);
    const hardware = items.filter(i => i.group === 'Hardware').map(i => i.text).join(' ');
    expect(hardware).toContain(`${totals.count} rods from 1/4-20 threaded rod`);
    expect(hardware).toContain(`${totals.nuts} nuts and ${totals.washers} washers`);
    if (totals.thinNuts) expect(hardware).toContain(`plus ${totals.thinNuts} thin nut`);
    expect(hardware).toContain(`${totals.spacers} spacers, each 0.375 in long`);
    expect(items.filter(i => i.group === 'Rods')).toHaveLength(result.rods.length);
    expect(items.find(i => /^Rod R1, back edge: cut \d+\.\d\d in, through slabs \d+ to \d+, \d+ spacers\.$/.test(i.text))).toBeDefined();
    const assembly = items.filter(i => i.group === 'Assembly').map(i => i.text).join(' ');
    expect(assembly).toMatch(/slab 1 \(the viewer's left\)/);
    expect(assembly).toMatch(/a spacer on every rod, then the next slab/);
    expect(assembly).toMatch(/two screw hooks in the wall under rod R1/);
    expect(assembly).toMatch(/well over the \d+ lb the piece weighs/);
    // With a backer plate, the piece hangs by that instead.
    const backedSettings = spaced({ backerPlate: true });
    const backed = buildChecklist(await runPipeline({ settings: backedSettings, mesh: head }), backedSettings);
    expect(backed.some(i => /hang the piece by the backer/.test(i.text))).toBe(true);
    expect(backed.some(i => /screw hooks/.test(i.text))).toBe(false);
    // Side to side slabs have upright rods, so there is nothing level to hang by.
    const across = spaced({ slabDirection: 'horizontal' });
    expect(buildChecklist(await runPipeline({ settings: across, mesh: head }), across).some(i => /no level rod/.test(i.text))).toBe(true);
  });

  it('names the threaded rod a hole is drawn for', () => {
    expect(rodStock(SPACED_ROD_HOLE)).toBe('1/4-20 threaded rod');
    expect(rodStock(0.40625)).toBe('3/8-16 threaded rod');
    expect(rodStock(0.2)).toMatch(/slides through a 0\.2 in hole/);
  });

  it('draws the rod map: every slab outline, every rod, and the cut list', async () => {
    const result = await runPipeline({ settings: spaced(), mesh: head });
    const svg = rodMapSvg(result, 'head & shoulders: rod map');
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('head &amp; shoulders: rod map');
    expect(svg.match(/<path /g)!.length).toBe(slabsOf(result).length);
    for (const rod of result.rods) {
      expect(svg).toContain(`>${rod.columnId}</text>`);
      expect(svg).toContain(`>${rod.length.toFixed(2)} in</text>`);
    }
    expect(svg).toContain('The wall is on the left');
    expect(svg).not.toMatch(/NaN|undefined/);
    // Nothing to map when the slabs touch.
    expect(hasThroughRods(await runPipeline({ settings: spaced({ slabGap: 0 }), mesh: head }))).toBe(false);
  });

  it('plans the rods before generating and counts them after', async () => {
    const settings = spaced();
    const result = await runPipeline({ settings, mesh: head });
    const actual = actualPlan(result, settings);
    expect(actual.hardware.kind).toBe('rods');
    if (actual.hardware.kind !== 'rods') return;
    expect(actual.hardware.count).toBe(result.rods.length);
    expect(actual.hardware.total).toBeCloseTo(result.rods.reduce((n, r) => n + r.length, 0), 9);
    expect(actual.hardware.spacers).toBe(rodTotals(result).spacers);
    expect(hardwareText(actual).value).toBe(`${result.rods.length}, ${(actual.hardware.total / 12).toFixed(1).replace(/\.0$/, '')} ft in all`);
    // The estimate made from the model alone lands close.
    const est = estimatePlan(settings, fieldFromMesh(head.geometry, settings.rotationDeg, 'wall')!);
    expect(est.hardware.kind).toBe('rods');
    if (est.hardware.kind !== 'rods') return;
    expect(Math.abs(est.hardware.count - actual.hardware.count)).toBeLessThanOrEqual(3);
    expect(est.hardware.total / actual.hardware.total).toBeGreaterThan(0.6);
    expect(est.hardware.total / actual.hardware.total).toBeLessThan(1.6);
  });

  it('estimates more rods for a bigger slab or a shorter reach, and none for a single slab', () => {
    const base = estimateThroughRods(200, 4, 30, 18);
    expect(base.count).toBeGreaterThan(2);
    expect(estimateThroughRods(400, 4, 30, 18).count).toBeGreaterThan(base.count);
    expect(estimateThroughRods(200, 2.5, 30, 18).count).toBeGreaterThan(base.count);
    expect(estimateThroughRods(10, 4, 30, 18).count).toBe(2);
    expect(estimateThroughRods(200, 4, 1, 0.25)).toEqual({ count: 0, total: 0, spacers: 0 });
    expect(base.total).toBeGreaterThan(2 * 18);
    expect(base.spacers).toBeGreaterThan(2 * 29);
  });
});

describe('the look a new piece opens with', () => {
  it('opens slabs standing apart with a gap wider than the slab, slim rods and no board behind', () => {
    expect(styleOf(START_SETTINGS)).toBe('lineart');
    expect(START_SETTINGS.wallArt).toMatchObject({ slabGap: 0.375, backerPlate: false, rodHoleDiameter: SPACED_ROD_HOLE, slabDirection: 'vertical', mount: 'rods', rodReach: 4 });
    expect(spacedGap(0.125)).toBe(0.1875);
    expect(spacedGap(0.5)).toBe(0.75);
    expect(spacedDepth(20)).toBe(10);
    expect(spacedDepth(15)).toBe(7.5);
    expect(spacedDepth(60)).toBe(12);
  });

  it('leaves what was already chosen alone when the style is picked again', () => {
    const tuned: ProjectSettings = { ...START_SETTINGS, wallArt: { ...START_SETTINGS.wallArt, slabGap: 0.5, backerPlate: true, rodHoleDiameter: 0.40625 } };
    const again = applyStyle(tuned, 'lineart');
    expect(again.wallArt.slabGap).toBe(0.5);
    expect(again.wallArt.backerPlate).toBe(true);
    expect(again.wallArt.rodHoleDiameter).toBe(0.40625);
    // Coming from another style, a rod hole somebody set is kept; only the stock default gives way to slim rod.
    const stack = applyStyle({ ...START_SETTINGS, wallArt: { ...START_SETTINGS.wallArt, rodHoleDiameter: 0.3125 } }, 'stack');
    expect(applyStyle(stack, 'lineart').wallArt.rodHoleDiameter).toBe(0.3125);
    const old = applyStyle({ ...DEFAULT_SETTINGS, inputMode: 'relief', buildMode: 'terraced' }, 'lineart');
    expect(old.wallArt.rodHoleDiameter).toBe(SPACED_ROD_HOLE);
  });

  it('nudges a shallow piece deeper, and the fix it offers stays put afterwards', () => {
    const shallow: ProjectSettings = { ...START_SETTINGS, relief: { ...START_SETTINGS.relief, depth: 3, depthAuto: false } };
    const field = sampleField();
    const note = planNotes(estimatePlan(shallow, field), shallow, field).find(n => /low relief/.test(n.text));
    expect(note?.level).toBe('info');
    const fixed = { ...shallow, ...note!.fixes![0].patch };
    expect(fixed.relief.depth).toBeGreaterThan(8);
    expect(fixed.relief.depthAuto).toBe(false);
    expect(planNotes(estimatePlan(fixed, field), fixed, field).some(n => /low relief/.test(n.text))).toBe(false);
    // The starting plan is deep already and gets no such note.
    expect(planNotes(estimatePlan(START_SETTINGS, field), START_SETTINGS, field).some(n => /low relief/.test(n.text))).toBe(false);
  });

  it('points a heavy or side to side piece at the backer plate', () => {
    const field = sampleField();
    const heavy: ProjectSettings = { ...START_SETTINGS, materialThickness: 0.5, relief: { ...START_SETTINGS.relief, finishedWidth: 40, depth: 14, depthAuto: false }, wallArt: { ...START_SETTINGS.wallArt, slabGap: 0.5 } };
    const plan = estimatePlan(heavy, field);
    expect(plan.weightLb).toBeGreaterThan(30);
    const note = planNotes(plan, heavy, field).find(n => /hang by a rod/.test(n.text));
    expect(note?.level).toBe('warn');
    expect({ ...heavy, ...note!.fixes![0].patch }.wallArt.backerPlate).toBe(true);
    const across: ProjectSettings = { ...START_SETTINGS, relief: { ...START_SETTINGS.relief, finishedWidth: 12, depth: 5, depthAuto: false }, wallArt: { ...START_SETTINGS.wallArt, slabDirection: 'horizontal' } };
    expect(planNotes(estimatePlan(across, field), across, field).some(n => /nothing level to hang them by/.test(n.text))).toBe(true);
    const backed = { ...across, wallArt: { ...across.wallArt, backerPlate: true } };
    expect(planNotes(estimatePlan(backed, field), backed, field).some(n => /nothing level/.test(n.text))).toBe(false);
  });

  it('keeps the depth half the width when a fix makes an untouched piece smaller', () => {
    const field = sampleField();
    const tight: ProjectSettings = { ...START_SETTINGS, relief: { ...START_SETTINGS.relief, finishedWidth: 36, depth: spacedDepth(36) }, plan: { ...START_SETTINGS.plan, stockOnHand: 1 } };
    const note = planNotes(estimatePlan(tight, field), tight, field).find(n => /You have 1/.test(n.text));
    const smaller = note!.fixes!.find(f => /in wide/.test(f.label))!;
    const fixed = { ...tight, ...smaller.patch };
    expect(fixed.relief.finishedWidth).toBeLessThan(36);
    expect(fixed.relief.depth).toBe(spacedDepth(fixed.relief.finishedWidth));
  });
});
