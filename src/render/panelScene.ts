import * as THREE from 'three';
import type { ProjectSettings } from '../types';
import { panelBorder, slabFillFor, slabLayout } from '../relief/slabs';

/** One fin, as the slicer would cut it: where it stands and how far its front stands off its back. */
export interface FinStrip {
  /** Near face along the stack, in inches from the panel's left (fins up) or bottom (fins across). */
  at: number;
  /** Points along the fin, in inches from its start (bottom or left end). */
  along: Float32Array;
  /** How far the front stands off the back edge at each point, in inches. */
  depth: Float32Array;
}

/** A panel of fins reduced to what a picture of it needs. All sizes in inches. */
export interface PanelShape {
  vertical: boolean;
  /** The panel's width and height, as far as the heightmap covers. */
  width: number;
  height: number;
  thickness: number;
  fins: FinStrip[];
  /** The board the fins stand on: a slotted backer, or none for fins on rods. */
  backer: { thickness: number; across0: number; across1: number; along0: number; along1: number } | null;
  deepest: number;
}

/**
 * Lay the fins out exactly as the slicer does (same count, spacing and border) and read each
 * fin's front from the heightmap: the closest point across its thickness, as a band of pixels is
 * cut. `maxAlong` caps the points per fin for quick previews.
 */
export function panelShape(settings: ProjectSettings, map: { width: number; height: number; values: ArrayLike<number> }, maxAlong = 480): PanelShape {
  const r = settings.relief;
  const t = settings.materialThickness;
  const vertical = settings.wallArt.slabDirection === 'vertical';
  const { width: W, height: H, values } = map;
  const cell = r.finishedWidth / Math.max(1, W - 1);
  const panelW = (W - 1) * cell, panelH = (H - 1) * cell;
  const stackSpan = vertical ? panelW : panelH;
  const layout = slabLayout(stackSpan, t, Math.max(0, settings.wallArt.slabGap), slabFillFor(settings), panelBorder(settings));
  const thr = r.backgroundThreshold;
  const reliefDepth = r.depth, baseDepth = Math.min(r.baseDepth, reliefDepth);
  const depthOf = (v: number) => baseDepth + Math.max(0, Math.min(1, (v - thr) / Math.max(1e-6, 1 - thr))) * (reliefDepth - baseDepth);
  const lines = vertical ? W : H, samples = vertical ? H : W;
  const step = Math.max(1, Math.ceil(samples / Math.max(8, maxAlong)));
  const fins: FinStrip[] = [];
  let deepest = 0;
  for (let i = 0; i < layout.count; i++) {
    const a0 = layout.start + i * layout.pitch, a1 = a0 + t;
    let l0 = Math.ceil(a0 / cell - 1e-9), l1 = Math.floor(a1 / cell + 1e-9);
    if (l1 < l0) l0 = l1 = Math.round((a0 + a1) / 2 / cell);
    l0 = Math.max(0, Math.min(lines - 1, l0)); l1 = Math.max(0, Math.min(lines - 1, l1));
    const count = Math.ceil(samples / step) + (((samples - 1) % step) ? 1 : 0);
    const along = new Float32Array(count), depth = new Float32Array(count);
    let k = 0;
    const put = (s: number) => {
      let best = 0;
      for (let l = l0; l <= l1; l++) {
        // Fins up count columns from the left; fins across count rows from the bottom (row 0 is the top).
        const idx = vertical ? (H - 1 - s) * W + l : (H - 1 - l) * W + s;
        const v = values[idx];
        if (v >= thr) best = Math.max(best, depthOf(v));
      }
      along[k] = s * cell; depth[k] = best; k++;
      if (best > deepest) deepest = best;
    };
    for (let s = 0; s < samples; s += step) put(s);
    if ((samples - 1) % step) put(samples - 1);
    fins.push({ at: a0, along: along.subarray(0, k), depth: depth.subarray(0, k) });
  }
  const slotted = settings.wallArt.mount === 'slots' && fins.length > 0;
  const length = vertical ? panelH : panelW;
  return {
    vertical, width: panelW, height: panelH, thickness: t, fins, deepest,
    backer: slotted ? { thickness: t, across0: 0, across1: stackSpan, along0: Math.min(0.125, length / 4), along1: Math.max(length - 0.125, length * 0.75) } : null
  };
}

/** Faces of the fins in two groups: 0 for the broad sides, 1 for the cut edges (front and ends). */
export interface PanelGeometry {
  fins: THREE.BufferGeometry;
  backer: THREE.BufferGeometry | null;
  /** The whole piece, wall to front: x across, y up, z out from the wall. */
  bounds: THREE.Box3;
}

/**
 * Triangles for every fin standing on its backer. World axes: x to the right, y up, z out of the
 * wall; the panel's lower left corner on the wall is the origin. Each fin's broad sides and cut
 * edges are separate groups so they can be finished differently (plywood shows its plies on the
 * cut edge). The back of a fin sits against the board, so it is left open.
 */
export function panelGeometry(shape: PanelShape): PanelGeometry {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [];
  const sides: number[] = [], edges: number[] = [];
  const z0 = shape.backer ? shape.backer.thickness : 0;
  const t = shape.thickness;
  // Fin space (stack, along, out) to world space.
  const world = (s: number, a: number, z: number): [number, number, number] => shape.vertical ? [s, a, z] : [a, s, z];
  const v3 = (p: [number, number, number]) => new THREE.Vector3(p[0], p[1], p[2]);
  let vertex = 0;
  const quad = (list: number[], p: [number, number, number][], n: [number, number, number][], uvs: [number, number][]) => {
    // Wind each pair of triangles to face the way its normal points, whichever way it was listed.
    const a = v3(p[0]), b = v3(p[1]), c = v3(p[2]);
    const face = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    const want = v3(n[0]).add(v3(n[1])).add(v3(n[2])).add(v3(n[3]));
    const order = face.dot(want) >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
    for (const k of order) {
      pos.push(...p[k]); nor.push(...n[k]); uv.push(...uvs[k]);
      list.push(vertex++);
    }
  };
  const dir = (s: number, a: number, z: number): [number, number, number] => {
    const v = world(s, a, z);
    const len = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / len, v[1] / len, v[2] / len];
  };
  let length = 0;
  for (const fin of shape.fins) length = Math.max(length, fin.along[fin.along.length - 1] ?? 0);
  for (const fin of shape.fins) {
    const s0 = fin.at, s1 = fin.at + t, n = fin.along.length;
    if (n < 2) continue;
    // Smooth normals along the front edge, from the slope on either side of each point.
    const front: [number, number, number][] = [];
    for (let k = 0; k < n; k++) {
      const ka = Math.max(0, k - 1), kb = Math.min(n - 1, k + 1);
      const slope = (fin.depth[kb] - fin.depth[ka]) / Math.max(1e-6, fin.along[kb] - fin.along[ka]);
      front.push(dir(0, -slope, 1));
    }
    for (let k = 0; k < n - 1; k++) {
      const a = fin.along[k], b = fin.along[k + 1], da = z0 + fin.depth[k], db = z0 + fin.depth[k + 1];
      const va = a / Math.max(1e-6, length), vb = b / Math.max(1e-6, length);
      // Broad sides, one each way across the stack.
      for (const [s, sign] of [[s0, -1], [s1, 1]] as const) {
        const nn = dir(sign, 0, 0);
        quad(sides, [world(s, a, z0), world(s, b, z0), world(s, b, db), world(s, a, da)], [nn, nn, nn, nn],
          [[va, 0], [vb, 0], [vb, (db - z0) / 6], [va, (da - z0) / 6]]);
      }
      // The cut front edge, running the length of the fin.
      quad(edges, [world(s0, a, da), world(s1, a, da), world(s1, b, db), world(s0, b, db)], [front[k], front[k], front[k + 1], front[k + 1]],
        [[0, va], [1, va], [1, vb], [0, vb]]);
    }
    // The two ends.
    for (const [k, sign] of [[0, -1], [n - 1, 1]] as const) {
      const a = fin.along[k], d = z0 + fin.depth[k], nn = dir(0, sign, 0);
      quad(edges, [world(s0, a, z0), world(s1, a, z0), world(s1, a, d), world(s0, a, d)], [nn, nn, nn, nn], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    }
  }
  const fins = new THREE.BufferGeometry();
  fins.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  fins.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  fins.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  fins.setIndex([...sides, ...edges]);
  fins.addGroup(0, sides.length, 0);
  fins.addGroup(sides.length, edges.length, 1);
  const bounds = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(shape.width, shape.height, z0 + shape.deepest));
  let backer: THREE.BufferGeometry | null = null;
  if (shape.backer) {
    const b = shape.backer;
    const [x0, y0] = world(b.across0, b.along0, 0), [x1, y1] = world(b.across1, b.along1, 0);
    backer = new THREE.BoxGeometry(Math.abs(x1 - x0), Math.abs(y1 - y0), b.thickness);
    backer.translate((x0 + x1) / 2, (y0 + y1) / 2, b.thickness / 2);
    bounds.expandByPoint(new THREE.Vector3(Math.min(x0, x1), Math.min(y0, y1), 0)).expandByPoint(new THREE.Vector3(Math.max(x0, x1), Math.max(y0, y1), b.thickness));
  }
  return { fins, backer, bounds };
}
