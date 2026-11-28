import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { START_SETTINGS, applyStyle } from '../presets';
import { waveAt, WAVE_PATTERNS, wavePatternInfo } from '../relief/waves';
import { LOOKS, lookOf, lookRelief } from '../relief/looks';
import { composeHeightmap, panelBase, subjectBox } from '../relief/heightmap';
import { buildResult } from '../engine/generate';
import { fieldFromHeightmap } from '../plan/field';
import { actualPlan, estimatePlan } from '../plan/plan';
import { panelGeometry, panelShape } from '../render/panelScene';
import { scanView, shadeScan } from '../design/scan';
import { judgePicture, subjectScores } from '../design/judge';
import { mergeSettings } from '../export/project';
import { loadMeshFile } from '../mesh/loadMesh';
import { bounds } from '../geometry/polygon';
import type { Picture } from '../design/types';
import type { PipelineResult, ProjectSettings, ReliefBase, WavePattern } from '../types';

const WAVE: ProjectSettings = applyStyle(START_SETTINGS, 'wavewall');
const wall = (relief: Partial<ProjectSettings['relief']> = {}, art: Partial<ProjectSettings['wallArt']> = {}): ProjectSettings =>
  ({ ...WAVE, relief: { ...WAVE.relief, ...relief }, wallArt: { ...WAVE.wallArt, ...art } });
const fins = (r: PipelineResult) => r.layers.flatMap(l => l.parts).filter(p => p.role !== 'backer');

/** A domed subject on a plain background, cut out: a stand-in for a face. */
function dome(size = 90): { base: ReliefBase; mask: Uint8Array } {
  const values = new Float32Array(size * size), mask = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const r = Math.hypot((x - size / 2) / (size * 0.36), (y - size / 2) / (size * 0.42));
    if (r < 1) { mask[y * size + x] = 255; values[y * size + x] = Math.sqrt(1 - r * r); }
  }
  return { base: { source: 'depth', width: size, height: size, values }, mask };
}

/* ---------- surfaces and looks ---------- */

describe('surfaces', () => {
  it('lists every pattern once, each with its own words', () => {
    const all: WavePattern[] = ['swell', 'ripple', 'dunes', 'sand', 'rings', 'ridges', 'terraces', 'stones', 'folds', 'flow'];
    expect(WAVE_PATTERNS.map(p => p.id).sort()).toEqual([...all].sort());
    for (const id of all) {
      const info = wavePatternInfo(id);
      expect(info.id).toBe(id);
      expect(info.blurb.length).toBeGreaterThan(20);
      expect(info.countLabel).toMatch(/across$/);
    }
  });

  it('ignores the direction only for the patterns that say they have none', () => {
    for (const p of WAVE_PATTERNS) {
      let differ = 0;
      for (let i = 0; i < 40; i++) {
        const u = (i % 8 + 0.5) / 8, v = (Math.floor(i / 8) + 0.5) / 5;
        if (Math.abs(waveAt({ pattern: p.id, count: 2, angle: 20, seed: 4 }, u, v, 1) - waveAt({ pattern: p.id, count: 2, angle: 70, seed: 4 }, u, v, 1)) > 1e-9) differ++;
      }
      if (p.angle) expect(differ, p.id).toBeGreaterThan(10);
      else expect(differ, p.id).toBe(0);
    }
  });

  it('puts the middle of the rings somewhere near the middle of the panel', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      let best = -1, at = [0, 0];
      for (let y = 0; y < 80; y++) for (let x = 0; x < 80; x++) {
        const h = waveAt({ pattern: 'rings', count: 4, angle: 0, seed }, (x + 0.5) / 80, (y + 0.5) / 80, 1);
        if (h > best) { best = h; at = [x / 80, y / 80]; }
      }
      expect(at[0]).toBeGreaterThan(0.25); expect(at[0]).toBeLessThan(0.75);
      expect(at[1]).toBeGreaterThan(0.25); expect(at[1]).toBeLessThan(0.75);
    }
  });

  it('cuts terraces into flat ledges', () => {
    // Most of a terraced surface sits on a handful of levels.
    const levels = new Map<number, number>();
    for (let i = 0; i < 2000; i++) {
      const h = waveAt({ pattern: 'terraces', count: 1.1, angle: 72, seed: 1 }, (i % 50 + 0.5) / 50, (Math.floor(i / 50) + 0.5) / 40, 1);
      const k = Math.round(h * 100);
      levels.set(k, (levels.get(k) ?? 0) + 1);
    }
    const top = [...levels.values()].sort((a, b) => b - a).slice(0, 5).reduce((a, b) => a + b, 0);
    expect(top / 2000).toBeGreaterThan(0.5);
  });
});

describe('looks', () => {
  it('each have their own id and are recognised again once picked', () => {
    expect(new Set(LOOKS.map(l => l.id)).size).toBe(LOOKS.length);
    expect(LOOKS.length).toBeGreaterThanOrEqual(10);
    for (const look of LOOKS) {
      const r = { ...WAVE.relief, ...lookRelief(look) };
      expect(lookOf(r)?.id, look.id).toBe(look.id);
    }
  });

  it('change only the surface: size, depth, stock and the seed stay', () => {
    const s = wall({ finishedWidth: 48, panelHeight: 30, depth: 5, waveSeed: 17 });
    for (const look of LOOKS) {
      const r = { ...s.relief, ...lookRelief(look) };
      expect([r.finishedWidth, r.panelHeight, r.depth, r.baseDepth, r.waveSeed, r.waveHeight]).toEqual([48, 30, 5, s.relief.baseDepth, 17, s.relief.waveHeight]);
    }
  });

  it('stop matching once a setting is changed by hand', () => {
    const ocean = LOOKS.find(l => l.id === 'ocean')!;
    const r = { ...WAVE.relief, ...lookRelief(ocean) };
    expect(lookOf({ ...r, waveCount: r.waveCount + 0.5 })).toBeNull();
    expect(lookOf({ ...r, field: 'none' })).toBeNull();
    expect(lookOf({ ...r, field: 'flat' })?.id).toBe('flat');
  });
});

/* ---------- the pictures show the fins that get cut ---------- */

describe('panel pictures', () => {
  const cases: [string, ProjectSettings][] = [
    ['default', WAVE],
    ['wide and close-set', wall({ finishedWidth: 48, panelHeight: 30 }, { slabGap: 0.25 })],
    ['fins across', wall({ finishedWidth: 40, panelHeight: 27.5 }, { slabDirection: 'horizontal' })],
    ['on rods', wall({}, { mount: 'rods' })]
  ];
  for (const [name, settings] of cases) {
    it(`stand the same fins in the same places as the slicer (${name})`, async () => {
      const map = composeHeightmap(panelBase(settings.relief), { settings: settings.relief, mask: null, preview: false });
      const shape = panelShape(settings, map);
      const r = await buildResult({ settings, mesh: null, reliefBase: null, mask: null });
      const cut = fins(r);
      expect(shape.fins.length).toBe(cut.length);
      expect(shape.backer !== null).toBe(settings.wallArt.mount === 'slots');
      shape.fins.forEach((fin, i) => {
        // Same spacing as the slicer, and each fin as deep and as long as the one cut.
        expect(fin.at).toBeCloseTo(i * r.pitch + shape.fins[0].at, 6);
        const b = bounds(cut[i].outer.filter(p => p.y >= 0));
        expect(Math.max(...fin.depth)).toBeCloseTo(b.maxY, 1);
        expect(fin.along[fin.along.length - 1] - fin.along[0]).toBeCloseTo(b.width, 1);
      });
      const extent = shape.fins[shape.fins.length - 1].at + settings.materialThickness - shape.fins[0].at;
      expect(extent).toBeCloseTo((cut.length - 1) * r.pitch + settings.materialThickness, 6);
    });
  }

  it('build closed-up triangles with the right normals, wall to front', () => {
    const map = composeHeightmap(panelBase(WAVE.relief, 120), { settings: WAVE.relief, mask: null, preview: false, panelCells: 120 });
    const shape = panelShape(WAVE, map);
    const geo = panelGeometry(shape);
    const index = geo.fins.getIndex()!;
    expect(index.count % 3).toBe(0);
    expect(geo.fins.groups.map(g => g.count).reduce((a, b) => a + b, 0)).toBe(index.count);
    const normal = geo.fins.getAttribute('normal');
    for (let i = 0; i < normal.count; i += 97) expect(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i))).toBeCloseTo(1, 5);
    // Every triangle faces the way its normal says.
    const pos = geo.fins.getAttribute('position');
    const v = (k: number) => new THREE.Vector3(pos.getX(k), pos.getY(k), pos.getZ(k));
    for (let t = 0; t < index.count; t += 3 * 53) {
      const a = v(index.getX(t)), b = v(index.getX(t + 1)), c = v(index.getX(t + 2));
      const face = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
      const n = new THREE.Vector3(normal.getX(index.getX(t)), normal.getY(index.getX(t)), normal.getZ(index.getX(t)));
      expect(face.dot(n)).toBeGreaterThanOrEqual(0);
    }
    // The fins stand on the backer: the box runs from the wall to the backer plus the deepest fin.
    expect(geo.bounds.min.z).toBeCloseTo(0, 9);
    expect(geo.bounds.max.z).toBeCloseTo(WAVE.materialThickness + shape.deepest, 6);
    expect(geo.bounds.max.x).toBeCloseTo(WAVE.relief.finishedWidth, 1);
    expect(geo.bounds.max.y).toBeCloseTo(WAVE.relief.panelHeight, 1);
    expect(geo.backer).not.toBeNull();
  });

  it('draw a quick preview from a coarser grid of the same panel', () => {
    const fine = panelBase(WAVE.relief), coarse = panelBase(WAVE.relief, 120);
    expect(coarse.width).toBeLessThan(fine.width);
    expect((coarse.width - 1) / (coarse.height - 1)).toBeCloseTo((fine.width - 1) / (fine.height - 1), 2);
    const map = composeHeightmap(fine, { settings: WAVE.relief, mask: null, preview: false, panelCells: 120 });
    expect([map.width, map.height]).toEqual([coarse.width, coarse.height]);
  });
});

/* ---------- a subject placed on the panel ---------- */

describe('a subject on a panel', () => {
  it('plans the same panel it cuts, wherever the subject is put', async () => {
    const { base, mask } = dome();
    for (const place of [{}, { subjectX: 0.3, subjectY: 0.35, subjectSize: 0.5 }, { subjectX: 0.9, subjectSize: 1 }]) {
      const settings = wall({ waveHeight: 0.3, ...place });
      const map = composeHeightmap(base, { settings: settings.relief, mask, preview: false });
      const plan = estimatePlan(settings, fieldFromHeightmap(map, settings.relief.backgroundThreshold));
      const r = await buildResult({ settings, mesh: null, reliefBase: base, mask });
      const actual = actualPlan(r, settings);
      expect(plan.pieces).toBe(actual.pieces);
      expect(plan.size.width).toBeCloseTo(settings.relief.finishedWidth, 6);
      expect(actual.size.width).toBeCloseTo(settings.relief.finishedWidth, 6);
      expect(actual.size.height).toBeCloseTo(settings.relief.panelHeight, 1);
    }
  });

  it('raises the fins where the subject is, and only there', async () => {
    const { base, mask } = dome();
    const deepestAt = async (subjectX: number) => {
      const settings = wall({ field: 'flat', subjectX, subjectSize: 0.4 });
      const r = await buildResult({ settings, mesh: null, reliefBase: base, mask });
      const depths = fins(r).map(f => bounds(f.outer).maxY);
      return depths.indexOf(Math.max(...depths)) / (depths.length - 1);
    };
    expect(await deepestAt(0.25)).toBeCloseTo(0.25, 1);
    expect(await deepestAt(0.75)).toBeCloseTo(0.75, 1);
  });

  it('is scored as the subject at its placed size, whatever the waves around it', () => {
    const { base, mask } = dome();
    const calm = wall({ waveHeight: 0.05, wavePattern: 'swell' });
    const rough = wall({ waveHeight: 0.3, wavePattern: 'ridges', waveCount: 3 });
    const a = subjectScores(calm, calm.relief, base, mask), b = subjectScores(rough, rough.relief, base, mask);
    expect([a.detail, a.sturdy, a.insideOut]).toEqual([b.detail, b.sturdy, b.insideOut]);
    expect(a.insideOut).toBe(false);
    // The tray judges a panel picture the same way.
    const picture: Picture = { id: 'p1', name: 'Dome', position: null, dataUrl: '', mimeType: 'image/png', width: base.width, height: base.height, depth: base, mask, maskFrom: 'scan', state: 'ready', addedAt: 0 };
    const judged = judgePicture(picture, rough)!;
    expect(judged.scores.insideOut).toBe(false);
    expect(judged.plan.size.width).toBeCloseTo(rough.relief.finishedWidth, 6);
    // Shrinking it on the panel leaves less room for detail.
    const small = wall({ subjectSize: 0.25 });
    expect(subjectScores(small, small.relief, base, mask).detail).toBeLessThanOrEqual(subjectScores(calm, calm.relief, base, mask).detail);
    expect(subjectBox(small.relief, base.width, base.height).widthIn).toBeLessThan(subjectBox(calm.relief, base.width, base.height).widthIn);
  });

  it('opens a project saved before placement with the subject centred', () => {
    const old = { ...WAVE, relief: { ...WAVE.relief, fieldMargin: 0.25 } } as unknown as ProjectSettings;
    const { subjectSize, subjectX, subjectY } = old.relief as Partial<ProjectSettings['relief']>;
    delete (old.relief as Partial<ProjectSettings['relief']>).subjectSize;
    delete (old.relief as Partial<ProjectSettings['relief']>).subjectX;
    delete (old.relief as Partial<ProjectSettings['relief']>).subjectY;
    expect([subjectSize, subjectX, subjectY]).toEqual([0.8, 0.5, 0.5]);
    const s = mergeSettings(old);
    expect([s.relief.subjectSize, s.relief.subjectX, s.relief.subjectY]).toEqual([0.8, 0.5, 0.5]);
  });
});

/* ---------- a 3D scan as the subject ---------- */

describe('3D scans', () => {
  it('see a ball as a disc, deepest in the middle, with room around it', () => {
    const view = scanView(new THREE.SphereGeometry(5, 64, 48), new THREE.Matrix4(), 200)!;
    const { width, height, mask, depth } = view;
    // A margin all round, so the tray never reads it as cropped.
    for (let x = 0; x < width; x++) { expect(mask[x]).toBe(0); expect(mask[(height - 1) * width + x]).toBe(0); }
    for (let y = 0; y < height; y++) { expect(mask[y * width]).toBe(0); expect(mask[y * width + width - 1]).toBe(0); }
    const middle = Math.floor(height / 2) * width + Math.floor(width / 2);
    expect(depth.values[middle]).toBeCloseTo(1, 1);
    let inside = 0;
    for (const m of mask) if (m) inside++;
    // A disc fills about pi/4 of its square.
    const across = width * (1 - 0.1 / (1 + 0.1));
    expect(inside / (across * across)).toBeGreaterThan(0.7);
    expect(inside / (across * across)).toBeLessThan(0.85);
  });

  it('rasterises the side it is shown: a slab is flat face on and a thin strip edge on', () => {
    // A box 10 wide, 10 tall and 2 deep, seen from the front and then from the side.
    const slab = new THREE.BoxGeometry(10, 10, 2);
    const front = scanView(slab, new THREE.Matrix4(), 200)!;
    const side = scanView(slab, new THREE.Matrix4().makeRotationY(Math.PI / 2), 200)!;
    const fill = (v: { mask: Uint8Array }) => v.mask.reduce((n, m) => n + (m ? 1 : 0), 0) / v.mask.length;
    expect(fill(front)).toBeGreaterThan(0.6);
    // From the side it is a thin strip: the turn is what the view rasterises through.
    expect(side.width).toBeLessThan(side.height / 2);
    // Flat on its face: every point in the cutout is nearly the closest.
    let flat = 0, n = 0;
    front.mask.forEach((m, i) => { if (m) { n++; if (front.depth.values[i] > 0.95) flat++; } });
    expect(flat / n).toBeGreaterThan(0.9);
  });

  it('draws the view as clay on white, lit from the upper left', () => {
    const view = scanView(new THREE.SphereGeometry(5, 48, 32), new THREE.Matrix4(), 120)!;
    const rgba = shadeScan(view);
    expect([rgba[0], rgba[1], rgba[2]]).toEqual([255, 255, 255]);
    const px = (fx: number, fy: number) => { const i = (Math.round(fy * (view.height - 1)) * view.width + Math.round(fx * (view.width - 1))) * 4; return rgba[i]; };
    expect(px(0.35, 0.35)).toBeGreaterThan(px(0.65, 0.65));
  });

  it('reads PLY files with faces, and refuses a cloud of points', async () => {
    const mesh = `ply\nformat ascii 1.0\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\nelement face 2\nproperty list uchar int vertex_indices\nend_header\n0 0 0\n1 0 0\n1 1 0\n0 1 0.5\n3 0 1 2\n3 0 2 3\n`;
    const model = await loadMeshFile(new File([mesh], 'scan.ply'));
    expect(model.geometry.getAttribute('position').count).toBeGreaterThanOrEqual(4);
    const cloud = `ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n1 0 0\n0 1 0\n`;
    await expect(loadMeshFile(new File([cloud], 'cloud.ply'))).rejects.toThrow(/points, not a surface/);
  });
});
