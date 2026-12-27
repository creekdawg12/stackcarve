import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { offsetPolygons } from '../geometry/clipper';
import { area, bounds } from '../geometry/polygon';
import { DEFAULT_SETTINGS } from '../defaults';
import { buildResult } from '../engine/generate';
import { runPipeline } from '../engine/pipeline';
import { sheetToDxf } from '../export/dxf';
import { START_SETTINGS, applyStyle } from '../presets';
import { marchingSquares } from '../relief/heightmap';
import type { MeshModel } from '../types';

const square = [{x:0,y:0},{x:10,y:0},{x:10,y:10},{x:0,y:10}];

describe('geometry pipeline', () => {
  it('uses robust integer offsetting', () => {
    const inset = offsetPolygons([square], -1);
    expect(inset).toHaveLength(1);
    expect(area(inset[0])).toBeCloseTo(64, 3);
  });

  it('slices, registers, nests, and exports a simple solid', async () => {
    const geometry = new THREE.BoxGeometry(4, 4, 2);
    const object = new THREE.Group(); object.add(new THREE.Mesh(geometry));
    const mesh: MeshModel = {
      object,
      geometry,
      sourceName: 'box.glb',
      diagnostics: { vertexCount: 24, triangleCount: 12, boundaryEdges: 0, nonManifoldEdges: 0, degenerateTriangles: 0, repaired: true, messages: [] }
    };
    const settings = {
      ...DEFAULT_SETTINGS,
      targetHeight: 1.5,
      materialThickness: .75,
      hollowEnabled: false,
      topSolidCaps: 0,
      bottomSolidCaps: 0,
      sheetWidth: 48,
      sheetHeight: 48
    };
    const result = await runPipeline({ settings, mesh });
    expect(result.layers).toHaveLength(2);
    expect(result.layers.every(l => l.parts.length === 1)).toBe(true);
    expect(result.layers[0].parts[0].dowels.length).toBeGreaterThanOrEqual(2);
    expect(result.sheets.length).toBeGreaterThanOrEqual(1);
    const dxf = sheetToDxf(result.sheets[0], result.layers.flatMap(l => l.parts), settings);
    expect(dxf).toContain('AC1015');
    expect(dxf).toContain('OUTER_CUT');
    expect(dxf).toContain('INNER_CUT');
    expect(dxf).toContain('DOWEL');
    expect(dxf).toContain('ETCH');
    expect(dxf).toContain('SHEET');
    expect(dxf.trim().endsWith('EOF')).toBe(true);
  });
});

describe('a subject that runs off the edge of the photo', () => {
  // Shoulders off the bottom and both sides, a head standing clear of the top: most portraits.
  const width = 81, height = 101, mask = new Uint8Array(width * height), values = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (Math.hypot(x - 40, y - 34) >= 22 && (y < 50 || Math.abs(x - 40) >= 14 + Math.max(0, y - 60) * 2)) continue;
    mask[y * width + x] = 255;
    values[y * width + x] = 1 - Math.hypot(x - 40, (y - 34) * 0.6) / 90;
  }

  it('is outlined along the edge, not left out', () => {
    const cells = mask.reduce((n, v) => n + (v ? 1 : 0), 0), loops = marchingSquares({ width, height, values, previewUrl: '' }, 0.1, 80, 0.01, 0.1);
    expect(loops).toHaveLength(1);
    // One unit a cell, so the area is the number of cells, less about half a cell all the way round.
    expect(area(loops[0])).toBeGreaterThan(cells * 0.94);
    expect(area(loops[0])).toBeLessThan(cells);
    expect(bounds(loops[0])).toMatchObject({ minX: 0, maxX: 80, minY: 0 });
  });

  it('is outlined whole when it fills the frame', () => {
    const loops = marchingSquares({ width: 11, height: 6, values: new Float32Array(66).fill(1), previewUrl: '' }, 0.5, 20, 0.01, 0.1);
    expect(loops.map(l => bounds(l))).toEqual([expect.objectContaining({ minX: 0, minY: 0, maxX: 20, maxY: 10 })]);
  });

  it('gives a face plaque all of its layers, the largest at the wall', async () => {
    const settings = { ...applyStyle(START_SETTINGS, 'plaque'), hollowEnabled: false };
    const result = await buildResult({ settings, mesh: null, reliefBase: { source: 'depth', width, height, values }, mask });
    const areas = result.layers.map(l => l.parts.reduce((s, p) => s + area(p.outer), 0));
    expect(result.warnings.filter(w => w.id === 'gap-layers')).toEqual([]);
    expect(areas[0]).toBeGreaterThan(150);
    for (let i = 1; i < areas.length; i++) expect(areas[i]).toBeLessThanOrEqual(areas[i - 1] + 1e-6);
  });
});
