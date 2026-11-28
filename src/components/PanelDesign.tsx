import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useStore } from '../store';
import { useActions } from '../actions';
import { usePlan } from '../plan/PlanContext';
import { useDesign } from '../design/DesignContext';
import { SUBJECT_IDEAS } from '../design/ideas';
import { LOOKS, lookOf, lookRelief, type Look } from '../relief/looks';
import { composeHeightmap, panelBase, subjectBox } from '../relief/heightmap';
import { fieldFromHeightmap } from '../plan/field';
import { renderAnglePreview, renderFrontPreview } from '../plan/preview';
import { num, piecesText, rangeText } from '../plan/format';
import { usePanelImage, type PanelAngle, type PanelImage } from '../render/panelRender';
import type { ProjectSettings, ReliefBase } from '../types';
import { IdeaBlock } from './DesignStage';
import { PreviewCanvas } from './PreviewCanvas';
import { Disclosure, Segmented } from './ui';

type Subject = { base: ReliefBase; mask: Uint8Array | null } | null;

const dpr = () => Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Where WebGL is missing, the flat drawing the plan sheet uses stands in. */
function Fallback({ settings, subject, angle, label }: { settings: ProjectSettings; subject: Subject; angle: PanelAngle; label: string }) {
  const preview = useMemo(() => {
    const base = subject?.base ?? panelBase(settings.relief, 160);
    const map = composeHeightmap(base, { settings: settings.relief, mask: subject?.mask ?? null, preview: false, panelCells: 160 });
    const field = fieldFromHeightmap(map, settings.relief.backgroundThreshold);
    return angle === 'left' ? renderAnglePreview(settings, field, 420) : renderFrontPreview(settings, field, 420);
  }, [settings, subject, angle]);
  return preview ? <PreviewCanvas preview={preview} label={label}/> : null;
}

function PanelPicture({ image, settings, subject, angle, label }: { image: PanelImage; settings: ProjectSettings; subject: Subject; angle: PanelAngle; label: string }) {
  if (image.url) return <img src={image.url} alt={label}/>;
  if (image.state === 'unavailable') return <Fallback settings={settings} subject={subject} angle={angle} label={label}/>;
  return <span className="panel-wait" aria-label={`Drawing ${label}`}/>;
}

function Hero({ subject }: { subject: Subject }) {
  const { settings } = useStore();
  const { plan } = usePlan();
  const d = useDesign();
  const [angle, setAngle] = useState<PanelAngle>('left');
  const [ref, width] = useWidth<HTMLDivElement>();
  // Steps of 160 pixels, so dragging a window wider does not redraw at every size on the way.
  const px = Math.max(480, Math.min(1500, Math.ceil((width || 640) * dpr() / 160) * 160));
  const view = { width: px, height: Math.round(px * 2 / 3), angle };
  const image = usePanelImage(settings, subject, view, 240, 10);
  const look = lookOf(settings.relief);
  const name = d.pictures.find(p => p.id === d.activeId)?.name;
  const label = `The panel${name ? ` with ${name}` : ''}, as it will hang`;
  return <figure className="panel-hero">
    <div className="panel-hero-img" ref={ref}>
      <PanelPicture image={image} settings={settings} subject={subject} angle={angle} label={label}/>
      {image.state === 'drawing' && image.url && <span className="panel-busy">Drawing</span>}
    </div>
    <figcaption>
      <span><b>{look?.label ?? 'Your own surface'}{name ? `, with ${name}` : ''}</b><br/>{num(plan.size.width)} × {num(plan.size.height)} in, {piecesText(plan)}, {rangeText(plan.sheets)} sheets</span>
      <Segmented label="Seen" value={angle} onChange={setAngle} options={[{ value: 'left', label: 'At an angle' }, { value: 'front', label: 'Straight on' }]}/>
    </figcaption>
  </figure>;
}

function LookTile({ look, subject, selected, onPick }: { look: Look; subject: Subject; selected: boolean; onPick: () => void }) {
  const { settings } = useStore();
  const tile = useMemo<ProjectSettings>(() => ({ ...settings, relief: { ...settings.relief, ...lookRelief(look) } }), [settings, look]);
  const image = usePanelImage(tile, subject, { width: 300, height: 300, angle: 'left' }, 120);
  return <button type="button" className={selected ? 'look on' : 'look'} aria-pressed={selected} onClick={onPick} title={look.blurb}>
    <span className="look-img"><PanelPicture image={image} settings={tile} subject={subject} angle="left" label={look.label}/></span>
    <span className="look-name">{look.label}</span>
    <span className="look-blurb">{look.blurb}</span>
  </button>;
}

function Looks({ subject }: { subject: Subject }) {
  const { settings, dispatch } = useStore();
  const r = settings.relief;
  const current = lookOf(r);
  const pick = (look: Look) => dispatch({ type: 'relief', value: lookRelief(look) });
  return <section className="looks-wrap" aria-label="Looks">
    <div className="looks-head">
      <h2>Pick a look</h2>
      {r.field === 'waves' && <button type="button" className="btn small" onClick={() => dispatch({ type: 'relief', value: { waveSeed: (r.waveSeed % 9973) + 1 } })}>Shuffle</button>}
    </div>
    <p className="hint">{subject ? 'Each look is drawn with your subject on it.' : 'Each one is your panel, at your size and in your stock.'} Shuffle gives a new variation of the same look.</p>
    <div className="looks">
      {LOOKS.map(look => <LookTile key={look.id} look={look} subject={subject} selected={current?.id === look.id} onPick={() => pick(look)}/>)}
    </div>
  </section>;
}

/** The subject's silhouette as a picture, for dragging about on the little panel. */
function silhouette(base: ReliefBase, mask: Uint8Array | null, threshold: number): string {
  if (typeof document === 'undefined') return '';
  const canvas = document.createElement('canvas');
  canvas.width = base.width; canvas.height = base.height;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(base.width, base.height);
  const { width: w, height: h, values } = base;
  const inside = (x: number, y: number) => {
    const k = Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x));
    return mask ? mask[k] !== 0 : values[k] >= threshold;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!inside(x, y)) continue;
    // Shaded by its own slopes, lit from the upper left, so it reads as the subject and not a blob.
    const at = (dx: number, dy: number) => inside(x + dx, y + dy) ? values[Math.max(0, Math.min(h - 1, y + dy)) * w + Math.max(0, Math.min(w - 1, x + dx))] : values[i];
    const sx = (at(1, 0) - at(-1, 0)) * w * 0.35, sy = (at(0, 1) - at(0, -1)) * w * 0.35;
    const light = Math.max(0, Math.min(1, 0.62 - 0.45 * sx - 0.45 * sy + 0.25 * values[i]));
    const edge = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
    const tone = edge ? 0.25 : 0.35 + 0.65 * light;
    img.data[i * 4] = Math.round(120 * tone + 20); img.data[i * 4 + 1] = Math.round(86 * tone + 14); img.data[i * 4 + 2] = Math.round(52 * tone + 8);
    img.data[i * 4 + 3] = 235;
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

function Placement({ subject }: { subject: NonNullable<Subject> }) {
  const { settings, dispatch } = useStore();
  const { plan } = usePlan();
  const r = settings.relief;
  const box = subjectBox(r, subject.base.width, subject.base.height);
  const fw = box.widthIn / r.finishedWidth, fh = box.heightIn / r.panelHeight;
  const [drag, setDrag] = useState<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const x = drag?.x ?? r.subjectX, y = drag?.y ?? r.subjectY;
  const image = useMemo(() => silhouette(subject.base, subject.mask, r.backgroundThreshold), [subject, r.backgroundThreshold]);
  const panel = useRef<HTMLDivElement>(null);
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  const at = (e: PointerEvent) => {
    const rect = panel.current!.getBoundingClientRect();
    return { px: (e.clientX - rect.left) / rect.width, py: (e.clientY - rect.top) / rect.height };
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const { px, py } = at(e);
    // Grabbing the subject keeps it under the finger; tapping elsewhere brings it there.
    const inside = Math.abs(px - r.subjectX) < fw / 2 && Math.abs(py - r.subjectY) < fh / 2;
    const dx = inside ? r.subjectX - px : 0, dy = inside ? r.subjectY - py : 0;
    setDrag({ x: clamp(px + dx), y: clamp(py + dy), dx, dy });
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const { px, py } = at(e);
    setDrag({ ...drag, x: clamp(px + drag.dx), y: clamp(py + drag.dy) });
  };
  const up = () => {
    if (!drag) return;
    dispatch({ type: 'relief', value: { subjectX: Math.round(drag.x * 1000) / 1000, subjectY: Math.round(drag.y * 1000) / 1000 } });
    setDrag(null);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const m = moves[e.key];
    if (!m) return;
    e.preventDefault();
    dispatch({ type: 'relief', value: { subjectX: clamp(r.subjectX + m[0]), subjectY: clamp(r.subjectY + m[1]) } });
  };
  const fins = Math.max(1, plan.pieces);
  const vertical = settings.wallArt.slabDirection === 'vertical';
  const finLines = `repeating-linear-gradient(${vertical ? '90deg' : '0deg'}, #00000026 0 1px, transparent 1px ${100 / fins}%)`;
  return <div className="place">
    <div ref={panel} className={drag ? 'place-panel dragging' : 'place-panel'}
      style={{ aspectRatio: `${r.finishedWidth} / ${r.panelHeight}`, width: `min(100%, ${Math.round(Math.min(440, 320 * r.finishedWidth / r.panelHeight))}px)`, backgroundImage: finLines }}
      role="slider" tabIndex={0} aria-label="Where the subject sits on the panel" aria-valuetext={`${Math.round(x * 100)}% across, ${Math.round(y * 100)}% down`}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key}>
      <img src={image} alt="" draggable={false} style={{ left: `${(x - fw / 2) * 100}%`, top: `${(y - fh / 2) * 100}%`, width: `${fw * 100}%`, height: `${fh * 100}%` }}/>
    </div>
    <label className="place-size">
      <span>Size</span>
      <input type="range" min={20} max={130} step={5} value={Math.round(r.subjectSize * 100)} aria-label="Subject size"
        onChange={e => dispatch({ type: 'relief', value: { subjectSize: Number(e.target.value) / 100 } })}/>
      <b>{Math.round(r.subjectSize * 100)}%</b>
    </label>
    <p className="hint">About {num(box.heightIn)} in tall and {num(box.widthIn)} in wide as placed, picture frame included. Drag it, or use the arrow keys.</p>
  </div>;
}

/** The ways to bring a subject: an idea for ChatGPT, a picture, or a 3D scan. */
function SubjectSources() {
  const d = useDesign();
  const { pickPhoto, pickScan } = useActions();
  return <>
    <div className="chips" role="group" aria-label="Ideas">
      {SUBJECT_IDEAS.map(i => <button key={i.label} type="button" className={d.idea === i.idea ? 'chip active' : 'chip'} aria-pressed={d.idea === i.idea} onClick={() => d.setIdea(i.idea)}>{i.label}</button>)}
    </div>
    <IdeaBlock placeholder="Pick an idea above, or describe your own: a heron taking off, wings wide"/>
    <div className="subject-ways">
      <button type="button" className="btn" onClick={() => { void d.paste(); }}>Paste a picture</button>
      <button type="button" className="btn" onClick={pickPhoto}>Choose photos</button>
      <button type="button" className="btn" onClick={pickScan}>Bring a 3D scan</button>
    </div>
    <p className="hint">A 3D scan gives real depth instead of a guess. Scan a face or a bust with a phone app such as Polycam, Scaniverse or KIRI Engine, then export it as OBJ, GLB, STL or PLY.</p>
  </>;
}

function SubjectCard({ subject }: { subject: Subject }) {
  const d = useDesign();
  const { dispatch } = useStore();
  const name = d.pictures.find(p => p.id === d.activeId)?.name ?? 'Your subject';
  if (subject) {
    return <section className="subject-card" aria-label="Your subject">
      <div className="group-head"><h2>{name}</h2><span className="count">rising out of the panel</span></div>
      <Placement subject={subject}/>
      <div className="btn-row">
        <button type="button" className="btn" onClick={() => dispatch({ type: 'relief', value: { subjectX: 0.5, subjectY: 0.5 } })}>Center it</button>
        <button type="button" className="btn" onClick={d.stopUsing}>Remove the subject</button>
      </div>
      <p className="hint">Lower waves let it stand clear. Wave height is on the Plan step.</p>
      <Disclosure title="Try another subject"><SubjectSources/></Disclosure>
    </section>;
  }
  return <section className="subject-card" aria-label="Add a subject">
    <div className="group-head"><h2>Add a subject</h2><span className="count">optional</span></div>
    <p className="hint">A face, a figure or an animal can rise out of the waves. Start from an idea for ChatGPT, a picture you have, or a 3D scan.</p>
    <SubjectSources/>
  </section>;
}

/** The Design step for a whole panel of fins: how it will look, the looks to start from, and a subject. */
export function PanelDesign() {
  const { reliefBase, mask } = useStore();
  const subject = useMemo<Subject>(() => reliefBase && !reliefBase.blank ? { base: reliefBase, mask } : null, [reliefBase, mask]);
  // On a phone, a subject in use comes before the looks, so moving it is not a long scroll away.
  return <div className="panel-design">
    <Hero subject={subject}/>
    {subject && <SubjectCard subject={subject}/>}
    <Looks subject={subject}/>
    {!subject && <SubjectCard subject={subject}/>}
  </div>;
}
