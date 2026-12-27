import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { aiFailure, aiSupported, estimateDepth, resetAi, webGpuAvailable } from '../relief/ai';
import { buildLuminanceBase, normalizeDepth, resampleGrid, suggestFloor } from '../relief/heightmap';
import { dataUrlToFile } from '../utils/files';
import { copyText, imagesFrom, readClipboardImages } from '../utils/clipboard';
import type { ReliefBase } from '../types';
import { styleOf } from '../presets';
import { buildPrompt, chatGptLink, cleanIdea, DEFAULT_TEMPLATES, type Takes } from './prompt';
import { buildModelPrompt, type ModelUse } from './modelPrompt';
import { intake, newId, quarter as cutQuarters } from './intake';
import { SUBJECT_WAVE_HEIGHT, topPick } from './judge';
import { clearTray, readPrefs, readTray, rememberOnDesign, wasOnDesign, writePrefs, writeTray, type DesignPrefs } from './storage';
import { TRAY_LIMIT, type Picture } from './types';
import { loadMeshFile } from '../mesh/loadMesh';
import type { MeshModel } from '../types';

/** What the stage shows in the Design step: the pictures side by side, or the bench for the one in use. */
export type DesignView = 'pictures' | 'tune';

interface DesignValue {
  idea: string;
  setIdea: (idea: string) => void;
  takes: Takes;
  setTakes: (takes: Takes) => void;
  /** The prompt text being used for this kind, edited or built in, with its {idea} placeholder. */
  template: string;
  /** True when the prompt has been edited away from the built-in one. */
  templateEdited: boolean;
  setTemplate: (text: string | null) => void;
  /** The finished prompt, idea filled in. */
  prompt: string;
  /** A ChatGPT address that opens with the prompt in the box. */
  link: string;
  /** True once the prompt for the idea as it stands has been handed over. */
  sent: boolean;
  /** Copy the prompt and note that it went out. The caller opens the link. */
  handOff: () => void;
  /** Copy the prompt and open ChatGPT in a new tab. */
  openChatGpt: () => void;
  copyPrompt: () => void;
  angled: boolean;
  setAngled: (angled: boolean) => void;

  /** The same idea on its way to a 3D model: a picture from ChatGPT, made to be turned into a mesh by an image-to-3D site. */
  model: ModelHandOff;

  pictures: Picture[];
  /** The picture the slicer is working from, if it is one of the tray's. */
  activeId: string | null;
  selectedId: string | null;
  select: (id: string | null) => void;
  view: DesignView;
  setView: (view: DesignView) => void;
  /** Pictures waiting for depth. */
  waiting: Picture[];
  addImages: (files: Blob[]) => Promise<void>;
  /** Read the clipboard from a button press. */
  paste: () => Promise<void>;
  judge: () => Promise<void>;
  use: (id: string) => Promise<void>;
  useTopPick: () => Promise<void>;
  remove: (id: string) => void;
  /** Turn one picture's depth inside out. */
  flipDepth: (id: string) => void;
  /** Empty the tray of everything except the picture in use. */
  removeOthers: () => void;
  /** Drop a picture by its image, when the saved session it belonged to is discarded. */
  forget: (dataUrl: string) => void;
  /** Cut one picture that is really a sheet of four into its quarters. */
  quarter: (id: string) => Promise<void>;
  /** The last sheet that was split, when it came apart into something other than four. */
  oddSplit: { count: number } | null;
  /** Throw away how that sheet was split and cut it into four equal quarters instead. */
  quarterLastSheet: () => Promise<void>;
  /** Empty the tray. With everything set, the idea goes too, for a fresh project. */
  clear: (everything?: boolean) => void;
  say: (status: string) => void;

  /** A 3D scan open in the scan view, to look at from the side wanted and add to the tray. */
  scan: { model: MeshModel; name: string } | null;
  openScan: (file: File) => Promise<void>;
  closeScan: () => void;
  /** Add pictures that arrive with depth and a cutout already made, such as views of a 3D scan. */
  addReady: (pictures: ReadyPicture[]) => void;
  /** Stop using the picture in use. On a panel, the subject goes and the fins and waves stay. */
  stopUsing: () => void;
}

/** The Model step's way in when there is no model file yet. */
export interface ModelHandOff {
  /** What the model is for, which changes what the picture has to show. */
  use: ModelUse;
  /** The finished prompt, idea filled in. */
  prompt: string;
  /** A ChatGPT address that opens with that prompt in the box. */
  link: string;
  /** True once the prompt for the idea as it stands has been handed over. */
  sent: boolean;
  /** Copy the prompt and note that it went out. The caller opens the link. */
  handOff: () => void;
  copyPrompt: () => void;
}

/** A picture with its depth and cutout already made, before it has a place in the tray. */
export type ReadyPicture = Pick<Picture, 'name' | 'dataUrl' | 'mimeType' | 'width' | 'height' | 'depth' | 'mask' | 'maskFrom'>;

const Ctx = createContext<DesignValue | null>(null);

const fileName = (p: Picture) => `${p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'picture'}.jpg`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** How long after the last change a reload still drops you back among the pictures. */
const RESUME_WINDOW_MS = 60 * 60 * 1000;
/** How long after a hand-off a lone picture is still taken for the sheet that was asked for. */
const ANSWER_WINDOW_MS = 3 * 60 * 60 * 1000;

export function DesignProvider({ children }: { children: React.ReactNode }) {
  const { settings, sourceAsset, reliefBase, mask, marks, mesh, step, dispatch } = useStore();
  const [prefs, setPrefs] = useState<DesignPrefs>(readPrefs);
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<DesignView>('pictures');
  const [loaded, setLoaded] = useState(false);
  // The last pasted sheet, kept so a split that came out wrong can be redone as plain quarters.
  const [lastSheet, setLastSheet] = useState<{ blob: Blob; ids: string[] } | null>(null);
  const [scan, setScan] = useState<{ model: MeshModel; name: string } | null>(null);

  // Async work reads the latest state through refs; closures would hold the state from when it started.
  const picturesRef = useRef(pictures); picturesRef.current = pictures;
  const activeRef = useRef(activeId); activeRef.current = activeId;
  const settingsRef = useRef(settings); settingsRef.current = settings;
  const prefsRef = useRef(prefs); prefsRef.current = prefs;
  const stepRef = useRef(step); stepRef.current = step;
  const hasPhotoRef = useRef(false); hasPhotoRef.current = !!reliefBase && sourceAsset?.kind === 'image';
  const hasMeshRef = useRef(false); hasMeshRef.current = !!mesh;
  const judging = useRef(false);

  const selectedRef = useRef(selectedId); selectedRef.current = selectedId;

  const say = useCallback((status: string) => dispatch({ type: 'busy', label: null, status }), [dispatch]);
  const patchPrefs = useCallback((patch: Partial<DesignPrefs>) => setPrefs(p => ({ ...p, ...patch })), []);
  useEffect(() => { const id = setTimeout(() => writePrefs(prefs), 300); return () => clearTimeout(id); }, [prefs]);

  const template = prefs.templates[prefs.takes] ?? DEFAULT_TEMPLATES[prefs.takes];
  const prompt = useMemo(() => buildPrompt(prefs.idea, prefs.takes, prefs.templates[prefs.takes]), [prefs.idea, prefs.takes, prefs.templates]);
  const link = useMemo(() => chatGptLink(prompt), [prompt]);
  const idea = cleanIdea(prefs.idea);
  const sent = !!idea && prefs.sentFor === idea;

  const handOff = useCallback(() => {
    void copyText(prompt);
    patchPrefs({ sentFor: idea, sentAt: Date.now() });
    say('Prompt copied. In ChatGPT, send it (paste it if the box is empty), copy the picture it makes, then come back and paste it here.');
  }, [idea, patchPrefs, prompt, say]);

  const openChatGpt = useCallback(() => {
    if (!idea) return say('Describe what to make first, then the prompt can be written.');
    // Both in the same tap: the copy first, while this page still has the focus a browser asks for,
    // then the new tab, opened straight from the tap so it is not treated as a pop-up.
    handOff();
    window.open(link, '_blank', 'noopener');
  }, [handOff, idea, link, say]);

  const copyPrompt = useCallback(() => {
    void copyText(prompt).then(ok => say(ok ? 'Prompt copied.' : 'Could not copy. Select the prompt text and copy it by hand.'));
  }, [prompt, say]);

  // The Model step's way in when there is no model file: the same idea, drawn to be turned into a mesh.
  const modelUse: ModelUse = settings.inputMode !== 'relief' && settings.buildMode === 'statue' ? 'statue' : 'wall';
  const modelPrompt = useMemo(() => buildModelPrompt(prefs.idea, modelUse), [prefs.idea, modelUse]);
  const modelLink = useMemo(() => chatGptLink(modelPrompt), [modelPrompt]);
  const modelSent = !!idea && prefs.modelSentFor === idea;

  const handOffModel = useCallback(() => {
    void copyText(modelPrompt);
    patchPrefs({ modelSentFor: idea, modelSentAt: Date.now() });
    say('Prompt copied. In ChatGPT, send it (paste it if the box is empty) and save the picture it makes. Step 2 turns that picture into a 3D file.');
  }, [idea, modelPrompt, patchPrefs, say]);

  const copyModelPrompt = useCallback(() => {
    void copyText(modelPrompt).then(ok => say(ok ? 'Prompt copied.' : 'Could not copy. Select the prompt text and copy it by hand.'));
  }, [modelPrompt, say]);

  const model = useMemo<ModelHandOff>(() => ({ use: modelUse, prompt: modelPrompt, link: modelLink, sent: modelSent, handOff: handOffModel, copyPrompt: copyModelPrompt }),
    [modelUse, modelPrompt, modelLink, modelSent, handOffModel, copyModelPrompt]);

  /** Make a tray picture the photo the slicer works from, carrying its depth and cutout across. */
  const activate = useCallback(async (p: Picture, nextView?: DesignView) => {
    let base: ReliefBase;
    try { base = p.depth ?? await buildLuminanceBase(dataUrlToFile(p.dataUrl, fileName(p))); }
    catch (e) { return say(`Could not open that picture (${e instanceof Error ? e.message : String(e)}).`); }
    const cutout = p.mask && p.mask.length === base.width * base.height ? p.mask : null;
    setActiveId(p.id);
    dispatch({ type: 'source', asset: { kind: 'image', name: fileName(p), mimeType: p.mimeType, dataUrl: p.dataUrl, sizeBytes: Math.round(p.dataUrl.length * 0.75) } });
    dispatch({ type: 'reliefBase', base, mask: cutout, marks: p.marks && p.marks.length === base.width * base.height ? p.marks : null });
    dispatch({ type: 'paint', value: { frame: p.frame ?? null } });
    const relief = { ...settingsRef.current.relief, source: p.depth ? 'depth' as const : 'luminance' as const, invert: false, depthFloor: 0 };
    // The wall plane and the invert switch set for the last picture would be wrong for this one; start it fresh.
    dispatch({ type: 'relief', value: {
      source: relief.source, invert: false, depthFloor: p.depth && cutout ? suggestFloor(base, cutout, relief) : 0,
      // On a wave panel, full-height waves would bury the subject: lower them so it stands clear.
      waveHeight: Math.min(relief.waveHeight, SUBJECT_WAVE_HEIGHT)
    } });
    if (nextView) setView(nextView);
  }, [dispatch, say]);

  const addImages = useCallback(async (files: Blob[]) => {
    const images = files.filter(f => f.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test((f as File).name ?? ''));
    if (!images.length) return;
    const room = TRAY_LIMIT - picturesRef.current.length;
    if (room <= 0) return say(`The tray holds ${TRAY_LIMIT} pictures. Remove some before adding more.`);
    const painted = styleOf(settingsRef.current) === 'painted';
    dispatch({ type: 'busy', label: 'Reading pictures', progress: 30, status: painted ? 'Opening the photo…' : 'Looking for the subject in each picture…' });
    try {
      const added: Picture[] = [];
      let sheets = 0;
      // A four-take prompt went out a short while ago and the tray is empty, so one picture coming
      // back whole is probably the sheet, drawn in a way that would not come apart on its own.
      const asked = prefsRef.current;
      const awaitingSheet = asked.takes === 'four' && !!asked.sentFor && Date.now() - asked.sentAt < ANSWER_WINDOW_MS && images.length === 1 && picturesRef.current.length === 0;
      for (const [i, file] of images.entries()) {
        const result = await intake(file, (file as File).name || `pasted-${i + 1}.png`, painted);
        if (result.split) sheets++;
        if (result.split || awaitingSheet) setLastSheet({ blob: file, ids: result.pictures.map(p => p.id) });
        added.push(...result.pictures);
      }
      const fit = added.slice(0, room);
      const before = picturesRef.current;
      setPictures([...before, ...fit]);
      if (stepRef.current !== 'source') dispatch({ type: 'step', value: 'source' });
      const full = added.length > fit.length ? ` The tray is full, so ${plural(added.length - fit.length, 'picture')} did not fit.` : '';
      if (painted) {
        // A photo is ready as it comes: put the first of these to work and keep any others beside it.
        await activate(fit[0]);
        setSelectedId(fit[0].id);
        dispatch({ type: 'busy', label: null, progress: 100, status: `${fit.length === 1 ? 'Photo' : plural(fit.length, 'photo')} added.${full}` });
        return;
      }
      const maybeSheet = awaitingSheet && !sheets && fit.length === 1;
      // One picture onto an empty bench is simply the photo to work on, as it always was.
      if (fit.length === 1 && before.length === 0 && !hasPhotoRef.current && !maybeSheet) {
        await activate(fit[0], 'tune');
        setSelectedId(fit[0].id);
        dispatch({ type: 'busy', label: null, progress: 100, status: fit[0].mask ? 'Picture added and its plain background cut away. Next: estimate depth.' : 'Picture added. Next: estimate depth, then cut out the subject.' });
        return;
      }
      setSelectedId(fit[0].id);
      setView('pictures');
      dispatch({
        type: 'busy', label: null, progress: 100,
        status: maybeSheet
          ? 'Picture added in one piece. If it holds four designs, cut it into quarters. If not, judge it to see how it will carve.'
          : `${sheets ? `Split the sheet into ${plural(fit.length, 'picture')}` : `${plural(fit.length, 'picture')} added`}. Judge them to see how each will carve.${full}`
      });
    } catch (e) {
      say(`Could not read that picture (${e instanceof Error ? e.message : String(e)}).`);
    }
  }, [activate, dispatch, say]);

  const paste = useCallback(async () => {
    const result = await readClipboardImages();
    if (!result.ok) return say(result.reason === 'unsupported'
      ? 'This browser cannot paste from a button. Press Ctrl+V, or drop the picture onto the page.'
      : 'The browser did not allow the paste. Press Ctrl+V with this page in front, or drop the picture here.');
    if (!result.images.length) return say('No picture on the clipboard. In ChatGPT, copy the image itself, then paste again.');
    await addImages(result.images.map((b, i) => new File([b], `pasted-${i + 1}.png`, { type: b.type })));
  }, [addImages, say]);

  /**
   * Estimate depth for these pictures, one after another, keeping the model loaded between them.
   * Resolves to the depth of each one that finished, and how it ended.
   */
  const estimate = useCallback(async (todo: Picture[], label: string): Promise<{ depths: Map<string, ReliefBase>; ended: 'done' | 'cancelled' | 'failed' | 'busy' }> => {
    const depths = new Map<string, ReliefBase>();
    if (judging.current) return { depths, ended: 'busy' };
    judging.current = true;
    dispatch({ type: 'busy', label, progress: 1, status: `Starting the depth model on ${webGpuAvailable() ? 'the GPU' : 'the CPU (slower)'}…` });
    let current: Picture | null = null;
    try {
      for (const [i, p] of todo.entries()) {
        current = p;
        setPictures(ps => ps.map(x => x.id === p.id ? { ...x, state: 'judging', error: undefined } : x));
        const of = todo.length > 1 ? `Picture ${i + 1} of ${todo.length}. ` : '';
        const out = await estimateDepth(dataUrlToFile(p.dataUrl, fileName(p)), (progress, status) => dispatch({ type: 'busy', label, progress: Math.round((i + progress / 100) / todo.length * 100), status: of + status }), { keepWorker: i < todo.length - 1 });
        const values = resampleGrid(normalizeDepth(out.values), out.width, out.height, p.width, p.height);
        const depth: ReliefBase = { source: 'depth', width: p.width, height: p.height, values };
        depths.set(p.id, depth);
        setPictures(ps => ps.map(x => x.id === p.id ? { ...x, depth, state: 'ready', error: undefined } : x));
        // The picture in use gets its depth on the bench too, with the wall plane fitted to it.
        if (activeRef.current === p.id) {
          const cutout = picturesRef.current.find(x => x.id === p.id)?.mask ?? null;
          dispatch({ type: 'reliefBase', base: depth });
          const relief = { ...settingsRef.current.relief, source: 'depth' as const, invert: false, depthFloor: 0 };
          dispatch({ type: 'relief', value: { source: 'depth', invert: false, depthFloor: cutout ? suggestFloor(depth, cutout, relief) : 0 } });
        }
      }
      dispatch({ type: 'busy', label: null, progress: 100 });
      return { depths, ended: 'done' };
    } catch (e) {
      const cancelled = e instanceof Error && e.message === 'Cancelled';
      const failed = current;
      if (failed) setPictures(ps => ps.map(x => x.id === failed.id ? { ...x, state: cancelled ? 'new' : 'failed', error: cancelled ? undefined : (e instanceof Error ? e.message : String(e)) } : x));
      say(aiFailure(label === 'Judging pictures' ? 'Judging' : 'Depth', e));
      return { depths, ended: cancelled ? 'cancelled' : 'failed' };
    } finally {
      resetAi();
      judging.current = false;
    }
  }, [dispatch, say]);

  const judge = useCallback(async () => {
    const todo = picturesRef.current.filter(p => !p.depth);
    if (!todo.length) return;
    if (!aiSupported()) return say('This browser cannot run the depth model (it needs Web Workers and OffscreenCanvas).');
    const { depths, ended } = await estimate(todo, 'Judging pictures');
    if (ended === 'done') say(`Judged ${plural(depths.size, 'picture')}. Tap one to see how it carves.`);
  }, [estimate, say]);

  const use = useCallback(async (id: string) => {
    let p = picturesRef.current.find(x => x.id === id);
    if (!p) return;
    if (styleOf(settingsRef.current) === 'painted') {
      // Layers that follow the light need nothing estimated first.
      await activate(p);
      setSelectedId(id);
      return say(`Using ${p.name}.`);
    }
    // Brightness is no stand-in for the shape of a drawn or photographed sculpture, so a picture
    // that has not been judged gets its depth estimated before it goes into use.
    let rough = '';
    if (!p.depth && aiSupported()) {
      const { depths, ended } = await estimate([p], 'Estimating depth');
      if (ended === 'cancelled' || ended === 'busy') return;
      const depth = depths.get(id);
      if (depth) p = { ...p, depth, state: 'ready' };
      else rough = ' Its depth could not be estimated, so brightness is standing in and the result will be rough. Try Estimate depth again.';
    } else if (!p.depth) {
      rough = ' This browser cannot estimate depth, so brightness is standing in and the result will be rough.';
    }
    // With depth and a cutout it is ready to slice; without, the bench is where those get made.
    const ready = !!p.depth && !!p.mask;
    await activate(p, ready ? undefined : 'tune');
    setSelectedId(id);
    say(ready ? `Using ${p.name}. Generate slices when you are ready.` : p.depth ? `Using ${p.name}. Next: cut out the subject.` : `Using ${p.name}.${rough}`);
  }, [activate, estimate, say]);

  /** Turn a picture's depth inside out, for the rare one the depth model reads the wrong way round. */
  const flipDepth = useCallback((id: string) => {
    const p = picturesRef.current.find(x => x.id === id);
    if (!p?.depth) return;
    const values = new Float32Array(p.depth.values.length);
    for (let i = 0; i < values.length; i++) values[i] = 1 - p.depth.values[i];
    const depth: ReliefBase = { ...p.depth, values };
    setPictures(ps => ps.map(x => x.id === id ? { ...x, depth } : x));
    if (activeRef.current === id) {
      dispatch({ type: 'reliefBase', base: depth });
      const relief = { ...settingsRef.current.relief, source: 'depth' as const, invert: false, depthFloor: 0 };
      dispatch({ type: 'relief', value: { source: 'depth', invert: false, depthFloor: p.mask ? suggestFloor(depth, p.mask, relief) : 0 } });
    }
    say(`Flipped the depth of ${p.name}: what was furthest is now closest.`);
  }, [dispatch, say]);

  const useTopPick = useCallback(async () => {
    const best = topPick(picturesRef.current, settingsRef.current);
    if (best) await use(best.id);
  }, [use]);

  const remove = useCallback((id: string) => {
    if (activeRef.current === id) return say('That picture is the one in use. Use another one first, then remove it.');
    setPictures(ps => ps.filter(p => p.id !== id));
    setSelectedId(s => s === id ? null : s);
  }, [say]);

  const removeOthers = useCallback(() => {
    const going = picturesRef.current.filter(p => p.id !== activeRef.current);
    if (!going.length) return;
    // Judged pictures took a while to make; ask before throwing that away.
    if (going.some(p => p.depth) && !window.confirm(`Remove ${plural(going.length, 'picture')} from the tray?`)) return;
    setPictures(ps => ps.filter(p => p.id === activeRef.current));
    setSelectedId(activeRef.current);
    setLastSheet(null);
    say(`Removed ${plural(going.length, 'picture')}.`);
  }, [say]);

  const forget = useCallback((dataUrl: string) => {
    setPictures(ps => ps.filter(p => p.dataUrl !== dataUrl || p.id === activeRef.current));
  }, []);

  /** Take pictures off the bench before they leave the tray, so the slicer is not left holding a photo that is gone. */
  const release = useCallback((ids: string[]) => {
    if (!activeRef.current || !ids.includes(activeRef.current)) return;
    setActiveId(null);
    dispatch({ type: 'source', asset: null });
    dispatch({ type: 'reliefBase', base: null, mask: null });
  }, [dispatch]);

  const stopUsing = useCallback(() => {
    if (!activeRef.current) return;
    const name = picturesRef.current.find(p => p.id === activeRef.current)?.name ?? 'the picture';
    release([activeRef.current]);
    const r = settingsRef.current.relief;
    const panel = r.field !== 'none';
    // The waves were lowered so the subject stood clear; with it gone they come back up.
    if (panel && r.waveHeight <= SUBJECT_WAVE_HEIGHT + 1e-6) dispatch({ type: 'relief', value: { waveHeight: 1 } });
    say(panel ? `Took ${name} off the panel. It is all fins and waves again, and the waves are back to full height.` : `Stopped using ${name}.`);
  }, [dispatch, release, say]);

  const openScan = useCallback(async (file: File) => {
    dispatch({ type: 'busy', label: 'Opening the 3D scan', progress: 30, status: `Reading ${file.name}…` });
    try {
      const model = await loadMeshFile(file);
      setScan({ model, name: file.name.replace(/\.[^.]+$/, '') || 'Scan' });
      if (stepRef.current !== 'source') dispatch({ type: 'step', value: 'source' });
      dispatch({ type: 'busy', label: null, progress: 100, status: 'Turn the scan until it looks the way it should come out of the wall, then add that view.' });
    } catch (e) {
      dispatch({ type: 'busy', label: null, status: `Could not open that 3D file (${e instanceof Error ? e.message : String(e)}).` });
    }
  }, [dispatch]);

  const closeScan = useCallback(() => setScan(null), []);

  const addReady = useCallback((ready: ReadyPicture[]) => {
    const room = TRAY_LIMIT - picturesRef.current.length;
    if (room <= 0) return say(`The tray holds ${TRAY_LIMIT} pictures. Remove some before adding more.`);
    const added: Picture[] = ready.slice(0, room).map(p => ({ ...p, id: newId(), position: null, state: p.depth ? 'ready' : 'new', addedAt: Date.now() }));
    setPictures(ps => [...ps, ...added]);
    setSelectedId(added[0].id);
    setView('pictures');
    say(`${plural(added.length, 'view')} added to the tray. ${added.length < ready.length ? 'The tray is full. ' : ''}Add another from a different side, or tap one to see how it carves.`);
  }, [say]);

  const quarter = useCallback(async (id: string) => {
    const p = picturesRef.current.find(x => x.id === id);
    if (!p) return;
    if (picturesRef.current.length + 3 > TRAY_LIMIT) return say(`The tray holds ${TRAY_LIMIT} pictures. Remove some before cutting this one up.`);
    try {
      const parts = await cutQuarters(dataUrlToFile(p.dataUrl, fileName(p)));
      release([id]);
      setPictures(ps => ps.flatMap(x => x.id === id ? parts : [x]));
      setSelectedId(parts[0].id);
      setView('pictures');
      say('Cut into four pictures. Judge them to see how each will carve.');
    } catch (e) {
      say(`Could not cut that picture up (${e instanceof Error ? e.message : String(e)}).`);
    }
  }, [release, say]);

  const quarterLastSheet = useCallback(async () => {
    if (!lastSheet) return;
    try {
      const parts = await cutQuarters(lastSheet.blob);
      const gone = new Set(lastSheet.ids);
      release(lastSheet.ids);
      setPictures(ps => [...ps.filter(x => !gone.has(x.id)), ...parts]);
      setLastSheet({ blob: lastSheet.blob, ids: parts.map(p => p.id) });
      setSelectedId(parts[0].id);
      setView('pictures');
      say('Cut the sheet into four quarters. Judge them to see how each will carve.');
    } catch (e) {
      say(`Could not cut that sheet up (${e instanceof Error ? e.message : String(e)}).`);
    }
  }, [lastSheet, release, say]);

  const clear = useCallback((everything = false) => {
    setPictures([]); setActiveId(null); setSelectedId(null); setView('pictures'); setLastSheet(null);
    if (everything) setPrefs(p => ({ ...p, idea: '', sentFor: '', sentAt: 0, modelSentFor: '', modelSentAt: 0 }));
    void clearTray();
  }, []);

  // Bring the tray back after a reload, and if the Design step was where things stood moments ago, go straight back to it.
  useEffect(() => {
    let cancelled = false;
    const resume = wasOnDesign();
    void readTray().then(saved => {
      if (cancelled) return;
      setLoaded(true);
      // Half way from an idea to a 3D file: a reload while away at ChatGPT or a 3D site comes back to the Model step.
      const asked = prefsRef.current;
      const awaitingModel = resume && !!asked.modelSentFor && Date.now() - asked.modelSentAt < RESUME_WINDOW_MS
        && settingsRef.current.inputMode !== 'relief' && !hasMeshRef.current && stepRef.current === 'plan';
      if (awaitingModel) {
        dispatch({ type: 'step', value: 'source' });
        dispatch({ type: 'busy', label: null, status: 'Your idea is still here. Bring the 3D file when it is ready.' });
      }
      if (!saved?.pictures.length) return;
      setPictures(now => {
        const have = new Set(now.map(p => p.dataUrl));
        return [...saved.pictures.filter(p => !have.has(p.dataUrl)), ...now];
      });
      setSelectedId(s => s ?? saved.selectedId ?? saved.pictures[0].id);
      if (!awaitingModel && resume && Date.now() - saved.savedAt < RESUME_WINDOW_MS && stepRef.current === 'plan' && !hasPhotoRef.current) {
        dispatch({ type: 'step', value: 'source' });
        dispatch({ type: 'busy', label: null, status: `Your ${plural(saved.pictures.length, 'picture')} from earlier ${saved.pictures.length === 1 ? 'is' : 'are'} still here.` });
      }
    });
    return () => { cancelled = true; };
  }, [dispatch]);

  // Save shortly after each change, and at once when the page is hidden: opening ChatGPT hides this
  // tab, and a tablet may drop a hidden tab without running another timer.
  const unsaved = useRef(false);
  const saveNow = useCallback(() => {
    writePrefs(prefsRef.current);
    if (!unsaved.current) return;
    unsaved.current = false;
    const tray = picturesRef.current;
    void (tray.length ? writeTray(tray, activeRef.current, selectedRef.current) : clearTray());
  }, []);
  useEffect(() => { if (loaded) rememberOnDesign(step === 'source'); }, [loaded, step]);
  useEffect(() => {
    if (!loaded) return;
    unsaved.current = true;
    const id = setTimeout(saveNow, 400);
    return () => clearTimeout(id);
  }, [loaded, pictures, activeId, selectedId, saveNow]);
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') saveNow(); };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', saveNow);
    return () => { document.removeEventListener('visibilitychange', onHide); window.removeEventListener('pagehide', saveNow); };
  }, [saveNow]);

  // Keep the tray and the bench telling the same story, whichever one changed.
  const frame = settings.paint.frame;
  useEffect(() => {
    if (!sourceAsset || sourceAsset.kind !== 'image' || !sourceAsset.dataUrl) { if (activeId) setActiveId(null); return; }
    const current = pictures.find(p => p.id === activeId);
    if (!current || current.dataUrl !== sourceAsset.dataUrl) {
      // With nothing else in the tray there is nothing to choose between: go straight to the bench.
      if (pictures.length <= 1) setView('tune');
      const match = pictures.find(p => p.dataUrl === sourceAsset.dataUrl);
      if (match) { setActiveId(match.id); return; }
      // A photo that came in another way (an opened project, a restored session) takes a place in the tray.
      const sized = reliefBase ? { width: reliefBase.width, height: reliefBase.height } : { width: 0, height: 0 };
      const depth = reliefBase?.source === 'depth' ? reliefBase : null;
      const cutout = reliefBase && mask && mask.length === reliefBase.width * reliefBase.height ? mask : null;
      const adopted: Picture = {
        id: newId(), name: sourceAsset.name.replace(/\.[a-z0-9]+$/i, '') || 'photo', position: null,
        dataUrl: sourceAsset.dataUrl, mimeType: sourceAsset.mimeType || 'image/jpeg', ...sized,
        depth, mask: cutout, maskFrom: cutout ? 'tool' : null, marks, frame, state: depth ? 'ready' : 'new', addedAt: Date.now()
      };
      setPictures(ps => [...ps, adopted]);
      setActiveId(adopted.id);
      setSelectedId(s => s ?? adopted.id);
      return;
    }
    if (!reliefBase) return;
    // What the bench did to the picture in use (new depth, a repainted cutout) goes back into the tray.
    const depthChanged = reliefBase.source === 'depth' && current.depth !== reliefBase;
    const maskChanged = current.mask !== mask;
    const sizeChanged = current.width !== reliefBase.width || current.height !== reliefBase.height;
    if (!depthChanged && !maskChanged && !sizeChanged && (current.marks ?? null) === marks && (current.frame ?? null) === frame) return;
    setPictures(ps => ps.map(p => p.id !== current.id ? p : {
      ...p,
      width: reliefBase.width, height: reliefBase.height,
      depth: reliefBase.source === 'depth' ? reliefBase : sizeChanged ? null : p.depth,
      mask, maskFrom: mask ? (maskChanged ? 'tool' : p.maskFrom) : null, marks, frame,
      state: reliefBase.source === 'depth' ? 'ready' : p.state
    }));
  }, [sourceAsset, reliefBase, mask, marks, frame, activeId, pictures]);

  // Ctrl+V anywhere in the Design step drops the copied picture into the tray.
  const photoStep = step === 'source' && settings.inputMode === 'relief';
  useEffect(() => {
    if (!photoStep) return;
    const onPaste = (e: ClipboardEvent) => {
      const images = imagesFrom(e.clipboardData);
      if (!images.length) return;
      e.preventDefault();
      void addImages(images);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [addImages, photoStep]);

  const waiting = useMemo(() => pictures.filter(p => !p.depth), [pictures]);
  // Only while every picture from that sheet is still in the tray, and it did not come out as four.
  const oddSplit = useMemo(() => {
    if (!lastSheet) return null;
    const still = lastSheet.ids.filter(id => pictures.some(p => p.id === id)).length;
    return still === lastSheet.ids.length && still !== 4 ? { count: still } : null;
  }, [lastSheet, pictures]);

  const value = useMemo<DesignValue>(() => ({
    idea: prefs.idea, setIdea: v => patchPrefs({ idea: v }),
    takes: prefs.takes, setTakes: v => patchPrefs({ takes: v }),
    template, templateEdited: prefs.templates[prefs.takes] != null,
    setTemplate: text => setPrefs(p => ({ ...p, templates: { ...p.templates, [p.takes]: text == null || text === DEFAULT_TEMPLATES[p.takes] ? undefined : text } })),
    prompt, link, sent, handOff, openChatGpt, copyPrompt,
    angled: prefs.angled, setAngled: v => patchPrefs({ angled: v }),
    model,
    pictures, activeId, selectedId, select: setSelectedId, view, setView, waiting,
    addImages, paste, judge, use, useTopPick, remove, flipDepth, removeOthers, forget, quarter, oddSplit, quarterLastSheet, clear, say,
    scan, openScan, closeScan, addReady, stopUsing
  }), [prefs, patchPrefs, template, prompt, link, sent, handOff, openChatGpt, copyPrompt, model, pictures, activeId, selectedId, view, waiting, addImages, paste, judge, use, useTopPick, remove, flipDepth, removeOthers, forget, quarter, oddSplit, quarterLastSheet, clear, say,
    scan, openScan, closeScan, addReady, stopUsing]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDesign() {
  const value = useContext(Ctx);
  if (!value) throw new Error('useDesign must be inside DesignProvider');
  return value;
}
