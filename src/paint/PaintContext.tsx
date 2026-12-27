import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { styleOf } from '../presets';
import { findMarks, makeStack, openPhoto, shapeKey, type OpenPhoto } from './client';
import type { StackOut } from './bench';
import { countStack, type StackCount } from './plates';
import { standIn } from './standin';

interface PaintValue {
  /** True while a painted portrait is what is being made. */
  on: boolean;
  /** No photo yet: a sample portrait stands in, so the plan and the Design step have something to show. */
  sample: boolean;
  /** The photo in use, once it has been read. */
  photo: OpenPhoto | null;
  /** The cutout and marks in use: the bench's own, or the sample's. */
  mask: Uint8Array | null;
  marks: Uint8Array | null;
  art: StackOut | null;
  count: StackCount | null;
  /** What the plan is drawn from: the piece, or a plain head and shoulders until there is one. */
  planned: StackOut | null;
  /** The photo is being read, or the plates worked out again. */
  busy: boolean;
  problem: string | null;
  /** Go back to the cutout and marks the photo was first given, dropping what was painted by hand. */
  startOver: () => void;
}

const Ctx = createContext<PaintValue | null>(null);

const sampleUrl = () => new URL('samples/portrait.jpg', document.baseURI).href;
/** How long settings must hold still before the plates are worked out at full detail. */
const SETTLE_MS = 220;

/**
 * Keeps the painted portrait in step with the photo, the cutout, the marks and the settings. A quick,
 * coarse answer comes first, so a slider can be dragged by eye; the exact one follows when it stops.
 */
export function PaintProvider({ children }: { children: React.ReactNode }) {
  const { settings, sourceAsset, reliefBase, mask, marks, dispatch } = useStore();
  const on = styleOf(settings) === 'painted';
  const own = sourceAsset?.kind === 'image' ? sourceAsset.dataUrl ?? null : null;
  const url = !on ? null : own ?? sampleUrl();
  const [photo, setPhoto] = useState<OpenPhoto | null>(null);
  const [art, setArt] = useState<{ url: string; out: StackOut } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!url) return;
    let off = false;
    setProblem(null);
    setBusy(true);
    openPhoto(url).then(p => { if (!off) setPhoto(p); }, e => { if (!off) { setBusy(false); setProblem(`Could not read that photo (${e instanceof Error ? e.message : String(e)}).`); } });
    return () => { off = true; };
  }, [url]);

  const current = photo && photo.url === url ? photo : null;
  const sample = on && !own;

  // A photo's first cutout and marks are made for it. Whatever it came with already is left alone.
  useEffect(() => {
    if (!current || sample || marks || !reliefBase || reliefBase.width !== current.grid.width || reliefBase.height !== current.grid.height) return;
    if (!mask) {
      if (current.mask) dispatch({ type: 'mask', mask: current.mask, quiet: true });
      dispatch({ type: 'marks', marks: current.marks, quiet: true });
      return;
    }
    let off = false;
    findMarks(current, mask).catch(() => new Uint8Array(mask.length)).then(m => { if (!off) dispatch({ type: 'marks', marks: m, quiet: true }); });
    return () => { off = true; };
  }, [current, sample, reliefBase, mask, marks, dispatch]);

  const inMask = sample ? current?.mask ?? null : mask, inMarks = sample ? current?.marks ?? null : marks;

  // One job at a time, and only the latest of those waiting.
  const queue = useRef<{ running: boolean; next: (() => Promise<void>) | null }>({ running: false, next: null });
  const push = useCallback((work: () => Promise<void>) => {
    const q = queue.current;
    q.next = work;
    if (q.running) return;
    q.running = true;
    void (async () => { while (q.next) { const next = q.next; q.next = null; await next(); } q.running = false; })();
  }, []);

  const shape = shapeKey(settings), latest = useRef(settings);
  latest.current = settings;
  useEffect(() => {
    if (!current || !inMarks) return;
    let off = false;
    const work = (draft: boolean) => async () => {
      if (off) return;
      try {
        const out = await makeStack(current, inMask, inMarks, latest.current, draft);
        // A draft overtaken while a slider moves is still the freshest picture there is.
        if (!off || draft) setArt(a => off && a?.url !== current.url ? a : { url: current.url, out });
        if (!off && !draft) { setBusy(false); setProblem(null); }
      } catch (e) {
        if (!off) { setBusy(false); setProblem(`Could not work out the layers (${e instanceof Error ? e.message : String(e)}).`); }
      }
    };
    setBusy(true);
    push(work(true));
    const id = setTimeout(() => push(work(false)), SETTLE_MS);
    return () => { off = true; clearTimeout(id); };
  }, [current, inMask, inMarks, shape, push]);

  const startOver = useCallback(() => {
    if (!current || sample) return;
    dispatch({ type: 'mask', mask: current.mask, quiet: true });
    dispatch({ type: 'marks', marks: current.marks, quiet: true });
  }, [current, sample, dispatch]);

  const shown = art && art.url === url ? art.out : null;
  const count = useMemo(() => shown ? countStack(shown.stack) : null, [shown]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const plain = useMemo(() => on && !shown ? standIn(settings.paint, settings.relief.finishedWidth, settings.materialThickness) : null, [on, !shown, shape]);
  const value = useMemo<PaintValue>(() => ({ on, sample, photo: current, mask: inMask, marks: inMarks, art: shown, count, planned: shown ?? plain, busy: on && busy, problem, startOver }),
    [on, sample, current, inMask, inMarks, shown, count, plain, busy, problem, startOver]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePaint() {
  const value = useContext(Ctx);
  if (!value) throw new Error('usePaint must be inside PaintProvider');
  return value;
}
