import { DEFAULT_SETTINGS } from './defaults';
import type { ProjectSettings } from './types';

export type StyleId = 'wavewall' | 'plaque' | 'lineart' | 'stack' | 'statue' | 'painted';

export interface StyleDef {
  id: StyleId;
  label: string;
  /** One line under the picker saying what the finished piece is. */
  blurb: string;
  /** Statues cannot be made from a flat photo. */
  needsModel?: boolean;
  /** A different kind of piece, with its own size: left out when styles are compared for one source. */
  apart?: boolean;
  /** Settings to change when this style is picked. Size, depth and stock survive a switch between wall-art styles. */
  apply: (s: ProjectSettings) => Partial<ProjectSettings>;
}

const WALL_ART_CUT = { wallThickness: 0.75, overlapMargin: 0.375, minFeature: 0.25, partGap: 0.3 } as const;

/** The hole a new spaced-slab project is drawn with: a clearance fit for 1/4 in threaded rod. */
export const SPACED_ROD_HOLE = 0.28125;

/** A gap about one and a half slabs wide reads as lines with air between them. To the sixteenth. */
export function spacedGap(thickness: number): number {
  return Math.max(0.125, Math.round(thickness * 1.5 * 16) / 16);
}

/**
 * How far a relief stands off the wall, as a share of its width. A real head cut off at the ears
 * is a little over half as deep as it is wide; that depth is what makes slabs read as a form.
 */
export const DEPTH_CHOICES = [
  { id: 'low', label: 'Low relief', share: 0.15 },
  { id: 'deep', label: 'Deep', share: 0.3 },
  { id: 'half', label: 'Half round', share: 0.5 }
] as const;

/** A relief depth for a width, to the quarter inch. */
export function depthFor(width: number, share: number): number {
  return Math.max(0.5, Math.round(width * share * 4) / 4);
}

/** The depth slabs standing apart open with: half the width, and no deeper than a foot unless asked. */
export function spacedDepth(width: number): number {
  return Math.min(12, depthFor(width, 0.5));
}

/** The depth a style opens with when nobody has typed one. */
function openingDepth(id: StyleId, s: ProjectSettings): number {
  if (id === 'lineart') return spacedDepth(s.relief.finishedWidth);
  if (id === 'wavewall') return 4;
  if (id === 'plaque') return s.buildMode === 'statue' ? 2.5 : 3;
  return 3;
}

/**
 * Depth on entering a style. While nobody has typed a depth it is the style's own, because the
 * styles differ: slabs standing apart want a deep form, a plaque a few layers. A typed depth is
 * kept from style to style, as size and stock are.
 */
function depthOn(id: StyleId, s: ProjectSettings): { depth: number; depthAuto: boolean } {
  return s.buildMode === 'statue' || s.relief.depthAuto
    ? { depth: openingDepth(id, s), depthAuto: true }
    : { depth: s.relief.depth, depthAuto: false };
}

/** Stock and size that only reset when the piece changes kind (statue to wall art or back). */
function wallArtBasics(s: ProjectSettings): Partial<ProjectSettings> {
  if (s.buildMode !== 'statue') return {};
  return { materialThickness: 0.25, targetHeight: 20 };
}

/** The painted portrait's own stock: twelve layers this thin make a stack an inch and a half deep. */
const PAINTED_STOCK = 0.125;

/**
 * Settings as another style should find them. Layers that follow the light, and stock as thin as they
 * are cut from, belong to the painted portrait alone; size and stock otherwise survive the switch.
 */
function leavingPainted(s: ProjectSettings): Partial<ProjectSettings> {
  if (s.relief.layering !== 'light') return {};
  return { materialThickness: s.materialThickness < 0.1875 ? 0.25 : s.materialThickness, relief: { ...s.relief, layering: 'depth' } };
}

/** How far a painted portrait's layers stand off its board. */
export function paintedDepth(s: Pick<ProjectSettings, 'paint' | 'materialThickness'>): number {
  return s.paint.layers * s.materialThickness;
}

const STYLE_LIST: StyleDef[] = [
  {
    id: 'lineart', label: 'Line-art slabs',
    blurb: 'Thin slabs on edge with air between them, like a sliced sculpture. Threaded rods run through the slabs and spacers hold them apart.',
    apply: s => {
      // Coming from another style, start from the look itself: a gap wider than the slab, no board behind, slim rods.
      const fresh = styleOf(s) !== 'lineart';
      const basics = wallArtBasics(s);
      const t = basics.materialThickness ?? s.materialThickness;
      return {
        ...basics, ...WALL_ART_CUT, buildMode: 'slabs', hollowEnabled: false,
        relief: { ...s.relief, ...depthOn('lineart', s), baseDepth: 1, field: 'none' },
        wallArt: {
          ...s.wallArt, mount: 'rods', backZoneDepth: 1,
          backerPlate: fresh ? false : s.wallArt.backerPlate,
          slabGap: fresh || s.wallArt.slabGap <= 0 ? spacedGap(t) : s.wallArt.slabGap,
          rodHoleDiameter: fresh && Math.abs(s.wallArt.rodHoleDiameter - DEFAULT_SETTINGS.wallArt.rodHoleDiameter) < 1e-6 ? SPACED_ROD_HOLE : s.wallArt.rodHoleDiameter,
          slabDirection: s.buildMode === 'slabs' ? s.wallArt.slabDirection : 'vertical'
        }
      };
    }
  },
  {
    id: 'wavewall', label: 'Wave wall', apart: true,
    blurb: 'A whole panel of fins tapped into a slotted backer board. Waves on their own, or a subject rising out of them. No picture needed.',
    apply: s => {
      const fresh = styleOf(s) !== 'wavewall';
      // Fins this deep want stock that will not flex, and a gap about as wide as the fin.
      const stock = fresh && s.materialThickness < 0.375 ? 0.5 : s.materialThickness;
      return {
        ...WALL_ART_CUT, inputMode: 'relief', buildMode: 'slabs', hollowEnabled: false, materialThickness: stock,
        relief: {
          ...s.relief, field: s.relief.field === 'none' ? 'waves' : s.relief.field, sizeTo: 'frame',
          ...(fresh ? { finishedWidth: Math.max(s.relief.finishedWidth, 36), ...(s.relief.depthAuto ? depthOn('wavewall', s) : { depth: Math.max(s.relief.depth, 4) }), baseDepth: 1.25 } : {})
        },
        wallArt: {
          ...s.wallArt, mount: 'slots', backerPlate: false, slabDirection: fresh ? 'vertical' : s.wallArt.slabDirection,
          slabGap: fresh ? stock : s.wallArt.slabGap
        }
      };
    }
  },
  {
    id: 'painted', label: 'Painted portrait', apart: true,
    blurb: 'A photo cut into thin layers by its light and shade, painted dark to light and glued up on a board. Best with a face lit from one side.',
    apply: s => {
      const fresh = styleOf(s) !== 'painted';
      return {
        ...wallArtBasics(s), ...WALL_ART_CUT, inputMode: 'relief', buildMode: 'terraced', hollowEnabled: false,
        // Small pieces are the point here: around the eyes they are a quarter inch or so across.
        minFeature: 0.06,
        materialThickness: fresh ? PAINTED_STOCK : s.materialThickness,
        relief: { ...s.relief, layering: 'light', field: 'none', ...(fresh ? { finishedWidth: Math.max(s.relief.finishedWidth, 24) } : {}) },
        wallArt: { ...s.wallArt, mount: 'rods', slabGap: 0, backerPlate: false }
      };
    }
  },
  {
    id: 'plaque', label: 'Face plaque',
    blurb: 'Layers flat against the wall, stepping toward you like a contour map.',
    apply: s => ({
      ...wallArtBasics(s), ...WALL_ART_CUT, buildMode: 'terraced', hollowEnabled: true,
      relief: { ...s.relief, ...depthOn('plaque', s), baseDepth: 1, field: 'none' },
      wallArt: { ...s.wallArt, mount: 'rods', slabGap: 0, basePlate: true }
    })
  },
  {
    id: 'stack', label: 'Solid slabs',
    blurb: 'Slabs on edge, touching, for a solid carved look. Hollowed inside to save wood.',
    apply: s => ({
      ...wallArtBasics(s), ...WALL_ART_CUT, buildMode: 'slabs', hollowEnabled: true,
      relief: { ...s.relief, ...depthOn('stack', s), baseDepth: 1, field: 'none' },
      wallArt: {
        ...s.wallArt, mount: 'rods', slabGap: 0, backerPlate: false,
        slabDirection: s.buildMode === 'slabs' ? s.wallArt.slabDirection : 'horizontal'
      }
    })
  },
  {
    id: 'statue', label: 'Statue', needsModel: true,
    blurb: 'A free-standing stack sliced from a 3D model, aligned on two dowels.',
    apply: s => ({
      inputMode: 'mesh', buildMode: 'statue', hollowEnabled: true, wallThickness: 0.75, overlapMargin: 0.5, minFeature: 0.125, partGap: 0.5,
      ...(s.buildMode === 'statue' ? {} : { materialThickness: 0.75, targetHeight: 12 })
    })
  }
];

/** Every style, each starting from settings that have left the painted portrait behind. */
export const STYLES: StyleDef[] = STYLE_LIST.map(style => style.id === 'painted' ? style : {
  ...style, apply: s => { const start = leavingPainted(s); return { ...start, ...style.apply({ ...s, ...start }) }; }
});

/** Which style the current settings amount to. Derived, so it can never disagree with the build. */
export function styleOf(s: ProjectSettings): StyleId {
  const mode = s.inputMode === 'relief' && s.buildMode === 'statue' ? 'terraced' : s.buildMode;
  if (mode === 'statue') return 'statue';
  if (mode === 'terraced') return s.inputMode === 'relief' && s.relief.layering === 'light' ? 'painted' : 'plaque';
  if (s.wallArt.mount === 'slots') return 'wavewall';
  return s.wallArt.slabGap > 0 ? 'lineart' : 'stack';
}

export function applyStyle(s: ProjectSettings, id: StyleId): ProjectSettings {
  const style = STYLES.find(x => x.id === id);
  return style ? { ...s, ...style.apply(s) } : s;
}

/** What a brand-new project opens with: line-art wall art from a photo, the most common build. */
export const START_SETTINGS: ProjectSettings = applyStyle({ ...DEFAULT_SETTINGS, inputMode: 'relief', hollowEnabled: true }, 'lineart');
