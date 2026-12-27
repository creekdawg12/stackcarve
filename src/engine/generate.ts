import type { MeshModel, PipelineResult, ProjectSettings, ReliefBase } from '../types';
import { composeHeightmap, panelBase } from '../relief/heightmap';
import { reliefWarnings } from '../relief/checks';
import { resolveReliefSizing } from '../relief/sizing';
import { styleOf } from '../presets';
import { layerColours } from '../paint/ramps';
import type { PlateStack } from '../paint/plates';
import { runPipeline } from './pipeline';

export interface BuildSource {
  settings: ProjectSettings;
  mesh: MeshModel | null;
  reliefBase: ReliefBase | null;
  mask: Uint8Array | null;
  /** A painted portrait's plates, worked out beforehand (see paint/client.ts). */
  plates?: PlateStack | null;
}

/** True when the chosen source (photo or 3D model) is loaded and ready to slice. */
export function sourceReady(s: Pick<BuildSource, 'settings' | 'mesh' | 'reliefBase'>) {
  return s.settings.inputMode === 'relief' ? !!reliefBaseFor(s) : !!s.mesh;
}

/**
 * The depth a photo build is cut from. A whole panel of fins needs no picture: with none loaded,
 * the panel is all field and its base is an empty one of the panel's shape.
 */
export function reliefBaseFor(s: Pick<BuildSource, 'settings' | 'reliefBase'>): ReliefBase | null {
  if (s.reliefBase) return s.reliefBase;
  return s.settings.inputMode === 'relief' && s.settings.relief.field !== 'none' ? panelBase(s.settings.relief) : null;
}

/**
 * One place that turns the project into cut geometry, so Generate, session restore and tests
 * all compose the photo depth and resolve its size the same way.
 */
export async function buildResult(source: BuildSource): Promise<PipelineResult> {
  const { settings, mesh, reliefBase, mask, plates } = source;
  if (styleOf(settings) === 'painted') {
    if (!plates) throw new Error('Add a photo before generating slices.');
    const result = await runPipeline({ settings, plates });
    return { ...result, painted: { colours: layerColours(settings.paint.ramp, plates.layers.length), backer: settings.paint.backer, pieces: plates.layers.reduce((n, l) => n + l.length, 0) } };
  }
  if (settings.inputMode === 'relief') {
    const base = reliefBaseFor({ settings, reliefBase });
    if (!base) throw new Error('Load a photo before generating slices.');
    const heightmap = composeHeightmap(base, { settings: settings.relief, mask: base.blank ? null : mask, preview: false });
    const result = await runPipeline({ settings: resolveReliefSizing(settings, heightmap), heightmap });
    // A relief cut from the wrong depth wastes the sheet: say so at the top of the checks. An empty panel has no depth to get wrong.
    return { ...result, warnings: [...(base.blank ? [] : reliefWarnings(base, settings.relief, heightmap)), ...result.warnings] };
  }
  return runPipeline({ settings, mesh });
}

/** Pieces the build will be asked for before empty ends are dropped; cheap enough to run before every Generate. */
export function nominalCount(settings: ProjectSettings): number {
  if (styleOf(settings) === 'painted') return settings.paint.layers;
  const photo = settings.inputMode === 'relief';
  const mode = photo ? (settings.buildMode === 'slabs' ? 'slabs' : 'terraced') : settings.buildMode;
  const t = settings.materialThickness;
  if (mode === 'statue') return Math.max(1, Math.round(settings.targetHeight / t));
  if (mode === 'terraced') return Math.max(1, Math.round((photo ? settings.relief.depth : settings.wallArt.reliefDepth || settings.targetHeight) / t));
  const gap = Math.max(0, settings.wallArt.slabGap);
  // Slab direction changes which dimension is stacked; the larger of the two is a safe ceiling.
  const span = photo ? settings.relief.finishedWidth * 1.5 : settings.targetHeight;
  return Math.max(1, Math.round((span + gap) / (t + gap)));
}
