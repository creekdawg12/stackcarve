import type { ProjectSettings, ReliefBase, ReliefSettings } from '../types';
import { composeHeightmap, subjectBox, suggestFloor } from '../relief/heightmap';
import { fieldFromHeightmap, type FrontField } from '../plan/field';
import { estimatePlan, type Plan } from '../plan/plan';
import { scoreField, type Scores } from './score';
import type { Picture } from './types';

export interface Judgement {
  /** The picture as the slicer would see it at this brief. */
  field: FrontField;
  plan: Plan;
  scores: Scores;
}

/** The most the waves rise, as a share of the depth, once a subject is on the panel: enough to read, low enough to stand clear of. */
export const SUBJECT_WAVE_HEIGHT = 0.3;

/** The photo settings a picture is judged with: the project's curve, and a wall plane fitted to this picture. */
export function reliefFor(picture: Picture, settings: ProjectSettings): ProjectSettings['relief'] {
  // The invert switch belongs to the picture in use; a picture in the tray is judged as its depth stands.
  // On a panel, waves at full height would bury the subject; judge it on the low waves it will be given in use.
  const base = { ...settings.relief, source: 'depth' as const, invert: false, depthFloor: 0, waveHeight: Math.min(settings.relief.waveHeight, SUBJECT_WAVE_HEIGHT) };
  if (!picture.depth) return base;
  return { ...base, depthFloor: suggestFloor(picture.depth, picture.mask, base) };
}

/**
 * On a panel, a picture becomes a subject rising out of the fins, so it is scored as that subject:
 * cut out on its own, at the size it is placed at. Scoring the whole panel would grade the waves.
 */
export function subjectScores(settings: ProjectSettings, relief: ReliefSettings, base: ReliefBase, mask: Uint8Array | null): Scores {
  const box = subjectBox(relief, base.width, base.height);
  const alone: ReliefSettings = { ...relief, field: 'none', sizeTo: 'frame', finishedWidth: box.widthIn };
  const composed = composeHeightmap(base, { settings: alone, mask, preview: false });
  return scoreField({ ...settings, inputMode: 'relief', relief: alone }, fieldFromHeightmap(composed, alone.backgroundThreshold));
}

/**
 * Judge a field that is already composed (the picture in use shares the plan's own field). On a
 * panel, pass the picture's depth and cutout so the subject is scored on its own.
 */
export function judgeField(settings: ProjectSettings, field: FrontField, subject?: { base: ReliefBase; mask: Uint8Array | null } | null): Judgement {
  const scores = subject && settings.relief.field !== 'none'
    ? subjectScores(settings, settings.relief, subject.base, subject.mask)
    : scoreField(settings, field);
  return { field, plan: estimatePlan(settings, field), scores };
}

const cache = new WeakMap<Picture, { settings: ProjectSettings; result: Judgement }>();

/**
 * How one picture carves at the current brief. Null until the picture has depth. Results are kept
 * per picture and reused until the brief changes, so a grid of tiles costs one pass each.
 */
export function judgePicture(picture: Picture, settings: ProjectSettings): Judgement | null {
  if (!picture.depth) return null;
  const hit = cache.get(picture);
  if (hit && hit.settings === settings) return hit.result;
  const relief = reliefFor(picture, settings);
  const composed = composeHeightmap(picture.depth, { settings: relief, mask: picture.mask, preview: false });
  const field = fieldFromHeightmap(composed, relief.backgroundThreshold);
  // Scored as a photo build whatever the project is set to right now.
  const result = judgeField({ ...settings, inputMode: 'relief', relief }, field, { base: picture.depth, mask: picture.mask });
  cache.set(picture, { settings, result });
  return result;
}

/** The picture that carves best among those judged, or null when none has been. */
export function topPick(pictures: Picture[], settings: ProjectSettings): Picture | null {
  let best: Picture | null = null, bestRank = -Infinity;
  for (const p of pictures) {
    const j = judgePicture(p, settings);
    if (j && j.scores.rank > bestRank) { best = p; bestRank = j.scores.rank; }
  }
  return best;
}
