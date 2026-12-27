import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../defaults';
import { START_SETTINGS, STYLES, applyStyle, paintedDepth, styleOf } from '../presets';
import { buildResult, nominalCount } from '../engine/generate';
import { buildChecklist } from '../export/checklist';
import { sheetToDxf } from '../export/dxf';
import { decodeRelief, encodeRelief, mergeSettings } from '../export/project';
import { area, bounds, pointInPolygon, signedArea } from '../geometry/polygon';
import { packPicture, unpackPicture } from '../design/storage';
import { keepWhole } from '../design/split';
import { fieldFromPlates, sampleField } from '../plan/field';
import { piecesText } from '../plan/format';
import { actualPlan, estimatePlan, planNotes } from '../plan/plan';
import { sectionProfile } from '../plan/preview';
import { createBench, GONE } from '../paint/bench';
import { halfFloats } from '../paint/nets';
import { countStack, cutPlates, type Piece } from '../paint/plates';
import { PAINT_DEFAULTS, PALETTES, layerColours, paletteOf, rgbOf } from '../paint/ramps';
import { dropSmall, dropThin, fillTight, roundOff } from '../paint/raster';
import { shade } from '../paint/shade';
import { standIn } from '../paint/standin';
import { autoFrame, autoMarks, cutPeople, facesIn, inColour, lightOf, packMarks, planesOf } from '../paint/subject';
import { levelMap, type ToneInput } from '../paint/tone';
import type { PaintSettings } from '../paint/types';
import type { ProjectSettings } from '../types';

/** Repeatable noise, so a failure can be run again. */
function random(seed: number) {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
}

/** Connected cells of a mask, by four neighbours or eight. */
function groups(m: Uint8Array, w: number, h: number, eight = false): number[][] {
  const seen = new Uint8Array(m.length), out: number[][] = [];
  for (let s = 0; s < m.length; s++) {
    if (!m[s] || seen[s]) continue;
    const list = [s];
    seen[s] = 1;
    for (let k = 0; k < list.length; k++) {
      const x = list[k] % w, y = (list[k] - x) / w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy || !eight && dx && dy || x + dx < 0 || y + dy < 0 || x + dx >= w || y + dy >= h) continue;
        const q = (y + dy) * w + x + dx;
        if (m[q] && !seen[q]) { seen[q] = 1; list.push(q); }
      }
    }
    out.push(list);
  }
  return out;
}

const W = 160;
/** A made-up portrait: a face lit from the left, with dark eyes, a mouth and a few pale freckles, above a pale shirt, on a mid grey backdrop. */
function photo(): ToneInput {
  const light = new Float32Array(W * W).fill(0.45), mask = new Uint8Array(W * W), marks = new Uint8Array(W * W);
  const blob = (x: number, y: number, cx: number, cy: number, r: number) => Math.exp(-(((x - cx) / r) ** 2 + ((y - cy) / (r * 0.55)) ** 2));
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, face = ((x - 80) / 34) ** 2 + ((y - 66) / 46) ** 2;
    if (face < 1) {
      mask[i] = 255;
      light[i] = 0.78 - 0.42 * (x - 46) / 68 + 0.1 * blob(x, y, 62, 84, 12) - 0.5 * (blob(x, y, 66, 58, 6) + blob(x, y, 94, 58, 6) + blob(x, y, 80, 90, 9));
      for (const [fx, fy] of [[92, 34], [104, 78], [96, 88]]) if ((x - fx) ** 2 + (y - fy) ** 2 < 9) light[i] += 0.3;
      marks[i] = packMarks(0, Math.max(blob(x, y, 66, 58, 10), blob(x, y, 94, 58, 10), blob(x, y, 80, 90, 13)));
    } else if (y > 104 && Math.abs(x - 80) < 26 + (y - 104) * 1.4) {
      mask[i] = 255; light[i] = 0.92 - 0.12 * Math.sin(x / 7); marks[i] = packMarks(1, 0);
    }
  }
  const spot = (x: number, y: number) => ({ x: x / W, y: y / W });
  return {
    photo: { width: W, height: W, light }, mask, marks, grid: { width: W, height: W }, frame: { x: 0.5, y: 0.5, size: 0.95 },
    faces: [{ eyes: [spot(66, 58), spot(94, 58)], nose: spot(80, 76), mouth: spot(80, 90), ears: [spot(48, 62), spot(112, 62)], middle: spot(80, 74), scale: 30 / W, score: 0.95 }],
    paint: PAINT_DEFAULTS, width: 24, cells: 300
  };
}
const made = (change: Partial<PaintSettings> = {}, width = 24) => { const p = photo(); return levelMap({ ...p, width, paint: { ...p.paint, ...change } }); };
const painted = (change: Partial<PaintSettings> = {}): ProjectSettings => { const s = applyStyle(START_SETTINGS, 'painted'); return { ...s, paint: { ...s.paint, ...change } }; };

describe('clean-up on a map of layer numbers', () => {
  it('drops small pieces and fills small holes the way a slow, plain version does', () => {
    const next = random(7);
    for (let t = 0; t < 120; t++) {
      const w = 5 + Math.floor(next() * 11), h = 5 + Math.floor(next() * 11), f = new Uint8Array(w * h).map(() => Math.floor(next() * 5));
      const least = 2 + next() * 11, weight = t % 2 ? new Float32Array(w * h).map(() => 1 + Math.floor(next() * 3)) : null, holes = t % 3 === 0;
      const top = Math.max(...f), value = holes ? f.map(v => top - v) : f, want = new Uint8Array(w * h);
      for (let k = 1; k <= top; k++) for (const g of groups(value.map(v => v >= k ? 1 : 0), w, h, holes)) {
        if (g.reduce((s, i) => s + (weight ? weight[i] : 1), 0) >= Math.fround(least)) for (const i of g) want[i] = Math.max(want[i], k);
      }
      expect([...dropSmall(f, w, h, least, weight, holes)]).toEqual([...(holes ? want.map(v => top - v) : want)]);
    }
  });

  it('keeps a large plain area whose size only just passes a limit that is not a whole number', () => {
    // 32-bit rounding once made "just enough" read as too little, and whole hats went missing.
    const w = 60, f = new Uint8Array(w * w).map((_, i) => i % w < 8 ? 0 : i % w < 30 ? 5 : 1);
    expect([...dropSmall(f, w, w, 176.714586764)]).toEqual([...f]);
  });

  it('takes out slivers thinner than asked and fills gaps a bit cannot enter', () => {
    const w = 40, f = new Uint8Array(w * w);
    for (let y = 5; y < 35; y++) for (let x = 5; x < 35; x++) f[y * w + x] = x === 20 ? 0 : 2;
    for (let x = 5; x < 35; x++) f[38 * w + x] = 3;
    const wide = dropThin(f, w, w, 2);
    expect(wide[38 * w + 20]).toBe(0);
    expect(wide[20 * w + 12]).toBe(2);
    expect(fillTight(f, w, w, 2)[20 * w + 20]).toBe(2);
  });

  it('rounds every layer at once exactly as it would round each alone', () => {
    const next = random(3), w = 48, h = 40, f = new Uint8Array(w * h);
    for (let i = 0; i < 14; i++) { const cx = next() * w, cy = next() * h, r = 3 + next() * 9; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) f[y * w + x]++; }
    const all = roundOff(f, w, h, 2.1), top = Math.max(...f), sum = new Uint8Array(w * h);
    for (let k = 1; k <= top; k++) roundOff(f.map(v => v >= k ? 1 : 0), w, h, 2.1).forEach((v, i) => { sum[i] += v; });
    expect(top).toBeGreaterThan(3);
    expect([...all]).toEqual([...sum]);
  });
});

describe('from a photo to plates', () => {
  const map = made(), stack = cutPlates(map), inside = (p: Piece, x: number, y: number) => pointInPolygon({ x, y }, p.outer) && !p.holes.some(q => pointInPolygon({ x, y }, q));

  it('makes the number of layers asked for, brightest on top, and holds the shirt low', () => {
    expect(map.layers).toBe(12);
    expect(stack.layers).toHaveLength(12);
    expect(stack.layers.every(l => l.length > 0)).toBe(true);
    const level = (x: number, y: number) => map.levels[Math.round((y / W - 0.5) / 0.95 * 300 + map.height / 2) * map.width + Math.round((x / W - 0.5) / 0.95 * 300 + map.width / 2)];
    // The lit cheek stands well above the shaded one, and an eye sits below the skin round it.
    expect(level(56, 70)).toBeGreaterThan(level(104, 66) + 4);
    expect(level(66, 58)).toBeLessThan(level(66, 70));
    // The shirt is the palest thing in the photo, and is kept to the lower layers all the same.
    expect(level(80, 130)).toBeLessThanOrEqual(Math.ceil(12 * PAINT_DEFAULTS.clothes) + 1);
    const free = cutPlates(made({ clothes: 1 }));
    expect(free.layers[10].reduce((s, p) => s + p.area, 0)).toBeGreaterThan(2 * stack.layers[10].reduce((s, p) => s + p.area, 0));
  });

  it('lays every plate wholly on the one below it', () => {
    let checked = 0;
    for (let y = 0.4; y < 24; y += 0.35) for (let x = 0.4; x < 24; x += 0.35) {
      const on = stack.layers.map(l => l.some(p => inside(p, x, y))), top = on.lastIndexOf(true);
      for (let k = 0; k < top; k++) {
        checked++;
        if (on[k]) continue;
        // Outlines are drawn to a few thousandths: only a point right on an edge may disagree.
        expect(stack.layers[k].some(p => [[0.01, 0], [-0.01, 0], [0, 0.01], [0, -0.01]].some(([dx, dy]) => inside(p, x + dx, y + dy)))).toBe(true);
      }
    }
    expect(checked).toBeGreaterThan(2000);
  });

  it('cuts plates to the board and keeps outlines one way round and holes the other', () => {
    for (const p of stack.layers.flat()) {
      expect(signedArea(p.outer)).toBeGreaterThan(0);
      for (const q of p.outer) expect(Math.hypot(q.x - 12, q.y - 12)).toBeLessThan(12.001);
      for (const hole of p.holes) { expect(signedArea(hole)).toBeLessThan(0); expect(pointInPolygon(hole[0], p.outer)).toBe(true); }
      expect(p.area).toBeCloseTo(area(p.outer) - p.holes.reduce((s, q) => s + area(q), 0), 6);
    }
    // Where the shoulders run off the photo they follow the rim itself, not a line a little inside it.
    expect(stack.layers[0][0].outer.filter(q => Math.hypot(q.x - 12, q.y - 12) > 11.995).length).toBeGreaterThan(10);
    const tall = cutPlates(made({ shape: 'tall' }));
    expect([tall.width, tall.height]).toEqual([24, 30]);
    expect(tall.board).toHaveLength(4);
    expect(Math.min(...tall.layers[0].flatMap(p => p.outer.map(q => q.y)))).toBeCloseTo(0, 3);
  });

  it('drops pieces under the size asked, but lets smaller ones stay round the eyes and mouth', () => {
    const least = Math.PI / 4 * 0.5 ** 2;
    for (const p of stack.layers.flat()) expect(p.area).toBeGreaterThan(least * 0.45 * 0.85);
    const fewer = cutPlates(made({ smallest: 1.5 }));
    expect(countStack(fewer).pieces).toBeLessThan(countStack(stack).pieces);
    expect(countStack(fewer).small).toBeLessThanOrEqual(countStack(stack).small);
  });

  it('counts what it cut: pieces, small ones, cut length, and what each layer shows', () => {
    const c = countStack(stack);
    expect(c.pieces).toBe(stack.layers.flat().length);
    expect(c.layers).toBe(12);
    // At least the board's own rim and the outline of layer 1.
    expect(c.cut).toBeGreaterThan(Math.PI * 24 + 40);
    expect(stack.shown.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 6);
    expect(stack.shown[0]).toBeGreaterThan(0.2);
  });

  it('gives the same plates for the same photo, and a coarse draft of much the same picture', () => {
    expect([...made().levels]).toEqual([...map.levels]);
    const p = photo(), draft = cutPlates(levelMap({ ...p, cells: 200 }));
    draft.shown.forEach((v, i) => expect(Math.abs(v - stack.shown[i])).toBeLessThan(0.05));
  });

  it('works with no cutout and no marks: the whole board is covered', () => {
    const p = photo(), whole = cutPlates(levelMap({ ...p, mask: null, marks: null, faces: [] }));
    expect(whole.shown[0]).toBeLessThan(0.002);
    expect(whole.layers[0]).toHaveLength(1);
    expect(whole.layers[0][0].area).toBeCloseTo(Math.PI * 144, 0);
  });

  it('shades what lies behind a plate on the side away from the lamp', () => {
    // Thick layers, so that even the lowest edge throws a shadow a few cells long.
    const s = shade(map, 0.5, { samples: 12 }), y = Math.round(map.height * 0.42), row = [...map.levels.subarray(y * map.width, (y + 1) * map.width)];
    const at = (x: number) => s.light[(y - map.margin + s.pad) * s.width + x - map.margin + s.pad];
    // Bare board beside the head: the lamp is up and to the left, so the shadow falls on the right.
    const left = row.findIndex(v => v > 0), right = row.length - 1 - [...row].reverse().findIndex(v => v > 0);
    expect(at(right + 2)).toBeLessThan(at(left - 2) - 40);
    expect(at(left - 40)).toBeGreaterThan(225);
  });
});

describe('reading a portrait', () => {
  const weights = (name: string) => halfFloats(new Uint8Array(readFileSync(new URL(`../../public/models/${name}.bin`, import.meta.url))));
  // The sample portrait, 128 pixels square, one byte a pixel.
  const grey = new Uint8Array(readFileSync(new URL('./fixtures/portrait-128.gray', import.meta.url)));
  const p = planesOf(Uint8ClampedArray.from({ length: 128 * 128 * 4 }, (_, i) => i % 4 === 3 ? 255 : grey[i >> 2]), 128, 128);
  const mask = cutPeople(weights('person'), p)!, faces = facesIn(weights('face'), p, mask);

  it('cuts the man and his hat out of the backdrop', () => {
    const at = (x: number, y: number) => mask[y * 128 + x] > 0;
    expect([at(58, 60), at(58, 18), at(60, 120), at(28, 34)]).toEqual([true, true, true, true]);
    expect([at(6, 10), at(120, 10), at(10, 70), at(116, 60)]).toEqual([false, false, false, false]);
  });

  it('finds his one face, eyes and mouth', () => {
    expect(faces).toHaveLength(1);
    const [f] = faces;
    expect(f.eyes[0].x).toBeCloseTo(0.367, 1);
    expect(f.eyes[1].x).toBeCloseTo(0.517, 1);
    expect(f.mouth.y).toBeGreaterThan(f.nose.y);
    expect(f.nose.y).toBeGreaterThan(f.eyes[0].y);
  });

  it('finds nobody in an empty picture', () => {
    const blank = planesOf(new Uint8ClampedArray(96 * 96 * 4).fill(200), 96, 96);
    expect(cutPeople(weights('person'), blank)).toBeNull();
    expect(facesIn(weights('face'), blank, null)).toEqual([]);
  });

  it('holds the clothes low, leaves the face free, and marks the eyes and mouth for fine detail', () => {
    const marks = autoMarks(p, mask, faces), at = (q: { x: number; y: number }) => marks[Math.round(q.y * 128) * 128 + Math.round(q.x * 128)];
    for (const spot of [faces[0].eyes[0], faces[0].eyes[1], faces[0].mouth]) { expect(at(spot) >> 4).toBeGreaterThan(12); expect(at(spot) & 15).toBe(0); }
    expect(at({ x: 0.2, y: 0.9 }) & 15).toBe(15);
    expect(at({ x: 0.45, y: 0.92 }) & 15).toBe(15);
    expect(at({ x: 0.05, y: 0.1 })).toBe(0);
    expect(autoMarks(p, mask, []).every(v => v === 0)).toBe(true);
  });

  it('frames head and shoulders, and never leaves the photo where nobody was found', () => {
    const size = { width: 128, height: 128 }, round = autoFrame(size, faces, mask, size, 'circle');
    // The face near the middle, the hat inside the top, the chin above the bottom third.
    expect(Math.abs(round.x - faces[0].middle.x)).toBeLessThan(0.08);
    expect(round.y - round.size / 2).toBeLessThan(0.02);
    expect(round.y + round.size / 2).toBeGreaterThan(faces[0].mouth.y + 0.2);
    const wide = { width: 300, height: 200 };
    expect(autoFrame(wide, [], null, wide, 'circle')).toEqual({ x: 0.5, y: 0.5, size: 200 / 300 });
    expect(autoFrame(wide, [], new Uint8Array(60000).fill(255), wide, 'tall').size).toBeCloseTo(160 / 300, 6);
  });

  it('tells a toned black and white print from a colour photo', () => {
    const toned = planesOf(Uint8ClampedArray.from({ length: 64 * 64 * 4 }, (_, i) => { const v = (i >> 2) % 64 * 3.4; return [v * 1.08, v, v * 0.86, 255][i % 4]; }), 64, 64);
    const coloured = planesOf(Uint8ClampedArray.from({ length: 64 * 64 * 4 }, (_, i) => { const x = (i >> 2) % 64, y = i >> 8; return [y < 32 ? 180 : 60, 110, y < 32 ? 60 : 180, 255][i % 4] + x * 0.3; }), 64, 64);
    expect(inColour(toned)).toBe(false);
    expect(inColour(coloured)).toBe(true);
    expect(lightOf(toned)[63]).toBeGreaterThan(lightOf(toned)[1]);
  });

  it('says so when a photo it is asked about has been let go', () => {
    expect(() => createBench().marks({ kind: 'marks', key: 'gone', mask: null })).toThrow(GONE);
  });
});

describe('paint', () => {
  it('mixes one colour a layer from the scheme, its own first and last', () => {
    for (const p of PALETTES) {
      const c = layerColours(p.ramp, 12);
      expect(c).toHaveLength(12);
      expect(c[0]).toBe(p.ramp[0]);
      expect(c[11]).toBe(p.ramp[p.ramp.length - 1]);
      // Dark to light all the way up, or the picture would not read.
      const bright = c.map(h => { const [r, g, b] = rgbOf(h); return 0.3 * r + 0.59 * g + 0.11 * b; });
      for (let i = 1; i < 12; i++) expect(bright[i]).toBeGreaterThan(bright[i - 1]);
    }
    expect(layerColours(['#000', '#fff'], 3)[1]).toMatch(/^#([0-9a-f]{2})\1\1$/);
    expect(layerColours([], 2)).toEqual(['#808080', '#808080']);
  });

  it('knows a built-in scheme from a mix of your own', () => {
    expect(paletteOf(PAINT_DEFAULTS)?.id).toBe('ember');
    expect(paletteOf({ ...PAINT_DEFAULTS, backer: '#123456' })).toBeNull();
  });
});

describe('painted portrait as a style', () => {
  it('opens thin, on a board at least two feet across, and is recognised by its settings', () => {
    const s = painted();
    expect(styleOf(s)).toBe('painted');
    expect(s).toMatchObject({ inputMode: 'relief', buildMode: 'terraced', materialThickness: 0.125, hollowEnabled: false });
    expect(s.relief.finishedWidth).toBe(24);
    expect(nominalCount(s)).toBe(12);
    expect(paintedDepth(s)).toBeCloseTo(1.5, 9);
    // Picked again, it leaves what has been changed since alone.
    const mine = { ...s, materialThickness: 0.1875, relief: { ...s.relief, finishedWidth: 16 } };
    expect(applyStyle(mine, 'painted')).toEqual(mine);
  });

  it('leaves no trace on the style picked after it', () => {
    // Coming by way of the face plaque, the other style of layers, must give the very same settings.
    // Two feet across from the start, since a painted portrait opens no smaller.
    const start = applyStyle({ ...START_SETTINGS, relief: { ...START_SETTINGS.relief, finishedWidth: 24 } }, 'lineart');
    for (const { id } of STYLES) {
      if (id === 'painted') continue;
      const after = applyStyle(applyStyle(start, 'painted'), id), want = applyStyle(applyStyle(start, 'plaque'), id);
      expect(styleOf(after)).toBe(id);
      // A statue has no use for a relief's depth and leaves it as it finds it.
      expect(after).toEqual(id === 'statue' ? { ...want, relief: { ...want.relief, depth: after.relief.depth } } : want);
    }
    expect(STYLES.find(s => s.id === 'painted')?.apart).toBe(true);
  });

  it('opens projects saved before it existed, and keeps its own settings', () => {
    const { paint: _paint, relief: { layering: _layering, ...relief }, ...rest } = START_SETTINGS, old = mergeSettings({ ...rest, relief } as unknown as Partial<ProjectSettings>);
    expect(old).toEqual(START_SETTINGS);
    expect(styleOf(old)).toBe('lineart');
    const mine = painted({ layers: 9, frame: { x: 0.4, y: 0.5, size: 0.7 }, ramp: ['#111111', '#eeeeee'] });
    expect(mergeSettings(JSON.parse(JSON.stringify(mine)))).toEqual(mine);
    expect(mergeSettings({ paint: { ramp: [] } } as unknown as Partial<ProjectSettings>).paint.ramp).toEqual(DEFAULT_SETTINGS.paint.ramp);
  });

  it('saves the marks with the cutout, in a project and in the tray', () => {
    const base = { source: 'luminance' as const, width: 6, height: 4, values: new Float32Array(24).fill(0.5) }, mask = new Uint8Array(24).fill(255), marks = new Uint8Array(24).map((_, i) => packMarks(i / 23, 1 - i / 23));
    expect([...decodeRelief(encodeRelief(base, mask, marks)).marks!]).toEqual([...marks]);
    expect(decodeRelief(encodeRelief(base, mask)).marks).toBeNull();
    const picture = { id: 'a', name: 'a', position: null, dataUrl: 'data:', mimeType: 'image/jpeg', width: 6, height: 4, depth: null, mask, maskFrom: 'tool' as const, marks, frame: { x: 0.5, y: 0.4, size: 0.8 }, state: 'new' as const, addedAt: 1 };
    expect(unpackPicture(packPicture(picture))).toMatchObject({ marks, frame: picture.frame });
    expect(unpackPicture({ ...packPicture(picture), marks: new Uint8Array(5) }).marks).toBeNull();
  });

  it('takes a portrait in whole, plain backdrop or not, and its transparency as the cutout', () => {
    const w = 40, data = new Uint8ClampedArray(w * w * 4).fill(255);
    for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) data.fill(60, 4 * (y * w + x), 4 * (y * w + x) + 3);
    expect(keepWhole({ width: w, height: w, data }).parts).toEqual([{ crop: { x0: 0, y0: 0, x1: 39, y1: 39 }, mask: null, position: null }]);
    for (let i = 0; i < w * w; i++) if (data[4 * i] === 255) data[4 * i + 3] = 0;
    const cut = keepWhole({ width: w, height: w, data }).parts[0];
    expect(cut.mask!.reduce((n, v) => n + (v ? 1 : 0), 0)).toBe(400);
  });
});

describe('planning and cutting a painted portrait', () => {
  const map = made(), plates = cutPlates(map), s = painted(), field = fieldFromPlates(map, plates);

  it('plans it off the plates: layers, pieces, the board, and a stack that fits', () => {
    const plan = estimatePlan(s, field), c = countStack(plates);
    expect(plan).toMatchObject({ basis: 'source', mode: 'terraced', pieces: 12, extraParts: 1, fitsSheet: true, cuts: { pieces: c.pieces, small: c.small } });
    expect(plan.size).toEqual({ width: 24, height: 24, depth: 13 * 0.125 });
    expect(piecesText(plan)).toBe(`12 layers, ${c.pieces} pieces`);
    expect(plan.largest!.long).toBeCloseTo(24, 6);
    // Half as wide is a quarter of the wood.
    expect(estimatePlan({ ...s, relief: { ...s.relief, finishedWidth: 12 } }, field).weightLb).toBeCloseTo(plan.weightLb / 4, 3);
    expect(estimatePlan(s, { ...field, typical: 'sample' }).basis).toBe('typical');
    if (c.small) expect(planNotes(plan, s, field).some(n => /smaller than a dime/.test(n.text))).toBe(true);
    // Side on, the stack is as deep as its highest layer.
    expect(sectionProfile(s, field)!.depthIn).toBeCloseTo(1.5, 6);
  });

  it('has a plain head and shoulders of the right size to show until a photo is read', () => {
    for (const shape of ['circle', 'square', 'tall'] as const) for (const layers of [5, 12, 20]) {
      const want = painted({ shape, layers }), out = standIn(want.paint, 24, 0.125), plan = estimatePlan(want, fieldFromPlates(out.map, out.stack, 'plain'));
      expect(out.stack.layers.map(l => l.length > 0)).toEqual(new Array(layers).fill(true));
      expect(plan).toMatchObject({ basis: 'typical', pieces: layers, size: { width: 24, height: shape === 'tall' ? 30 : 24 }, fitsSheet: true });
      // Its pieces are nobody's, so they are not counted. With no field at all the numbers are the same.
      expect(piecesText(plan)).toBe(`${layers} layers`);
      expect(estimatePlan(want, sampleField())).toEqual(plan);
    }
  });

  it('cuts exactly those plates and a board, glued and not pinned', async () => {
    const result = await buildResult({ settings: s, mesh: null, reliefBase: null, mask: null, plates }), parts = result.layers.flatMap(l => l.parts), slices = parts.filter(p => p.role !== 'backer');
    expect(slices).toHaveLength(plates.layers.flat().length);
    expect(slices.map(p => area(p.outer)).sort((a, b) => a - b)).toEqual(plates.layers.flat().map(p => area(p.outer)).sort((a, b) => a - b));
    expect(parts.filter(p => p.role === 'backer').map(p => bounds(p.outer).width)).toEqual([expect.closeTo(24, 3)]);
    expect(parts.every(p => p.dowels.length === 0 && p.hollowCuts.length === 0)).toBe(true);
    expect(new Set(parts.map(p => p.id)).size).toBe(parts.length);
    expect(result.painted).toEqual({ colours: layerColours(s.paint.ramp, 12), backer: s.paint.backer, pieces: slices.length });
    // Every part is on a sheet, once.
    expect(result.sheets.flatMap(x => x.placements.map(p => p.partId)).sort()).toEqual(parts.map(p => p.id).sort());
    // A number only goes where the next layer hides it, so nothing in the top layer has one.
    expect(result.layers[11].parts.every(p => p.etch?.omitted)).toBe(true);
    const plan = actualPlan(result, s), guess = estimatePlan(s, field);
    expect(plan.size.width).toBeCloseTo(24, 3);
    expect(plan.size.depth).toBeCloseTo(1.625, 9);
    expect(plan.weightLb).toBeCloseTo(guess.weightLb, 6);
    expect(plan.cuts!.pieces).toBe(guess.cuts!.pieces);
    expect(result.sheets.length).toBeGreaterThanOrEqual(guess.sheets.low);
    expect(result.sheets.length).toBeLessThanOrEqual(guess.sheets.high);
    const list = buildChecklist(result, s).map(i => i.text).join('\n');
    expect(list).toContain(s.paint.backer);
    expect(list).not.toMatch(/\bpin/i);
    expect(sheetToDxf(result.sheets[0], parts, s)).toContain('OUTER_CUT');
  });

  it('letters a layer of more than twenty-six pieces without running out', async () => {
    const dot = (i: number): Piece => { const x = 2 + (i % 8) * 2.4, y = 3 + Math.floor(i / 8) * 2.4, outer = [{ x, y }, { x: x + 1, y }, { x: x + 1, y: y + 1 }, { x, y: y + 1 }]; return { outer, holes: [], area: 1 }; };
    const many = { ...plates, layers: [plates.layers[0], Array.from({ length: 60 }, (_, i) => dot(i))] };
    const result = await buildResult({ settings: painted({ layers: 2 }), mesh: null, reliefBase: null, mask: null, plates: many }), labels = result.layers[1].parts.map(p => p.label);
    expect([labels[0], labels[25], labels[26], labels[27], labels[52]]).toEqual(['2A', '2Z', '2AA', '2AB', '2BA']);
    expect(new Set(labels).size).toBe(60);
  });

  it('asks for a photo when there is none to cut', async () => {
    await expect(buildResult({ settings: s, mesh: null, reliefBase: null, mask: null })).rejects.toThrow('Add a photo');
  });
});
