import { gridFor } from '../design/intake';
import type { ProjectSettings } from '../types';
import { createBench, GONE, KEPT, PAINT_PROTOCOL, runJob, type Bench, type PaintAnswer, type PaintJob, type PaintReply, type PaintRequest, type PhotoIn, type Reading, type StackIn, type StackOut } from './bench';

/** Long side of the copy tones are read from. Tray pictures are stored no larger. */
const WORKING = 1280;

/* ---------- Talking to the worker ---------- */

let worker: Worker | null = null;
let local: Bench | null = null;
let seq = 0;
const waiting = new Map<number, { job: PaintJob; resolve: (v: never) => void; reject: (e: Error) => void }>();

function onPage(job: PaintJob): Promise<PaintAnswer[PaintJob['kind']]> {
  local ??= createBench();
  const bench = local;
  // Let the page draw before the work holds it up.
  return new Promise((resolve, reject) => setTimeout(() => { runJob(bench, job).then(resolve, reject); }, 20));
}

/** The worker is missing, broken or from another build: carry on without it, starting with what it was asked. */
function doWithout() {
  worker?.terminate();
  worker = null;
  local ??= createBench();
  // A photo it had already read is unknown here, so everything is opened afresh from now on.
  opened.clear();
  last = null;
  const left = [...waiting.values()];
  waiting.clear();
  for (const w of left) {
    if (w.job.kind === 'photo') onPage(w.job).then(w.resolve as (v: unknown) => void, w.reject);
    else w.reject(new Error(GONE));
  }
}

function ask<K extends PaintJob['kind']>(job: Extract<PaintJob, { kind: K }>): Promise<PaintAnswer[K]> {
  if (local || typeof Worker === 'undefined') return onPage(job) as Promise<PaintAnswer[K]>;
  if (!worker) {
    try {
      worker = new Worker(new URL('./paint.worker.ts', import.meta.url), { type: 'module' });
    } catch { doWithout(); return onPage(job) as Promise<PaintAnswer[K]>; }
    worker.onmessage = (e: MessageEvent<PaintReply>) => {
      const msg = e.data;
      if (msg.kind === 'hello') { if (msg.protocol !== PAINT_PROTOCOL) doWithout(); return; }
      const w = waiting.get(msg.id);
      waiting.delete(msg.id);
      if (msg.kind === 'done') w?.resolve(msg.value as never); else w?.reject(new Error(msg.message));
    };
    worker.onerror = e => { e.preventDefault?.(); doWithout(); };
    worker.onmessageerror = doWithout;
  }
  const id = ++seq, to = worker;
  return new Promise<PaintAnswer[K]>((resolve, reject) => {
    waiting.set(id, { job, resolve: resolve as (v: never) => void, reject });
    to.postMessage({ ...job, id } as PaintRequest);
  });
}

/* ---------- Photos ---------- */

export interface OpenPhoto extends Reading {
  key: string;
  url: string;
  width: number;
  height: number;
  grid: { width: number; height: number };
}

const opened = new Map<string, Promise<OpenPhoto>>();

async function pixels(url: string): Promise<Omit<PhotoIn, 'key'>> {
  const bitmap = await createImageBitmap(await (await fetch(url)).blob());
  try {
    const at = (width: number, height: number) => {
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, width, height);
      return { width, height, rgba: ctx.getImageData(0, 0, width, height).data };
    };
    const k = Math.min(1, WORKING / Math.max(bitmap.width, bitmap.height)), width = Math.max(2, Math.round(bitmap.width * k)), height = Math.max(2, Math.round(bitmap.height * k));
    // The grid follows the stored picture's own size, so it is the one its cutout is kept on.
    const grid = gridFor(bitmap.width, bitmap.height);
    return { ...at(width, height), grid: at(grid.width, grid.height) };
  } finally {
    bitmap.close?.();
  }
}

/** Open a photo (a data URL or a file of this site) and find the people and faces in it. Asked again, the first answer is kept. */
export function openPhoto(url: string): Promise<OpenPhoto> {
  const have = opened.get(url);
  if (have) return have;
  const key = `photo-${++seq}`;
  const models = { person: new URL('models/person.bin', document.baseURI).href, face: new URL('models/face.bin', document.baseURI).href };
  const job = (async (): Promise<OpenPhoto> => {
    const p = await pixels(url);
    const reading = await ask<'photo'>({ kind: 'photo', photo: { key, ...p }, models });
    return { ...reading, key, url, width: p.width, height: p.height, grid: { width: p.grid.width, height: p.grid.height } };
  })();
  opened.set(url, job);
  job.catch(() => { if (opened.get(url) === job) opened.delete(url); });
  // Forget here what the bench forgets there.
  while (opened.size > KEPT) opened.delete(opened.keys().next().value!);
  return job;
}

/** Run a job on an open photo, opening it again first if the bench has let go of it. */
async function withPhoto<T>(photo: OpenPhoto, run: (key: string) => Promise<T>): Promise<T> {
  try { return await run(photo.key); } catch (e) {
    if (!(e instanceof Error) || e.message !== GONE) throw e;
    opened.delete(photo.url);
    return run((await openPhoto(photo.url)).key);
  }
}

/* ---------- Stacks ---------- */

/** The settings that change the plates themselves. Colours do not. */
export function shapeKey(s: Pick<ProjectSettings, 'paint' | 'relief' | 'materialThickness'>): string {
  const { ramp: _ramp, backer: _backer, ...shape } = s.paint;
  return JSON.stringify([shape, s.relief.finishedWidth, s.materialThickness]);
}

let last: { url: string; mask: Uint8Array | null; marks: Uint8Array | null; shape: string; out: StackOut } | null = null;

/** The plates for a photo at these settings. The last full answer is kept, so what is on screen is what gets cut. */
export async function makeStack(photo: OpenPhoto, mask: Uint8Array | null, marks: Uint8Array | null, settings: ProjectSettings, draft = false): Promise<StackOut> {
  const shape = shapeKey(settings);
  if (last && last.url === photo.url && last.mask === mask && last.marks === marks && last.shape === shape) return last.out;
  const input: Omit<StackIn, 'key'> = { mask, marks, paint: settings.paint, width: settings.relief.finishedWidth, thickness: settings.materialThickness, draft };
  const out = await withPhoto(photo, key => ask<'stack'>({ kind: 'stack', input: { ...input, key } }));
  if (!draft) last = { url: photo.url, mask, marks, shape, out };
  return out;
}

/** Work the marks out again for a cutout that has changed. */
export function findMarks(photo: OpenPhoto, mask: Uint8Array | null): Promise<Uint8Array> {
  return withPhoto(photo, key => ask<'marks'>({ kind: 'marks', key, mask }));
}
