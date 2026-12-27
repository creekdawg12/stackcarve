import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { useStore } from '../store';
import { useActions } from '../actions';
import { useDesign } from '../design/DesignContext';
import { usePlan } from '../plan/PlanContext';
import { num, rangeText } from '../plan/format';
import { fraction } from '../plan/plan';
import { usePaint } from '../paint/PaintContext';
import { drawArt, type Art } from '../paint/draw';
import { PAINT_DEFAULTS, PAINT_SHAPES, PALETTES, paletteOf, type Palette } from '../paint/ramps';
import { shapeRatio } from '../paint/tone';
import type { Frame, PaintSettings } from '../paint/types';
import { downloadBlob } from '../utils/files';
import { Disclosure, Segmented, useNarrow } from './ui';

/** What the big view shows: the piece painted, the photo being framed, or the photo being touched up. */
type View = 'painted' | 'frame' | 'touch';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const dpr = () => Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);

/** Width of an element as laid out, kept current. The element may come and go. */
function useWidth() {
  const [el, ref] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [ref, width, el] as const;
}

/** The painted piece on a wall. Changing colours only repaints it. */
function ArtCanvas({ art, paint, px, label }: { art: Art; paint: Pick<PaintSettings, 'ramp' | 'backer'>; px: number; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { ramp, backer } = paint;
  useEffect(() => { if (ref.current) drawArt(ref.current, art, { ramp, backer }, px); }, [art, ramp, backer, px]);
  return <canvas ref={ref} role="img" aria-label={label}/>;
}

/* ---------- Framing ---------- */

/** How much of the view's width the piece fills while it is framed or touched up. */
const PIECE_SHARE = 0.88;

/** Where the photo lies in a view of this width so that the framed part fills the piece's outline. All in CSS pixels. */
function lay(frame: Frame, photo: { width: number; height: number }, width: number, height: number, zoom = 1, about?: { x: number; y: number }) {
  const w = width * PIECE_SHARE * zoom / frame.size, h = w * photo.height / photo.width;
  // Zoomed in, the point looked at moves to the middle.
  const x = about ? about.x : frame.x, y = about ? about.y : frame.y;
  return { left: width / 2 - x * w, top: height / 2 - y * h, width: w, height: h };
}

function Outline({ shape }: { shape: PaintSettings['shape'] }) {
  return <span className={`piece-outline ${shape}`} style={{ width: `${PIECE_SHARE * 100}%` }} aria-hidden="true"/>;
}

/** Never so close or so far that the photo is lost sight of. */
const keep = (f: Frame): Frame => ({ x: clamp(f.x, -0.2, 1.2), y: clamp(f.y, -0.2, 1.2), size: clamp(f.size, 0.08, 2.5) });

function FrameEditor() {
  const { settings, dispatch } = useStore();
  const { photo, art } = usePaint();
  const [ref, width, view] = useWidth();
  const saved = settings.paint.frame ?? art?.frame ?? { x: 0.5, y: 0.5, size: 1 };
  const [moving, setMoving] = useState<Frame | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const live = useRef<Frame>(saved);
  const ratio = shapeRatio(settings.paint.shape), height = width * ratio;
  const frame = moving ?? saved;
  live.current = frame;
  const commit = useCallback((f: Frame) => { setMoving(null); dispatch({ type: 'paint', value: { frame: keep(f) } }); }, [dispatch]);
  // Listened for directly: React's own wheel events cannot stop the page scrolling along.
  useEffect(() => {
    if (!view) return;
    const wheel = (e: WheelEvent) => { e.preventDefault(); commit({ ...live.current, size: live.current.size * (e.deltaY > 0 ? 1.06 : 1 / 1.06) }); };
    view.addEventListener('wheel', wheel, { passive: false });
    return () => view.removeEventListener('wheel', wheel);
  }, [view, commit]);
  if (!photo) return null;

  /** Photo widths a drag of one pixel stands for. */
  const perPx = () => live.current.size / (width * PIECE_SHARE);
  const shift = (dx: number, dy: number): Frame => keep({ ...live.current, x: live.current.x - dx * perPx(), y: live.current.y - dy * perPx() * photo.width / photo.height });

  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    setMoving(live.current);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const was = pointers.current.get(e.pointerId);
    if (!was) return;
    const before = [...pointers.current.values()].map(p => ({ ...p }));
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const after = [...pointers.current.values()];
    if (after.length === 1) { setMoving(shift(e.clientX - was.x, e.clientY - was.y)); return; }
    // Two fingers: the photo grows with the distance between them and follows their middle.
    const span = (p: typeof after) => Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) || 1;
    const next = shift((after[0].x + after[1].x - before[0].x - before[1].x) / 2, (after[0].y + after[1].y - before[0].y - before[1].y) / 2);
    setMoving(keep({ ...next, size: next.size * span(before) / span(after) }));
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(e.pointerId) || pointers.current.size) return;
    commit(live.current);
  };
  const key = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 40 : 8, moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const m = moves[e.key];
    if (!m) return;
    e.preventDefault();
    commit(shift(m[0], m[1]));
  };
  // The slider reads as closeness: further right, the face is larger.
  const near = Math.round(clamp(100 / frame.size, 40, 1250));
  return <>
    <div className="paint-view photo-view" ref={ref} style={{ aspectRatio: `1 / ${ratio}` }} role="group" tabIndex={0} aria-label="Drag the photo to frame it"
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key}>
      <img src={photo.url} alt="" draggable={false} style={lay(frame, photo, width, height)}/>
      <Outline shape={settings.paint.shape}/>
      <Inset/>
    </div>
    <div className="paint-tools">
      <label className="slide"><span>Closer</span>
        <input type="range" min={Math.log(40)} max={Math.log(1250)} step={0.01} value={Math.log(near)} aria-valuetext={`${near}%`}
          onChange={e => setMoving(keep({ ...live.current, size: 100 / Math.exp(Number(e.target.value)) }))}
          onPointerUp={() => commit(live.current)} onKeyUp={() => commit(live.current)} onBlur={() => { if (moving) commit(live.current); }}/>
      </label>
      <Segmented label="Board" value={settings.paint.shape} onChange={shape => dispatch({ type: 'paint', value: { shape } })} options={PAINT_SHAPES}/>
      <button type="button" className="btn small" disabled={!settings.paint.frame} onClick={() => dispatch({ type: 'paint', value: { frame: null } })}>Frame it for me</button>
    </div>
    <p className="hint">Drag the photo until it sits right in the outline. Pinch, scroll or use the slider to come closer.</p>
  </>;
}

/** The painted piece in the corner while the photo is worked on, so each change shows what it does. */
function Inset() {
  const { settings } = useStore();
  const { art } = usePaint();
  if (!art) return null;
  return <span className="paint-inset"><ArtCanvas art={art} paint={settings.paint} px={240} label="The painted piece so far"/></span>;
}

/* ---------- Touching up ---------- */

type Tool = 'cutout' | 'low' | 'fine';
const TOOLS: { value: Tool; label: string }[] = [{ value: 'cutout', label: 'Cutout' }, { value: 'low', label: 'Held low' }, { value: 'fine', label: 'Fine detail' }];
/** What each brush does and undoes. */
const STROKES: Record<Tool, { on: string; off: string; hint: string }> = {
  cutout: { on: 'Leave out', off: 'Keep', hint: 'Red is left out, and the board shows there.' },
  low: { on: 'Hold low', off: 'Let go', hint: 'Blue stays in the lower, darker layers. Use it for clothes, or anything that draws the eye from the face.' },
  fine: { on: 'Keep fine', off: 'Smooth', hint: 'Yellow keeps small pieces and sharp edges. Use it on eyes and mouths, and sparingly elsewhere.' }
};
const UNDO_LIMIT = 25;

function TouchUp() {
  const { reliefBase, dispatch, settings } = useStore();
  const { photo, mask, marks, art, startOver } = usePaint();
  const [ref, width] = useWidth();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<Tool>('cutout');
  const [on, setOn] = useState(true);
  const [size, setSize] = useState(22);
  const [zoom, setZoom] = useState(1);
  const work = useRef<{ mask: Uint8Array; marks: Uint8Array } | null>(null);
  const history = useRef<{ mask: Uint8Array | null; marks: Uint8Array | null }[]>([]);
  const [steps, setSteps] = useState(0);
  const [tick, setTick] = useState(0);
  const last = useRef<{ x: number; y: number } | null>(null);
  const gw = reliefBase?.width ?? 0, gh = reliefBase?.height ?? 0, n = gw * gh;

  useEffect(() => {
    work.current = n ? { mask: mask && mask.length === n ? Uint8Array.from(mask) : new Uint8Array(n).fill(255), marks: marks && marks.length === n ? Uint8Array.from(marks) : new Uint8Array(n) } : null;
    setTick(t => t + 1);
  }, [mask, marks, n]);
  // Another photo starts a fresh history.
  useEffect(() => { history.current = []; setSteps(0); }, [photo?.url]);

  useEffect(() => {
    const canvas = canvasRef.current, w = work.current;
    if (!canvas || !w || !n) return;
    if (canvas.width !== gw || canvas.height !== gh) { canvas.width = gw; canvas.height = gh; }
    const ctx = canvas.getContext('2d')!, img = ctx.createImageData(gw, gh), px = img.data;
    for (let i = 0; i < n; i++) {
      const low = (w.marks[i] & 15) / 15, fine = (w.marks[i] >> 4) / 15, o = 4 * i;
      if (!w.mask[i]) { px[o] = 200; px[o + 1] = 40; px[o + 2] = 60; px[o + 3] = 165; }
      else if (tool === 'fine' ? fine > 0 : fine > low) { px[o] = 255; px[o + 1] = 214; px[o + 2] = 40; px[o + 3] = 140 * fine; }
      else if (low > 0) { px[o] = 52; px[o + 1] = 110; px[o + 2] = 235; px[o + 3] = 140 * low; }
    }
    ctx.putImageData(img, 0, 0);
  }, [tick, tool, gw, gh, n]);

  const ratio = shapeRatio(settings.paint.shape), height = width * ratio;
  if (!photo || !art || !n) return null;
  const frame = settings.paint.frame ?? art.frame;
  // Coming closer, the face is what there is most to do on.
  const face = photo.faces[0]?.middle, about = zoom > 1 && face ? { x: frame.x + (face.x - frame.x) * Math.min(1, zoom - 1), y: frame.y + (face.y - frame.y) * Math.min(1, zoom - 1) } : undefined;
  const place = lay(frame, photo, width, height, zoom, about);

  const stroke = (e: PointerEvent<HTMLDivElement>) => {
    const w = work.current;
    if (!w) return;
    const box = e.currentTarget.getBoundingClientRect(), k = gw / place.width;
    const x = (e.clientX - box.left - place.left) * k, y = (e.clientY - box.top - place.top) * k, r = Math.max(0.8, size * k), from = last.current ?? { x, y };
    // Fast strokes arrive as far-apart points: fill in between them.
    const count = Math.max(1, Math.ceil(Math.hypot(x - from.x, y - from.y) / Math.max(1, r / 2)));
    for (let s = 1; s <= count; s++) {
      const cx = from.x + (x - from.x) * s / count, cy = from.y + (y - from.y) * s / count;
      for (let Y = Math.max(0, Math.floor(cy - r)); Y <= Math.min(gh - 1, Math.ceil(cy + r)); Y++) for (let X = Math.max(0, Math.floor(cx - r)); X <= Math.min(gw - 1, Math.ceil(cx + r)); X++) {
        if ((X + 0.5 - cx) ** 2 + (Y + 0.5 - cy) ** 2 > r * r) continue;
        const i = Y * gw + X;
        if (tool === 'cutout') w.mask[i] = on ? 0 : 255;
        else if (tool === 'low') w.marks[i] = w.marks[i] & 240 | (on ? 15 : 0);
        else w.marks[i] = w.marks[i] & 15 | (on ? 240 : 0);
      }
    }
    last.current = { x, y };
    setTick(t => t + 1);
  };
  const remember = () => {
    history.current.push({ mask, marks });
    if (history.current.length > UNDO_LIMIT) history.current.shift();
    setSteps(history.current.length);
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    remember();
    last.current = null;
    stroke(e);
  };
  const up = () => {
    if (!last.current || !work.current) return;
    last.current = null;
    if (tool === 'cutout') dispatch({ type: 'mask', mask: Uint8Array.from(work.current.mask) });
    else dispatch({ type: 'marks', marks: Uint8Array.from(work.current.marks) });
  };
  const undo = () => {
    const was = history.current.pop();
    if (!was) return;
    setSteps(history.current.length);
    dispatch({ type: 'mask', mask: was.mask });
    dispatch({ type: 'marks', marks: was.marks });
  };
  const at: CSSProperties = place;
  return <>
    <div className="paint-view photo-view brushing" ref={ref} style={{ aspectRatio: `1 / ${ratio}` }} role="group" aria-label="Paint on the photo to touch it up"
      onPointerDown={down} onPointerMove={e => { if (last.current) stroke(e); }} onPointerUp={up} onPointerCancel={up}>
      <img src={photo.url} alt="" draggable={false} style={at}/>
      <canvas ref={canvasRef} style={at}/>
      {zoom === 1 && <Outline shape={settings.paint.shape}/>}
      <Inset/>
    </div>
    <div className="paint-tools">
      <Segmented label="Brush" value={tool} onChange={t => { setTool(t); setOn(true); }} options={TOOLS}/>
      <Segmented label="Stroke" value={on ? 'on' : 'off'} onChange={v => setOn(v === 'on')} options={[{ value: 'on', label: STROKES[tool].on }, { value: 'off', label: STROKES[tool].off }]}/>
      <label className="slide"><span>Brush</span><input type="range" min={3} max={60} value={size} onChange={e => setSize(Number(e.target.value))}/></label>
      <label className="slide"><span>Closer</span><input type="range" min={1} max={4} step={0.1} value={zoom} onChange={e => setZoom(Number(e.target.value))}/></label>
      <div className="tool-buttons">
        <button type="button" className="btn small" disabled={!steps} onClick={undo}>Undo{steps ? ` (${steps})` : ''}</button>
        <button type="button" className="btn small" onClick={() => { remember(); startOver(); }}>Start over</button>
      </div>
    </div>
    <p className="hint">{STROKES[tool].hint}</p>
  </>;
}

/* ---------- The big view ---------- */

function Hero() {
  const { settings, projectName } = useStore();
  const paint = usePaint();
  const { plan } = usePlan();
  const [view, setView] = useState<View>('painted');
  const [ref, width] = useWidth();
  const own = !paint.sample && !!paint.photo;
  const shown = own ? view : 'painted';
  const { art, count } = paint;
  // Steps of 160 pixels, so dragging a window wider does not redraw at every size on the way.
  const px = clamp(Math.ceil((width || 480) * dpr() / 160) * 160, 480, 1600);
  const ratio = shapeRatio(settings.paint.shape), deep = (plan.pieces + 1) * settings.materialThickness;

  const save = () => {
    if (!art) return;
    const piece = document.createElement('canvas');
    drawArt(piece, art, settings.paint, 1600);
    const out = document.createElement('canvas');
    out.width = piece.width; out.height = piece.height;
    const ctx = out.getContext('2d')!;
    ctx.fillStyle = '#e7e2d6';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(piece, 0, 0);
    out.toBlob(b => { if (b) downloadBlob(b, `${projectName || 'portrait'}-painted.png`); }, 'image/png');
  };

  return <figure className="paint-hero">
    <div className="paint-bar">
      <Segmented<View> label="Show" value={shown} onChange={setView} options={[
        { value: 'painted', label: 'Painted' },
        { value: 'frame', label: 'Frame', disabled: !own, title: own ? undefined : 'Add a photo first' },
        { value: 'touch', label: 'Touch up', disabled: !own, title: own ? undefined : 'Add a photo first' }
      ]}/>
      <button type="button" className="btn small" disabled={!art} onClick={save}>Save picture</button>
    </div>
    {shown === 'frame' ? <FrameEditor/> : shown === 'touch' ? <TouchUp/> : <>
      <div className="paint-view" ref={ref} style={{ aspectRatio: `1 / ${(ratio + 0.11) / 1.11}` }}>
        {art ? <ArtCanvas art={art} paint={settings.paint} px={px} label={`${paint.sample ? 'A sample portrait' : 'Your photo'} as a painted stack of ${plan.pieces} layers`}/>
          : paint.problem ? <p className="paint-problem">{paint.problem}</p>
          : <span className="panel-wait" aria-label="Reading the photo"/>}
        {art && paint.busy && <span className="panel-busy">Working</span>}
      </div>
      <figcaption>
        {count
          ? <><b>{plan.pieces} layers, {count.pieces} pieces</b>{count.small > 0 && `, ${count.small} smaller than a dime`}<br/>
            {num(plan.size.width)}{settings.paint.shape === 'circle' ? ' in across' : ` × ${num(plan.size.height)} in`}, {num(deep, 2)} in deep in {fraction(settings.materialThickness)} in stock, {rangeText(plan.sheets)} {plan.sheets.high === 1 ? 'sheet' : 'sheets'}</>
          : paint.problem && art ? paint.problem : 'Finding the person and working out the layers.'}
      </figcaption>
    </>}
  </figure>;
}

/** No photo yet: what is shown is a sample, and here is how to swap it for your own. */
function AddPhoto() {
  const d = useDesign();
  const { pickPhoto } = useActions();
  const have = d.pictures.length > 0;
  return <section className="subject-card add-photo" aria-label="Add a photo">
    <h2>{have ? 'This one is a sample. Pick one of your photos' : 'This one is a sample. Add your photo'}</h2>
    {have && <Shots/>}
    <p className="hint">A face lit from one side, filling most of the picture, comes out best. Old black and white prints work too. The person is cut out on this device, and nothing is uploaded.</p>
    <div className="subject-ways">
      <button type="button" className={have ? 'btn' : 'btn strong'} onClick={pickPhoto}>{have ? 'Choose another' : 'Choose a photo'}</button>
      <button type="button" className="btn" onClick={() => { void d.paste(); }}>Paste a photo</button>
    </div>
  </section>;
}

/* ---------- Paint ---------- */

function PaletteTile({ palette, on, onPick }: { palette: Palette; on: boolean; onPick: () => void }) {
  const { art } = usePaint();
  return <button type="button" className={on ? 'look on' : 'look'} aria-pressed={on} onClick={onPick}>
    <span className="look-img">{art ? <ArtCanvas art={art} paint={palette} px={280} label={`In ${palette.label}`}/> : <span className="panel-wait"/>}</span>
    <span className="look-name">{palette.label}</span>
  </button>;
}

function Paints() {
  const { settings, dispatch } = useStore();
  const { paint } = settings;
  const current = paletteOf(paint);
  const set = (value: Partial<PaintSettings>) => dispatch({ type: 'paint', value });
  const at = (i: number) => i === 0 ? 'Darkest paint' : i === paint.ramp.length - 1 ? 'Lightest paint' : `Paint ${i + 1}, from dark to light`;
  return <section className="looks-wrap" aria-label="Paint">
    <div className="looks-head"><h2>Pick the paint</h2><span className="count">{current ? current.label : 'your own mix'}</span></div>
    <div className="looks">
      {PALETTES.map(p => <PaletteTile key={p.id} palette={p} on={current?.id === p.id} onPick={() => set({ ramp: p.ramp, backer: p.backer })}/>)}
    </div>
    <div className="mix">
      <span className="mix-label">Dark to light</span>
      <span className="mix-row">
        {paint.ramp.map((c, i) => <input key={i} type="color" value={c} aria-label={at(i)} title={at(i)} onChange={e => set({ ramp: paint.ramp.map((v, k) => k === i ? e.target.value : v) })}/>)}
      </span>
      <span className="mix-label">Board</span>
      <span className="mix-row"><input type="color" value={paint.backer} aria-label="Board" title="Board" onChange={e => set({ backer: e.target.value })}/></span>
    </div>
    <p className="hint">Tap a color to change it. The layers in between are mixed from these.</p>
  </section>;
}

/* ---------- The layers ---------- */

function Slide({ label, value, text, min, max, step, onChange, hint }: { label: string; value: number; text: string; min: number; max: number; step: number; onChange: (n: number) => void; hint: string }) {
  return <label className="tune">
    <span className="tune-head"><span>{label}</span><b>{text}</b></span>
    <input type="range" min={min} max={max} step={step} value={value} aria-valuetext={text} onChange={e => onChange(Number(e.target.value))}/>
    <small>{hint}</small>
  </label>;
}

/** What shapes the layers. Beside the picture on a wide screen, under it on a phone, so its effect is always in sight. */
export function LayerControls() {
  const { settings, dispatch } = useStore();
  const { paint } = settings;
  const set = (value: Partial<PaintSettings>) => dispatch({ type: 'paint', value });
  const usual = PAINT_DEFAULTS, moved = paint.layers !== usual.layers || paint.clothes !== usual.clothes || paint.even !== usual.even || paint.round !== usual.round || paint.smallest !== usual.smallest;
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return <section className="group tunes" aria-label="The layers">
    <h2>The layers</h2>
    <Slide label="Layers" value={paint.layers} text={String(paint.layers)} min={5} max={20} step={1} onChange={layers => set({ layers })} hint="More makes finer steps, and more to cut and paint."/>
    <Slide label="Clothes stay under" value={paint.clothes} text={`layer ${Math.max(1, Math.round(paint.clothes * paint.layers))}`} min={0.1} max={1} step={0.05} onChange={clothes => set({ clothes })} hint="Lower keeps the eye on the face."/>
    <Slide label="Even out the light" value={paint.even} text={pct(paint.even)} min={0} max={0.8} step={0.05} onChange={even => set({ even })} hint="More brings detail out of a face half in shadow."/>
    <Slide label="Round the outlines" value={paint.round} text={pct(paint.round)} min={0} max={2.5} step={0.1} onChange={round => set({ round })} hint="More is calmer and easier to cut."/>
    <Slide label="Smallest piece" value={paint.smallest} text={`${num(paint.smallest, 2)} in`} min={0.2} max={1.5} step={0.05} onChange={smallest => set({ smallest })} hint="Across. Anything smaller joins the layer below; eyes and mouths may go a little under."/>
    {moved && <button type="button" className="link" onClick={() => set({ layers: usual.layers, clothes: usual.clothes, even: usual.even, round: usual.round, smallest: usual.smallest })}>Back to the usual settings</button>}
  </section>;
}

/** The photos in the tray: tap one to use it. */
function Shots() {
  const d = useDesign();
  return <div className="shots">
    {d.pictures.map(p => <span key={p.id} className={d.activeId === p.id ? 'shot on' : 'shot'}>
      <button type="button" aria-pressed={d.activeId === p.id} title={p.name} onClick={() => { void d.use(p.id); }}><img src={p.dataUrl} alt={p.name}/></button>
      {d.activeId !== p.id && <button type="button" className="shot-off" aria-label={`Remove ${p.name}`} onClick={() => d.remove(p.id)}>×</button>}
    </span>)}
  </div>;
}

/** Shown once there is more than one to choose between. */
function Photos() {
  const d = useDesign();
  if (d.pictures.length < 2) return null;
  return <section className="looks-wrap" aria-label="Your photos">
    <div className="looks-head"><h2>Your photos</h2><span className="count">{d.pictures.length} in the tray</span></div>
    <Shots/>
  </section>;
}

/** The Design step for a painted portrait: the photo as it will look painted, how it is framed, and in which colors. */
export function PaintDesign() {
  const paint = usePaint();
  const narrow = useNarrow();
  const d = useDesign();
  const { pickPhoto } = useActions();
  const name = useMemo(() => d.pictures.find(p => p.id === d.activeId)?.name, [d.pictures, d.activeId]);
  return <div className="paint-design">
    <Hero/>
    <div className="paint-side">
      {paint.sample && <AddPhoto/>}
      <Paints/>
      {narrow && <LayerControls/>}
      {!paint.sample && <Photos/>}
      {/* On a phone the side panel is out of sight, so the ways to change the photo are here as well. */}
      {narrow && !paint.sample && <Disclosure title="Photo" summary={name}>
        <div className="btn-row">
          <button type="button" className="btn" onClick={pickPhoto}>Choose another</button>
          <button type="button" className="btn" onClick={() => { void d.paste(); }}>Paste</button>
        </div>
      </Disclosure>}
    </div>
  </div>;
}
