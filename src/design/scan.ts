import * as THREE from 'three';
import type { ReliefBase } from '../types';
import { fieldFromMeshMatrix } from '../plan/field';
import { fillHoles, keepLargestRegion } from '../relief/heightmap';

/**
 * A 3D scan seen from one side, turned into what a picture in the tray carries: depth (1 at the
 * closest point) and a cutout on a grid. The depth is measured, not guessed, so a face keeps the
 * real proportion of its nose to its cheeks.
 */
export interface ScanView {
  width: number;
  height: number;
  depth: ReliefBase;
  mask: Uint8Array;
  /** Distance behind the closest point, in grid cells, for shading the preview. */
  behind: Float32Array;
}

/** Empty grid around the subject, as a share of its longer side, so it never reads as cropped. */
const MARGIN = 0.05;

/**
 * Rasterise the scan as seen through `rotation` (model to view: x right, y up, z toward the
 * viewer). Separate specks are dropped and enclosed holes filled, the way a cutout is cleaned up.
 */
export function scanView(geometry: THREE.BufferGeometry, rotation: THREE.Matrix4, maxCells = 400): ScanView | null {
  const inner = Math.max(16, Math.round(maxCells * (1 - 2 * MARGIN)));
  const field = fieldFromMeshMatrix(geometry, rotation, 'wall', inner);
  if (!field) return null;
  const pad = Math.max(2, Math.round(Math.max(field.cols, field.rows) * MARGIN));
  const width = field.cols + 2 * pad, height = field.rows + 2 * pad;
  let mask: Uint8Array = new Uint8Array(width * height);
  const behind = new Float32Array(width * height);
  for (let y = 0; y < field.rows; y++) for (let x = 0; x < field.cols; x++) {
    const k = y * field.cols + x, o = (y + pad) * width + x + pad;
    if (field.inside[k]) { mask[o] = 255; behind[o] = field.behind[k]; }
  }
  const raw = mask;
  mask = fillHoles(keepLargestRegion(mask, width, height), width, height);
  // Cells the cleanup added (holes inside the outline) take their depth from the cells around them.
  let todo: number[] = [];
  for (let i = 0; i < mask.length; i++) if (mask[i] && !raw[i]) todo.push(i);
  const known = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) known[i] = mask[i] && raw[i] ? 1 : 0;
  for (let pass = 0; todo.length && pass < 400; pass++) {
    const next: number[] = [], filled: [number, number][] = [];
    for (const i of todo) {
      const x = i % width, y = (i - x) / width;
      let sum = 0, n = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx;
        if (known[j]) { sum += behind[j]; n++; }
      }
      if (n) filled.push([i, sum / n]); else next.push(i);
    }
    for (const [i, v] of filled) { behind[i] = v; known[i] = 1; }
    if (!filled.length) break;
    todo = next;
  }
  for (let i = 0; i < mask.length; i++) if (!mask[i]) behind[i] = 0;
  let deepest = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] && behind[i] > deepest) deepest = behind[i];
  const values = new Float32Array(width * height);
  for (let i = 0; i < values.length; i++) values[i] = mask[i] ? 1 - behind[i] / Math.max(1e-6, deepest) : 0;
  return { width, height, depth: { source: 'depth', width, height, values }, mask, behind };
}

/**
 * The view drawn as matte gray clay on white, lit from the upper left: what goes in the tray as
 * the picture, so a scan looks like the sculptures ChatGPT is asked for.
 */
export function shadeScan(view: Pick<ScanView, 'width' | 'height' | 'mask' | 'behind'>): Uint8ClampedArray {
  const { width, height, mask, behind } = view;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const light = new THREE.Vector3(-0.5, 0.62, 0.8).normalize();
  const z = (x: number, y: number) => {
    const cx = Math.max(0, Math.min(width - 1, x)), cy = Math.max(0, Math.min(height - 1, y));
    const k = cy * width + cx;
    return mask[k] ? -behind[k] : NaN;
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, o = i * 4;
    if (!mask[i]) { rgba[o] = rgba[o + 1] = rgba[o + 2] = 255; rgba[o + 3] = 255; continue; }
    const here = -behind[i];
    const pick = (v: number) => Number.isNaN(v) ? here : v;
    const dzdx = (pick(z(x + 1, y)) - pick(z(x - 1, y))) / 2;
    const dzdy = (pick(z(x, y + 1)) - pick(z(x, y - 1))) / 2;
    // Image rows run down the page; up is the other way.
    const n = new THREE.Vector3(-dzdx, dzdy, 1).normalize();
    const shade = 0.28 + 0.72 * Math.max(0, n.dot(light));
    rgba[o] = Math.round(176 * shade + 30);
    rgba[o + 1] = Math.round(174 * shade + 30);
    rgba[o + 2] = Math.round(168 * shade + 30);
    rgba[o + 3] = 255;
  }
  return rgba;
}

/** The camera's turn as a model-to-view rotation: what the scan view rasterises through. */
export function viewRotation(camera: THREE.Camera, model: THREE.Object3D): THREE.Matrix4 {
  camera.updateMatrixWorld(true);
  model.updateMatrixWorld(true);
  const toView = new THREE.Matrix4().copy(camera.matrixWorldInverse).multiply(model.matrixWorld);
  // Keep only the rotation: scale and position do not change what is in front of what.
  const q = new THREE.Quaternion();
  toView.decompose(new THREE.Vector3(), q, new THREE.Vector3());
  return new THREE.Matrix4().makeRotationFromQuaternion(q);
}
