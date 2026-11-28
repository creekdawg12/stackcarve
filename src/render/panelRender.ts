import * as THREE from 'three';
import { useEffect, useState } from 'react';
import type { MaterialId, ProjectSettings, ReliefBase } from '../types';
import { composeHeightmap, panelBase } from '../relief/heightmap';
import { panelGeometry, panelShape } from './panelScene';

/**
 * Pictures of a panel of fins as it will hang: real fins with their real spacing, standing on the
 * backer against a wall, lit from the upper left so the light rakes across them and every fin
 * throws a soft shadow on its neighbour. One WebGL context draws them all, one at a time.
 */

/** Sheet colours in sRGB, matching the flat previews. */
const WOOD: Record<MaterialId, [number, number, number]> = {
  mdf: [190, 152, 104],
  birch: [224, 199, 156],
  plywood: [212, 176, 122],
  hardboard: [128, 92, 62]
};
const WALL = 0xebe6dd;

export type PanelAngle = 'left' | 'front';

export interface PanelView {
  /** Pixels. */
  width: number;
  height: number;
  angle: PanelAngle;
}

let shared: { renderer: THREE.WebGLRenderer; canvas: HTMLCanvasElement } | null | undefined;

function context() {
  if (shared !== undefined) return shared;
  try {
    if (typeof document === 'undefined') return (shared = null);
    const canvas = document.createElement('canvas');
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: 'low-power' });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setPixelRatio(1);
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); shared = undefined; materials.clear(); });
    shared = { renderer, canvas };
  } catch {
    shared = null;
  }
  return shared;
}

const srgb = (rgb: [number, number, number], k = 1) => new THREE.Color().setRGB(Math.min(1, rgb[0] * k / 255), Math.min(1, rgb[1] * k / 255), Math.min(1, rgb[2] * k / 255), THREE.SRGBColorSpace);

/** Plies on a cut plywood edge: pale veneers with darker glue lines, across the thickness. */
function plyTexture(material: MaterialId, thickness: number) {
  const plies = Math.max(3, Math.round(thickness / (material === 'birch' ? 0.055 : 0.11)) | 1);
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 8;
  const ctx = canvas.getContext('2d')!;
  const [r, g, b] = WOOD[material];
  for (let x = 0; x < canvas.width; x++) {
    const at = (x / canvas.width) * plies, ply = Math.floor(at), f = at - ply;
    // Alternate plies run the grain the other way and catch the light differently.
    const tone = (ply % 2 ? 0.9 : 1.02) * (f < 0.07 || f > 0.93 ? 0.72 : 1);
    ctx.fillStyle = `rgb(${Math.round(r * tone)},${Math.round(g * tone)},${Math.round(b * tone)})`;
    ctx.fillRect(x, 0, 1, canvas.height);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Faint grain along the length of a veneered face. */
function grainTexture(material: MaterialId) {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const [r, g, b] = WOOD[material];
  let seed = 7;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const phase = Array.from({ length: 6 }, () => rand() * Math.PI * 2);
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x += 2) {
      const wave = Math.sin(y * 0.42 + Math.sin(x * 0.012 + phase[0]) * 2.4 + phase[1]) * 0.5 + Math.sin(y * 1.3 + x * 0.004 + phase[2]) * 0.25;
      const tone = 0.97 + 0.045 * wave;
      ctx.fillStyle = `rgb(${Math.round(r * tone)},${Math.round(g * tone)},${Math.round(b * tone)})`;
      ctx.fillRect(x, y, 2, 1);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

const materials = new Map<string, { face: THREE.Material; edge: THREE.Material; backer: THREE.Material; wall: THREE.Material }>();

function materialsFor(material: MaterialId, thickness: number) {
  const key = `${material}:${thickness}`;
  let set = materials.get(key);
  if (set) return set;
  const wood = WOOD[material] ?? WOOD.mdf;
  const veneer = material === 'birch' || material === 'plywood';
  const face = new THREE.MeshStandardMaterial({ color: veneer ? 0xffffff : srgb(wood), map: veneer ? grainTexture(material) : null, roughness: 0.78, metalness: 0 });
  // A plywood edge shows its plies; MDF and hardboard edges cut a shade darker than the face.
  const edge = new THREE.MeshStandardMaterial({ color: veneer ? 0xffffff : srgb(wood, 0.88), map: veneer ? plyTexture(material, thickness) : null, roughness: 0.86, metalness: 0 });
  const backer = new THREE.MeshStandardMaterial({ color: srgb(wood, 0.92), roughness: 0.82, metalness: 0 });
  const wall = new THREE.MeshStandardMaterial({ color: WALL, roughness: 0.95, metalness: 0 });
  set = { face, edge, backer, wall };
  materials.set(key, set);
  return set;
}

/** Camera distance that fits every corner of the box on screen, with a margin all round. */
function frame(camera: THREE.PerspectiveCamera, box: THREE.Box3, dir: THREE.Vector3, margin: number) {
  const centre = box.getCenter(new THREE.Vector3());
  const up = new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(up, dir).normalize();
  const trueUp = new THREE.Vector3().crossVectors(dir, right).normalize();
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), tanH = tanV * camera.aspect;
  let distance = 0;
  for (let i = 0; i < 8; i++) {
    const corner = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(centre);
    const toward = corner.dot(dir);
    distance = Math.max(distance, Math.abs(corner.dot(right)) / (margin * tanH) + toward, Math.abs(corner.dot(trueUp)) / (margin * tanV) + toward);
  }
  camera.position.copy(centre).addScaledVector(dir, distance);
  camera.up.copy(up);
  camera.lookAt(centre);
  camera.near = Math.max(0.1, distance / 50);
  camera.far = distance * 4;
  camera.updateProjectionMatrix();
}

/**
 * Draw one panel and hand it back as a JPEG data URL, or null where WebGL is not available.
 * The heightmap is the one the slicer would cut, so the fins in the picture are the fins it cuts.
 */
export function renderPanel(settings: ProjectSettings, map: { width: number; height: number; values: ArrayLike<number> }, view: PanelView): string | null {
  const ctx = context();
  if (!ctx) return null;
  const { renderer, canvas } = ctx;
  const shape = panelShape(settings, map, view.width > 500 ? 420 : 150);
  if (!shape.fins.length) return null;
  const geometry = panelGeometry(shape);
  const mats = materialsFor(settings.plan.material, settings.materialThickness);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(WALL);

  const fins = new THREE.Mesh(geometry.fins, [mats.face, mats.edge]);
  fins.castShadow = true; fins.receiveShadow = true;
  scene.add(fins);
  let backer: THREE.Mesh | null = null;
  if (geometry.backer) {
    backer = new THREE.Mesh(geometry.backer, mats.backer);
    backer.castShadow = true; backer.receiveShadow = true;
    scene.add(backer);
  }
  const box = geometry.bounds;
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const span = Math.max(size.x, size.y);
  const wallGeometry = new THREE.PlaneGeometry(span * 14, span * 14);
  const wall = new THREE.Mesh(wallGeometry, mats.wall);
  wall.position.set(centre.x, centre.y, -0.01);
  wall.receiveShadow = true;
  scene.add(wall);

  scene.add(new THREE.HemisphereLight(0xfff7ec, 0xa89a88, 0.75));
  const key = new THREE.DirectionalLight(0xfff1de, 3.1);
  // High and to the left: it rakes down the fins, so a front edge that tips up catches the light
  // and one that tips down falls into shade, and the waves read across the whole panel.
  const toLight = new THREE.Vector3(-0.6, 1.0, 0.42).normalize();
  const radius = box.getBoundingSphere(new THREE.Sphere()).radius;
  key.position.copy(centre).addScaledVector(toLight, radius * 3);
  key.target.position.copy(centre);
  key.castShadow = true;
  const shadowSize = view.width > 500 ? 2048 : 1024;
  key.shadow.mapSize.set(shadowSize, shadowSize);
  const shade = key.shadow.camera;
  shade.left = -radius * 1.15; shade.right = radius * 1.15; shade.top = radius * 1.15; shade.bottom = -radius * 1.15;
  shade.near = radius * 0.5; shade.far = radius * 6;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = Math.max(0.01, radius / 600);
  key.shadow.radius = 3;
  scene.add(key, key.target);
  const fill = new THREE.DirectionalLight(0xe8eefc, 0.32);
  fill.position.copy(centre).add(new THREE.Vector3(radius * 2, radius * 0.4, radius * 2.5));
  scene.add(fill);

  const camera = new THREE.PerspectiveCamera(26, view.width / view.height, 0.1, 1000);
  const dir = view.angle === 'front' ? new THREE.Vector3(0, 0.04, 1).normalize() : new THREE.Vector3(-0.78, 0.24, 1).normalize();
  // Frame the panel and its front; the wall around it is the margin.
  frame(camera, box, dir, view.angle === 'front' ? 0.9 : 0.86);

  renderer.setSize(view.width, view.height, false);
  renderer.render(scene, camera);
  const url = canvas.toDataURL('image/jpeg', 0.88);
  geometry.fins.dispose();
  geometry.backer?.dispose();
  wallGeometry.dispose();
  key.shadow.map?.dispose();
  return url;
}

/* ---------- a queue and a cache, so a gallery of tiles draws one at a time and only once ---------- */

const cache = new Map<string, string>();
const CACHE_LIMIT = 80;
type Job = { key: string; priority: number; run: () => string | null; done: (url: string | null) => void };
const queue: Job[] = [];
let busy = false;

function pump() {
  if (busy || !queue.length) return;
  busy = true;
  queue.sort((a, b) => b.priority - a.priority);
  const job = queue.shift()!;
  // A tick between pictures keeps taps and scrolling responsive while a gallery fills in.
  setTimeout(() => {
    let url: string | null = null;
    try { url = job.run(); } catch { url = null; }
    if (url) {
      cache.set(job.key, url);
      if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
    }
    job.done(url);
    busy = false;
    pump();
  }, 0);
}

const baseIds = new WeakMap<object, number>();
let nextBase = 1;
const idOf = (o: object | null) => { if (!o) return 0; let id = baseIds.get(o); if (!id) { id = nextBase++; baseIds.set(o, id); } return id; };

/** Everything that changes how a panel looks, as one string. */
function keyFor(settings: ProjectSettings, subject: { base: ReliefBase; mask: Uint8Array | null } | null, cells: number, view: PanelView) {
  const r = settings.relief, w = settings.wallArt;
  return [
    r.field, r.wavePattern, r.waveCount, r.waveAngle, r.waveHeight, r.waveSeed, r.finishedWidth, r.panelHeight, r.depth, r.baseDepth,
    r.backgroundThreshold, r.subjectStep, r.subjectSize, r.subjectX, r.subjectY, r.invert, r.blackPoint, r.whitePoint, r.gamma, r.blurPx, r.depthFloor,
    settings.materialThickness, settings.plan.material, w.slabGap, w.slabDirection, w.mount,
    idOf(subject?.base ?? null), idOf(subject?.mask ?? null), cells, view.width, view.height, view.angle
  ].join('|');
}

export type PanelImage = { url: string | null; state: 'drawing' | 'ready' | 'unavailable' };

/**
 * A picture of the panel these settings make, drawn when there is time and kept for next time.
 * With a subject, it is placed on the panel just as the slicer will place it.
 */
export function usePanelImage(settings: ProjectSettings, subject: { base: ReliefBase; mask: Uint8Array | null } | null, view: PanelView, cells: number, priority = 0): PanelImage {
  const key = keyFor(settings, subject, cells, view);
  const [image, setImage] = useState<PanelImage>(() => {
    const hit = cache.get(key);
    return hit ? { url: hit, state: 'ready' } : { url: null, state: 'drawing' };
  });
  useEffect(() => {
    const hit = cache.get(key);
    if (hit) { setImage({ url: hit, state: 'ready' }); return; }
    if (context() === null) { setImage({ url: null, state: 'unavailable' }); return; }
    let live = true;
    // Keep showing the last picture until the new one is ready, so changes do not flash.
    setImage(prev => ({ url: prev.url, state: 'drawing' }));
    const job: Job = {
      key, priority,
      run: () => {
        if (!live) return null;
        const base = subject?.base ?? panelBase(settings.relief, cells);
        const map = composeHeightmap(base, { settings: settings.relief, mask: subject ? subject.mask : null, preview: false, panelCells: cells });
        return renderPanel(settings, map, view);
      },
      done: url => { if (live) setImage(url ? { url, state: 'ready' } : { url: null, state: 'unavailable' }); }
    };
    queue.push(job);
    pump();
    return () => {
      live = false;
      const at = queue.indexOf(job);
      if (at >= 0) queue.splice(at, 1);
    };
    // The key holds everything the picture depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return image;
}
