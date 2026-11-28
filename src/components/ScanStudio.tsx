import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { useDesign } from '../design/DesignContext';
import { scanView, shadeScan, viewRotation } from '../design/scan';

interface World {
  camera: THREE.PerspectiveCamera;
  orbit: OrbitControls;
  model: THREE.Group;
  mesh: THREE.Mesh;
  radius: number;
}

/**
 * A 3D scan on a turntable. Turn it until it looks the way it should come out of the wall, then
 * add that view to the tray; add a few sides and let the tiles say which carves best.
 */
export function ScanStudio() {
  const d = useDesign();
  const scan = d.scan!;
  const host = useRef<HTMLDivElement>(null);
  const world = useRef<World | null>(null);
  const [added, setAdded] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true }); }
    catch { setFailed(true); return; }
    renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf2efe9);
    const geometry = scan.model.geometry;
    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    const centre = box.getCenter(new THREE.Vector3());
    const radius = Math.max(1e-6, box.getBoundingSphere(new THREE.Sphere()).radius);
    // Matte gray clay, like the sculptures ChatGPT is asked to draw.
    const material = new THREE.MeshStandardMaterial({ color: 0xbbb8b1, roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(centre).multiplyScalar(-1);
    const model = new THREE.Group();
    model.add(mesh);
    scene.add(model);
    const camera = new THREE.PerspectiveCamera(30, 1, radius / 100, radius * 40);
    camera.position.set(0, 0, radius * 3.4);
    // The light rides with the camera, so whatever faces you is lit the way the tray pictures are.
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(-radius * 2, radius * 2.5, radius * 3);
    camera.add(key);
    scene.add(camera);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x9c958a, 1.1));
    const orbit = new OrbitControls(camera, renderer.domElement);
    orbit.enableDamping = true;
    orbit.enablePan = false;
    orbit.minDistance = radius * 1.4;
    orbit.maxDistance = radius * 9;
    world.current = { camera, orbit, model, mesh, radius };

    const resize = () => {
      const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    let frame = 0;
    const loop = () => { frame = requestAnimationFrame(loop); orbit.update(); renderer.render(scene, camera); };
    loop();
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      orbit.dispose();
      material.dispose();
      renderer.dispose();
      // Hand the context back now: a phone allows only a few at once.
      renderer.forceContextLoss();
      renderer.domElement.remove();
      world.current = null;
    };
  }, [scan]);

  /** Turn the model itself, about an axis fixed to the room. */
  const turn = (axis: 'x' | 'y', degrees: number) => {
    const w = world.current;
    if (!w) return;
    w.model.rotateOnWorldAxis(axis === 'x' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(degrees));
  };

  /** Swing the camera round to look from straight ahead, from three-quarters, or from the side. */
  const look = (degrees: number) => {
    const w = world.current;
    if (!w) return;
    const distance = w.camera.position.length();
    // Stay on whichever side the camera is on now.
    const side = w.camera.position.x < -1e-6 ? -1 : 1;
    const a = THREE.MathUtils.degToRad(degrees) * side;
    w.camera.position.set(Math.sin(a) * distance, 0, Math.cos(a) * distance);
    w.camera.lookAt(0, 0, 0);
    w.orbit.update();
  };

  const add = () => {
    const w = world.current;
    if (!w) return;
    const view = scanView(scan.model.geometry, viewRotation(w.camera, w.mesh), 400);
    if (!view) return d.say('Nothing of the scan was in view. Turn it back toward you and try again.');
    const canvas = document.createElement('canvas');
    canvas.width = view.width; canvas.height = view.height;
    const ctx = canvas.getContext('2d')!;
    const image = ctx.createImageData(view.width, view.height);
    image.data.set(shadeScan(view));
    ctx.putImageData(image, 0, 0);
    const next = added + 1;
    d.addReady([{ name: `${scan.name}, view ${next}`, dataUrl: canvas.toDataURL('image/png'), mimeType: 'image/png', width: view.width, height: view.height, depth: view.depth, mask: view.mask, maskFrom: 'scan' }]);
    setAdded(next);
  };

  const done = () => {
    d.closeScan();
    // The views are in the tray, which on a phone sits below the looks: bring it into sight.
    if (added) setTimeout(() => document.querySelector('.design-bar')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 80);
  };

  return <section className="scan-studio" aria-label={`3D scan: ${scan.name}`}>
    <div className="group-head">
      <h2>{scan.name}</h2>
      <button type="button" className="btn primary" onClick={done}>{added ? 'Done' : 'Close'}</button>
    </div>
    {failed
      ? <p className="hint stale">This browser cannot show 3D here, so views of the scan cannot be taken.</p>
      : <div className="scan-view" ref={host}/>}
    <p className="hint">Drag to turn it; pinch or scroll to come closer. What faces you is what will stand out from the wall.</p>
    <div className="chips" role="group" aria-label="Turn the scan">
      <button type="button" className="chip" onClick={() => turn('x', -90)}>Stand it up</button>
      <button type="button" className="chip" onClick={() => turn('y', 180)}>Turn it around</button>
      <button type="button" className="chip" onClick={() => look(0)}>Straight on</button>
      <button type="button" className="chip" onClick={() => look(35)}>Three-quarter</button>
      <button type="button" className="chip" onClick={() => look(90)}>Side</button>
    </div>
    <button type="button" className="btn strong wide" onClick={add} disabled={failed}>Add this view to the tray</button>
    <p className="hint">{added
      ? `${added} ${added === 1 ? 'view' : 'views'} in the tray. Add another side to compare, or press Done.`
      : 'Each view goes in the tray as a picture with its real depth and cutout, judged like the rest.'}</p>
  </section>;
}
