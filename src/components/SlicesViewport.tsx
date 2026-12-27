import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { useStore } from '../store';
import { EmptyStage } from './EmptyStage';
import type { MaterialId, Part2D, PipelineResult, Polyline } from '../types';
import { rodEndAllowance } from '../engine/rods';

function toPath(poly: Polyline) {
  const path = new THREE.Path();
  poly.forEach((p, i) => i ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y));
  path.closePath();
  return path;
}
function shapeForPart(part: Part2D) {
  const shape = new THREE.Shape();
  part.outer.forEach((p, i) => i ? shape.lineTo(p.x, p.y) : shape.moveTo(p.x, p.y));
  shape.closePath();
  for (const h of [...part.structuralHoles, ...part.hollowCuts]) shape.holes.push(toPath(h));
  for (const d of part.dowels) {
    const hole = new THREE.Path(); hole.absarc(d.x, d.y, d.diameter / 2, 0, Math.PI * 2, true); shape.holes.push(hole);
  }
  return shape;
}

/** How the pieces are shown: as the raw sheet, painted one colour, or a painted portrait in its own colours. */
export type Finish = 'paint' | 'wood' | 'white' | 'black';
const FINISHES: { id: Finish; label: string }[] = [{ id: 'paint', label: 'Painted' }, { id: 'wood', label: 'Wood' }, { id: 'white', label: 'White' }, { id: 'black', label: 'Black' }];
const FINISH_KEY = 'stackcarve.finish';
function savedFinish(): Finish {
  try { const saved = localStorage.getItem(FINISH_KEY); return saved === 'white' || saved === 'black' ? saved : 'wood'; } catch { return 'wood'; }
}
/** Sheet goods as they look freshly cut, matching the plan sheet's drawings. */
const STOCK_COLOR: Record<MaterialId, number> = { mdf: 0xc4a070, birch: 0xdec598, plywood: 0xd2b07a, hardboard: 0x926c4a };
/** Face colour, edge-line colour and line strength for a finish. */
function finishLook(finish: Finish, material: MaterialId): { face: number; line: number; lineOpacity: number; roughness: number } {
  if (finish === 'white') return { face: 0xeceae4, line: 0x3a3a3a, lineOpacity: .5, roughness: .85 };
  if (finish === 'black') return { face: 0x2c2d30, line: 0xb9bcc2, lineOpacity: .35, roughness: .7 };
  if (finish === 'paint') return { face: 0x808080, line: 0x000000, lineOpacity: .3, roughness: .8 };
  return { face: STOCK_COLOR[material] ?? STOCK_COLOR.mdf, line: 0x3b2a17, lineOpacity: .45, roughness: .74 };
}

const BACKER = new THREE.MeshStandardMaterial({ color: 0x8a6a45, roughness: .8 });
const SELECTED = new THREE.MeshStandardMaterial({ color: 0xf2ba62, emissive: 0x3c2100, roughness: .65 });
const PIN = new THREE.MeshStandardMaterial({ color: 0x6aa487, roughness: .5 });
const ROD = new THREE.MeshStandardMaterial({ color: 0x9fb4c4, roughness: .35, metalness: .6 });
const SLEEVE = new THREE.MeshStandardMaterial({ color: 0x4f5d68, roughness: .6 });
const NUT = new THREE.MeshStandardMaterial({ color: 0xc9d2d8, roughness: .3, metalness: .8 });
const WALL = new THREE.MeshStandardMaterial({ color: 0x2a3138, roughness: .95, side: THREE.DoubleSide });
/** Behind slabs the wall is drawn from the room side only, so turning the piece round shows its back and not a blank wall. */
const WALL_ROOM_SIDE = new THREE.MeshStandardMaterial({ color: 0x2a3138, roughness: .95, side: THREE.BackSide });

interface Built {
  group: THREE.Group;
  /** Objects whose position along the stack depends on the explode factor. */
  stacked: { obj: THREE.Object3D; layer: number; kind: 'slab' | 'pin' | 'rod' | 'sleeve' | 'nut' | 'backer' | 'wall'; from?: number; to?: number; base?: THREE.Vector3; pad?: number; padEnd?: number }[];
  clickable: THREE.Mesh[];
  byPart: Map<string, THREE.Mesh>;
  /** Shared by every slab, so a change of finish recolours them all without rebuilding. */
  slabMaterial: THREE.MeshStandardMaterial;
  /** Painted portraits: one colour per layer, and the board's. */
  paint: { layers: THREE.MeshStandardMaterial[]; board: THREE.MeshStandardMaterial } | null;
  lineMaterial: THREE.LineBasicMaterial;
  backY: number;
  t: number;
  vertical: boolean;
}

/** Build the scene once per result; explode and selection are applied afterwards without rebuilding. */
function buildScene(result: PipelineResult): Built {
  const mode = result.buildMode;
  const t = result.layers[0]?.thickness ?? 0.25;
  const vertical = mode === 'slabs' && result.slabDirection === 'vertical';
  const group = new THREE.Group();
  const stacked: Built['stacked'] = [];
  const clickable: THREE.Mesh[] = [];
  const byPart = new Map<string, THREE.Mesh>();
  const slices = result.layers.filter(l => l.parts.some(p => p.role !== 'backer'));
  const slabMaterial = new THREE.MeshStandardMaterial({ color: STOCK_COLOR.mdf, roughness: .74, metalness: .02 });
  const lineMaterial = new THREE.LineBasicMaterial({ color: 0x3b2a17, transparent: true, opacity: .45 });
  const coat = (hex: string) => new THREE.MeshStandardMaterial({ color: new THREE.Color(hex), roughness: .8 });
  const paint = result.painted ? { layers: result.painted.colours.map(coat), board: coat(result.painted.backer) } : null;
  let backY = Infinity;

  for (const layer of slices) for (const part of layer.parts) {
    if (part.role === 'backer') continue;
    for (const q of part.outer) backY = Math.min(backY, q.y);
    const geo = new THREE.ExtrudeGeometry(shapeForPart(part), { depth: layer.thickness, bevelEnabled: false, curveSegments: 16 });
    const m = new THREE.Mesh(geo, slabMaterial);
    m.userData.partId = part.id; m.userData.layerIndex = layer.index; m.castShadow = true; m.receiveShadow = true;
    // Every cut edge drawn as a fine line, so slabs standing apart read as separate plates.
    const lines = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), lineMaterial);
    lines.raycast = () => {};
    m.add(lines);
    group.add(m); clickable.push(m); byPart.set(part.id, m);
    stacked.push({ obj: m, layer: layer.index, kind: 'slab' });
    for (const d of part.dowels) {
      if (d.columnId.startsWith('R')) continue;
      const pin = new THREE.Mesh(new THREE.CylinderGeometry(d.diameter / 2, d.diameter / 2, layer.thickness * .92, 20), PIN);
      pin.rotation.x = Math.PI / 2;
      pin.position.set(d.x, d.y, 0);
      group.add(pin);
      stacked.push({ obj: pin, layer: layer.index, kind: 'pin', base: new THREE.Vector3(d.x, d.y, layer.thickness / 2) });
    }
  }
  for (const rod of result.rods) {
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(rod.holeDiameter * .42, rod.holeDiameter * .42, 1, 20), ROD);
    cyl.rotation.x = Math.PI / 2;
    group.add(cyl);
    // Rods through spaced slabs stand a little proud where they carry a nut, and stop flush where they are glued.
    const gap = Math.max(0, result.pitch - t);
    const proudOf = (end: 0 | 1) => {
      if (!rod.role) return 0;
      const kind = rod.ends?.[end] ?? 'nut';
      return kind === 'nut' ? rodEndAllowance(rod.holeDiameter) : kind === 'thin' ? Math.max(0, Math.min(rodEndAllowance(rod.holeDiameter), gap - 0.03)) : 0;
    };
    const nutRadius = rod.holeDiameter * .85;
    stacked.push({ obj: cyl, layer: rod.fromLayer, kind: 'rod', from: rod.fromLayer, to: rod.toLayer, base: new THREE.Vector3(rod.x, rod.y, 0), pad: proudOf(0), padEnd: proudOf(1) });
    if (rod.role) for (const end of [0, 1] as const) {
      const kind = rod.ends?.[end] ?? 'nut';
      if (kind === 'glued') continue;
      const nutHeight = kind === 'thin' ? .12 : .2;
      const nut = new THREE.Mesh(new THREE.CylinderGeometry(nutRadius, nutRadius, nutHeight, 6), NUT);
      nut.rotation.x = Math.PI / 2;
      group.add(nut);
      stacked.push({ obj: nut, layer: end ? rod.toLayer : rod.fromLayer, kind: 'nut', from: end, base: new THREE.Vector3(rod.x, rod.y, 0), pad: nutHeight / 2 });
    }
    if (rod.spacerLength > 0) for (let i = rod.fromLayer; i < rod.toLayer; i++) {
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(rod.holeDiameter * .75, rod.holeDiameter * .75, 1, 16), SLEEVE);
      sleeve.rotation.x = Math.PI / 2;
      group.add(sleeve);
      stacked.push({ obj: sleeve, layer: i, kind: 'sleeve', from: i, to: i + 1, base: new THREE.Vector3(rod.x, rod.y, 0) });
    }
  }
  // Tabs reach behind the flat back edge and into the backer, so the edge is that much nearer than the lowest point.
  if (result.slots && Number.isFinite(backY)) backY += result.slots.tabDepth;
  const backers = result.layers.flatMap(l => l.parts).filter(p => p.role === 'backer');
  if (mode === 'slabs' && backers.length && Number.isFinite(backY)) {
    for (const part of backers) {
      const geo = new THREE.ExtrudeGeometry(shapeForPart(part), { depth: t, bevelEnabled: false, curveSegments: 8 });
      const m = new THREE.Mesh(geo, BACKER);
      m.userData.partId = part.id; m.userData.layerIndex = part.layerIndex; m.userData.isBacker = true; m.receiveShadow = true; m.castShadow = true;
      group.add(m); clickable.push(m); byPart.set(part.id, m);
      stacked.push({ obj: m, layer: 0, kind: 'backer' });
    }
  }
  // Layers glued to a board: it lies flat under the first of them, one step further back.
  if (mode === 'terraced') for (const part of backers) {
    const m = new THREE.Mesh(new THREE.ExtrudeGeometry(shapeForPart(part), { depth: t, bevelEnabled: false, curveSegments: 8 }), BACKER);
    m.userData.partId = part.id; m.userData.layerIndex = part.layerIndex; m.userData.isBacker = true; m.receiveShadow = true; m.castShadow = true;
    group.add(m); clickable.push(m); byPart.set(part.id, m);
    stacked.push({ obj: m, layer: -1, kind: 'slab' });
  }
  if (mode !== 'statue') {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mode === 'slabs' ? WALL_ROOM_SIDE : WALL);
    wall.receiveShadow = true;
    group.add(wall);
    stacked.push({ obj: wall, layer: 0, kind: 'wall' });
  }
  if (mode === 'terraced') group.rotation.x = Math.PI / 2;
  if (vertical) group.rotation.y = -Math.PI / 2;
  return { group, stacked, clickable, byPart, slabMaterial, paint, lineMaterial, backY, t, vertical };
}

/** Place everything for the current explode factor. Geometry is reused; only transforms change. */
function layout(built: Built, result: PipelineResult, explode: number) {
  const { t, vertical, backY } = built;
  const pitchE = result.pitch * (1 + explode);
  const mode = result.buildMode;
  const slabBox = new THREE.Box3();
  for (const s of built.stacked) {
    if (s.kind === 'slab') { s.obj.position.set(0, 0, s.layer * pitchE); s.obj.updateMatrixWorld(); slabBox.expandByObject(s.obj); }
  }
  // Un-rotated local box of the slabs for wall and backer placement.
  const local = new THREE.Box3();
  for (const s of built.stacked) if (s.kind === 'slab') { const g = (s.obj as THREE.Mesh).geometry; g.computeBoundingBox(); const b = g.boundingBox!.clone().translate(s.obj.position); local.union(b); }
  const size = local.getSize(new THREE.Vector3());
  const center = local.getCenter(new THREE.Vector3());
  for (const s of built.stacked) {
    switch (s.kind) {
      case 'pin': s.obj.position.set(s.base!.x, s.base!.y, s.layer * pitchE + s.base!.z); break;
      case 'nut': {
        // from 0 = the end under the first slab, 1 = the end past the last.
        s.obj.position.set(s.base!.x, s.base!.y, s.from ? s.layer * pitchE + t + s.pad! : s.layer * pitchE - s.pad!);
        break;
      }
      case 'rod': {
        const z0 = s.from! * pitchE - (s.pad ?? 0), z1 = s.to! * pitchE + t + (s.padEnd ?? s.pad ?? 0);
        s.obj.scale.set(1, Math.max(0.01, z1 - z0), 1);
        s.obj.position.set(s.base!.x, s.base!.y, (z0 + z1) / 2);
        break;
      }
      case 'sleeve': {
        const g0 = s.from! * pitchE + t, g1 = s.to! * pitchE;
        s.obj.scale.set(1, Math.max(0.01, g1 - g0), 1);
        s.obj.position.set(s.base!.x, s.base!.y, (g0 + g1) / 2);
        break;
      }
      case 'backer': {
        // Backer drawing frame: horizontal (x across, y up) or vertical (x = -stack, y = up).
        // Rebuild its transform from scratch each time: stretch the stacking axis by the explode factor.
        const m = new THREE.Matrix4();
        const stretch = 1 + explode;
        if (vertical) {
          m.makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, -1, 0));
          m.multiply(new THREE.Matrix4().makeScale(stretch, 1, 1));
        } else {
          m.makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0));
          m.multiply(new THREE.Matrix4().makeScale(1, stretch, 1));
        }
        s.obj.matrixAutoUpdate = false;
        s.obj.matrix.copy(new THREE.Matrix4().makeTranslation(0, backY, 0).multiply(m));
        s.obj.updateMatrixWorld(true);
        break;
      }
      case 'wall': {
        const w = Math.max(size.x, size.y, size.z) * 1.6;
        s.obj.scale.set(w, w, 1);
        if (mode === 'terraced') { s.obj.rotation.set(0, 0, 0); s.obj.position.set(center.x, center.y, local.min.z - 0.02); }
        else {
          const hasBacker = built.stacked.some(b => b.kind === 'backer');
          s.obj.rotation.set(Math.PI / 2, 0, 0);
          s.obj.position.set(center.x, (Number.isFinite(backY) ? backY - (hasBacker ? t : 0) : local.min.y) - 0.02, center.z);
        }
        break;
      }
      default: break;
    }
  }
}

/** Pieces that already stand apart are shown as they will hang; touching ones open pulled apart. */
function asBuilt(result: PipelineResult | null): boolean {
  if (!result) return false;
  return !!result.slots || (result.buildMode === 'slabs' && result.pitch > (result.layers[0]?.thickness ?? 0) + 1e-6);
}

function viewHint(result: PipelineResult): string {
  const vertical = result.slabDirection === 'vertical';
  if (result.slots) return vertical ? 'Fins tap into the slotted backer, left to right.' : 'Fins tap into the slotted backer, bottom to top.';
  if (result.buildMode === 'slabs') {
    if (result.rods.some(r => r.role)) return `Slabs stand apart on ${result.rods.length} rods, ${vertical ? 'left to right' : 'bottom to top'}, with a spacer in every gap.`;
    return vertical ? 'Slabs stack left to right on two hidden rods.' : 'Slabs stack bottom to top on two hidden rods.';
  }
  if (result.painted) return 'Layer 1 is glued to the board and the rest step toward you.';
  return result.buildMode === 'terraced' ? 'Layer 1 sits on the wall and the rest step toward you.' : 'Layers stack bottom to top on the dowels.';
}

export function SlicesViewport() {
  const host = useRef<HTMLDivElement>(null);
  const { result, settings, selectedPartId, dispatch } = useStore();
  // Touching slabs open pulled apart a little so each one reads. Fins in a backer and slabs standing
  // apart on rods already show every piece, so they open as they will hang.
  const [explode, setExplode] = useState(() => asBuilt(result) ? 0 : .25);
  const painted = !!result?.painted;
  const [finish, setFinish] = useState<Finish>(() => painted ? 'paint' : savedFinish());
  // A painted portrait opens in its colours, and only it has them.
  useEffect(() => { setFinish(painted ? 'paint' : savedFinish()); }, [painted]);
  const scene = useRef<{ built: Built; camera: THREE.PerspectiveCamera; orbit: OrbitControls; fit: () => void } | null>(null);
  const explodeRef = useRef(explode);
  const slottedRef = useRef<boolean | null>(null);
  const material = settings.plan.material;

  // Scene lifetime: one per result.
  useEffect(() => {
    if (!host.current || !result) return;
    const el = host.current;
    const slotted = asBuilt(result);
    if (slottedRef.current !== slotted) {
      // A different kind of build: start from that kind's own view, before the camera is fitted to it.
      if (slottedRef.current !== null || explodeRef.current !== (slotted ? 0 : .25)) { explodeRef.current = slotted ? 0 : .25; setExplode(explodeRef.current); }
      slottedRef.current = slotted;
    }
    const renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.shadowMap.enabled = true;
    renderer.domElement.style.touchAction = 'none';
    el.appendChild(renderer.domElement);
    const sc = new THREE.Scene(); sc.background = new THREE.Color(0x101418);
    const camera = new THREE.PerspectiveCamera(35, 1, .01, 10000); camera.up.set(0, 0, 1);
    const orbit = new OrbitControls(camera, renderer.domElement); orbit.enableDamping = true; orbit.screenSpacePanning = true;
    sc.add(new THREE.HemisphereLight(0xf6eadc, 0x22170d, 2.2));
    const light = new THREE.DirectionalLight(0xffffff, 3); light.castShadow = true; light.shadow.mapSize.set(2048, 2048); sc.add(light); sc.add(light.target);
    const built = buildScene(result);
    sc.add(built.group);
    layout(built, result, explodeRef.current);

    const fit = () => {
      // Frame the piece itself. The wall behind it is a backdrop and may run off the screen.
      const box = new THREE.Box3();
      built.group.updateMatrixWorld(true);
      for (const s of built.stacked) if (s.kind !== 'wall') box.expandByObject(s.obj);
      if (box.isEmpty()) box.setFromObject(built.group);
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      // A tall, narrow view (a phone, an iPad held upright) sees less to the sides; back off until the piece fits.
      const rect = el.getBoundingClientRect();
      const aspect = rect.width / Math.max(1, rect.height);
      const d = Math.max(8, sphere.radius * 2.9 * Math.max(1, 1 / Math.max(0.3, aspect)));
      orbit.target.copy(sphere.center);
      const mode = result.buildMode;
      if (mode === 'statue') camera.position.set(sphere.center.x + d, sphere.center.y - d, sphere.center.z + d * .7);
      else if (mode === 'terraced') camera.position.set(sphere.center.x + d * .35, sphere.center.y - d, sphere.center.z + d * .25);
      // Slabs standing apart are best seen from well to one side, where the faces between them show.
      else if (asBuilt(result) && !result.slots) camera.position.copy(sphere.center).add(new THREE.Vector3(-.62, .76, .2).normalize().multiplyScalar(d));
      else camera.position.set(sphere.center.x - d * .35, sphere.center.y + d, sphere.center.z + d * .25);
      light.position.copy(camera.position).add(new THREE.Vector3(0, 0, d * .6));
      // Shadows cover the whole piece, not just the patch around the origin the light looks at by default.
      light.target.position.copy(sphere.center); light.target.updateMatrixWorld();
      const reach = sphere.radius * 1.15, shade = light.shadow.camera;
      shade.left = -reach; shade.right = reach; shade.top = reach; shade.bottom = -reach;
      shade.near = Math.max(0.1, light.position.distanceTo(sphere.center) - reach * 1.6); shade.far = light.position.distanceTo(sphere.center) + reach * 1.6;
      shade.updateProjectionMatrix();
      light.shadow.bias = -0.0006; light.shadow.normalBias = Math.max(0.01, reach / 900);
      camera.near = d / 1000; camera.far = d * 20; camera.updateProjectionMatrix();
      orbit.update();
    };
    fit();
    scene.current = { built, camera, orbit, fit };

    const ray = new THREE.Raycaster(); const mouse = new THREE.Vector2();
    let downAt: { x: number; y: number; t: number } | null = null;
    const onDown = (e: PointerEvent) => { downAt = { x: e.clientX, y: e.clientY, t: performance.now() }; };
    const onUp = (e: PointerEvent) => {
      // A tap selects; a drag orbits. Decide by how far the pointer moved.
      if (!downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6 || performance.now() - downAt.t > 600) { downAt = null; return; }
      downAt = null;
      const r = renderer.domElement.getBoundingClientRect();
      mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(mouse, camera);
      const hit = ray.intersectObjects(built.clickable)[0];
      if (hit) { dispatch({ type: 'selectPart', id: hit.object.userData.partId }); dispatch({ type: 'selectLayer', index: hit.object.userData.layerIndex }); }
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);
    const resize = () => { const r = el.getBoundingClientRect(); renderer.setSize(Math.max(1, Math.floor(r.width)), Math.max(1, Math.floor(r.height))); camera.aspect = r.width / Math.max(1, r.height); camera.updateProjectionMatrix(); };
    const ro = new ResizeObserver(resize); ro.observe(el); resize();
    let frame = 0; const animate = () => { frame = requestAnimationFrame(animate); orbit.update(); renderer.render(sc, camera); }; animate();
    return () => {
      cancelAnimationFrame(frame); ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown); renderer.domElement.removeEventListener('pointerup', onUp);
      orbit.dispose(); renderer.dispose(); renderer.domElement.remove();
      built.group.traverse(o => { if ((o as THREE.Mesh).geometry) (o as THREE.Mesh).geometry.dispose(); });
      scene.current = null;
    };
  }, [result, dispatch]);

  // Explode: move things, keep the camera.
  useEffect(() => {
    explodeRef.current = explode;
    if (scene.current && result) layout(scene.current.built, result, explode);
  }, [explode, result]);

  // Selection and paint: swap materials, keep the camera.
  useEffect(() => {
    const s = scene.current;
    if (!s) return;
    const coats = finish === 'paint' ? s.built.paint : null;
    for (const [id, mesh] of s.built.byPart) {
      mesh.material = id === selectedPartId ? SELECTED
        : mesh.userData.isBacker ? coats?.board ?? BACKER
        : coats?.layers[mesh.userData.layerIndex] ?? s.built.slabMaterial;
    }
  }, [selectedPartId, finish, result]);

  // Finish: recolour the slabs and their edge lines in place.
  useEffect(() => {
    const s = scene.current;
    if (!s) return;
    const look = finishLook(finish, material);
    s.built.slabMaterial.color.setHex(look.face); s.built.slabMaterial.roughness = look.roughness;
    s.built.lineMaterial.color.setHex(look.line); s.built.lineMaterial.opacity = look.lineOpacity;
    if (finish !== 'paint') try { localStorage.setItem(FINISH_KEY, finish); } catch { /* storage blocked */ }
  }, [finish, material, result]);

  const zoom = (factor: number) => {
    const s = scene.current; if (!s) return;
    const dir = new THREE.Vector3().subVectors(s.camera.position, s.orbit.target);
    s.camera.position.copy(s.orbit.target).add(dir.multiplyScalar(factor));
    s.orbit.update();
  };

  if (!result) return <EmptyStage title="Nothing sliced yet">Generating cuts the piece into numbered parts and shows them here in 3D.</EmptyStage>;
  return <div className="viewport slices-wrap" ref={host}>
    <label className="explode"><span>Pull apart</span><input type="range" min="0" max="2" step="0.05" value={explode} onChange={e => setExplode(Number(e.target.value))}/></label>
    <div className="view-buttons">
      <button type="button" onClick={() => zoom(0.8)} title="Zoom in" aria-label="Zoom in">+</button>
      <button type="button" onClick={() => zoom(1.25)} title="Zoom out" aria-label="Zoom out">−</button>
      <button type="button" onClick={() => scene.current?.fit()} title="Fit the whole piece in view">Fit</button>
    </div>
    <div className="finish" role="group" aria-label="Finish">
      {FINISHES.filter(f => painted || f.id !== 'paint').map(f => <button key={f.id} type="button" className={f.id === finish ? 'active' : ''} aria-pressed={f.id === finish} onClick={() => setFinish(f.id)}><i className={`swatch ${f.id}`} style={f.id === 'paint' && result.painted ? { background: `linear-gradient(90deg, ${result.painted.colours.join(', ')})` } : undefined} aria-hidden="true"/>{f.label}</button>)}
    </div>
    <div className="viewport-hint">{viewHint(result)} Drag to turn, pinch to zoom, tap a part to select it.</div>
  </div>;
}
