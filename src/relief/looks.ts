import type { ReliefSettings, WavePattern } from '../types';

/**
 * Named starting points for a wave wall: a surface pattern with the settings that show it at its
 * best. Picking one changes only the surface; the panel's size, depth and stock stay as they are.
 */
export interface Look {
  id: string;
  label: string;
  /** One line under the tile. */
  blurb: string;
  /** The surface settings this look sets. A flat look sets the field and nothing else. */
  relief: Pick<ReliefSettings, 'field'> & Partial<Pick<ReliefSettings, 'wavePattern' | 'waveCount' | 'waveAngle'>>;
}

const waves = (wavePattern: WavePattern, waveCount: number, waveAngle = 75): Look['relief'] => ({ field: 'waves', wavePattern, waveCount, waveAngle });

export const LOOKS: Look[] = [
  { id: 'ocean', label: 'Ocean swell', blurb: 'Long rolling bands that drift and bend.', relief: waves('swell', 1.5, 75) },
  { id: 'rollers', label: 'Slanted swell', blurb: 'Waves running across the fins on the slant.', relief: waves('swell', 1.8, 42) },
  { id: 'sand', label: 'Wind on sand', blurb: 'Fine ripples, steep on one side.', relief: waves('sand', 5, 80) },
  { id: 'lake', label: 'Lake ripple', blurb: 'Rings spreading from one spot.', relief: waves('rings', 4) },
  { id: 'crossing', label: 'Crossing seas', blurb: 'Two wave trains meeting.', relief: waves('ripple', 2.2, 80) },
  { id: 'current', label: 'Current', blurb: 'Lines that swirl like grain.', relief: waves('flow', 2.2, 70) },
  { id: 'drape', label: 'Silk drape', blurb: 'Folds that open toward the bottom.', relief: waves('folds', 3) },
  { id: 'canyon', label: 'Canyon layers', blurb: 'Ledges stepping up like strata.', relief: waves('terraces', 1.1, 72) },
  { id: 'ridges', label: 'Ridges', blurb: 'Mountain country from the air.', relief: waves('ridges', 1.3, 70) },
  { id: 'stones', label: 'River stones', blurb: 'Rounded stones set close.', relief: waves('stones', 2.2) },
  { id: 'dunes', label: 'Dunes', blurb: 'Soft hills with no repeat.', relief: waves('dunes', 2.4, 65) },
  { id: 'flat', label: 'Flat field', blurb: 'Even fins, for a subject to rise from.', relief: { field: 'flat' } }
];

/** The look the surface settings amount to, or null once they have been changed by hand. */
export function lookOf(r: Pick<ReliefSettings, 'field' | 'wavePattern' | 'waveCount' | 'waveAngle'>): Look | null {
  if (r.field === 'none') return null;
  if (r.field === 'flat') return LOOKS.find(l => l.relief.field === 'flat') ?? null;
  return LOOKS.find(l => l.relief.field === 'waves' && l.relief.wavePattern === r.wavePattern
    && Math.abs((l.relief.waveCount ?? 0) - r.waveCount) < 0.01 && Math.abs((l.relief.waveAngle ?? 0) - r.waveAngle) < 0.5) ?? null;
}

/** Surface settings for a look. The seed stays, so a look you shuffled keeps its variation. */
export function lookRelief(look: Look): Partial<ReliefSettings> {
  return { ...look.relief };
}
