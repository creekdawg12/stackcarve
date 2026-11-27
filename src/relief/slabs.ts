import type { Polyline, ProjectSettings, SlabDirection } from '../types';
import { simplifyRdp } from '../geometry/polygon';
import { regionsFromLoops, type SectionRegion } from '../mesh/slice';
import type { HeightmapData } from './heightmap';

export interface HeightmapSlabOptions {
  finishedWidth: number;
  /** Depth of the closest point off the wall, in inches. */
  reliefDepth: number;
  /** Minimum depth inside the silhouette, in inches. */
  baseDepth: number;
  thickness: number;
  gap: number;
  direction: SlabDirection;
  backgroundThreshold: number;
  simplifyTolerance: number;
  minFeature: number;
  /** Runs whose cut area is below this are dropped, in square inches. */
  minIslandArea?: number;
  /** How the slabs fill the span they are stacked across. Default 'round'. */
  fill?: SlabFill;
  /** Span kept clear at each end of the stack when the fill is not 'round': a backer board's border. */
  border?: number;
}

/**
 * How slabs are laid out across the span they stack along.
 *   round:  as many as come closest to the span at the asked gap, from its start (a subject's ends are trimmed anyway)
 *   inside: as many as fit inside the span at the asked gap, centred, so the piece is never wider than asked
 *   exact:  as many as fit, with the gaps opened a hair so the first and last slab land on the borders
 */
export type SlabFill = 'round' | 'inside' | 'exact';

export interface SlabLayout {
  count: number;
  /** Centre to centre of neighbouring slabs. */
  pitch: number;
  /** Where the first slab's near face sits, from the start of the span. */
  start: number;
}

export function slabLayout(span: number, thickness: number, gap: number, fill: SlabFill = 'round', border = 0): SlabLayout {
  const g = Math.max(0, gap);
  const nominal = thickness + g;
  if (fill === 'round') return { count: Math.max(1, Math.round((span + g) / nominal)), pitch: nominal, start: 0 };
  const room = Math.max(thickness, span - 2 * Math.max(0, border));
  const count = Math.max(1, Math.floor((room + g) / nominal + 1e-6));
  const pitch = fill === 'exact' && count > 1 ? Math.max(nominal, (room - thickness) / (count - 1)) : nominal;
  return { count, pitch, start: Math.max(0, (span - ((count - 1) * pitch + thickness)) / 2) };
}

/** A whole panel fills its width exactly in a slotted backer; on rods the spacers keep their round length. */
export function slabFillFor(settings: ProjectSettings): SlabFill {
  if (settings.inputMode !== 'relief' || settings.relief.field === 'none') return 'round';
  return settings.wallArt.mount === 'slots' ? 'exact' : 'inside';
}

/**
 * How far a slotted backer reaches past the outer fins: one gap, so the board shows at the ends as
 * it does between fins, and never less than 3/8 in so the outer slots keep a wall of board.
 */
export function slotBorder(settings: ProjectSettings): number {
  return Math.max(0.375, settings.wallArt.slabGap);
}

/** The border a whole panel keeps clear inside its own width, so the backer is exactly as wide as asked. */
export function panelBorder(settings: ProjectSettings): number {
  return slabFillFor(settings) === 'exact' ? slotBorder(settings) : 0;
}

export interface HeightmapSlabs {
  sections: SectionRegion[][];
  /** Drawing y of the flat back edge (always 0 here). */
  backY: number;
  finishedHeight: number;
  /** Total extent along the stacking direction, gaps included. */
  stackExtent: number;
  /** Centre to centre of neighbouring slabs. Wider than thickness plus gap when the fill is exact. */
  pitch: number;
  /** How far the deepest point of any slab stands off the back edge, before the outline is simplified. */
  deepest: number;
}

/**
 * Cut a photo heightmap into slabs. Each slab's outline is the depth profile along a band of the
 * image (rows for horizontal slabs, columns for vertical), closed along the flat back at y = 0.
 *
 * Drawing frame, matching the mesh slab convention (top face up on the machine, next slab covers it):
 *   horizontal: x = across the wall with the viewer's right at -x, y = depth off the wall
 *   vertical:   x = up the wall, y = depth off the wall
 */
export function slabsFromHeightmap(map: HeightmapData, o: HeightmapSlabOptions): HeightmapSlabs {
  const { width, height, values } = map;
  const sx = o.finishedWidth / Math.max(1, width - 1);
  const finishedHeight = (height - 1) * sx;
  const stackSpan = o.direction === 'horizontal' ? finishedHeight : o.finishedWidth;
  const { count, pitch, start: lead } = slabLayout(stackSpan, o.thickness, o.gap, o.fill, o.border);
  // Along a slab, the picture runs from 0 up to its height (vertical) or across its width about 0 (horizontal).
  const runMin = o.direction === 'horizontal' ? -o.finishedWidth / 2 : 0;
  const runMax = o.direction === 'horizontal' ? o.finishedWidth / 2 : finishedHeight;
  let deepest = 0;
  const depthSpan = Math.max(0, o.reliefDepth - o.baseDepth);
  const inside = (v: number) => v >= o.backgroundThreshold;
  const depthOf = (v: number) => o.baseDepth + Math.max(0, Math.min(1, (v - o.backgroundThreshold) / Math.max(1e-6, 1 - o.backgroundThreshold))) * depthSpan;

  const sections: SectionRegion[][] = [];
  for (let i = 0; i < count; i++) {
    const bandStart = lead + i * pitch;
    const bandEnd = Math.min(stackSpan, bandStart + o.thickness);
    // Pixel band covered by this slab along the stacking axis.
    let b0: number, b1: number;
    if (o.direction === 'horizontal') {
      // Image row 0 is the top of the wall; slabs count from the bottom.
      b0 = Math.max(0, Math.floor((height - 1) - bandEnd / sx));
      b1 = Math.min(height - 1, Math.ceil((height - 1) - bandStart / sx));
    } else {
      b0 = Math.max(0, Math.floor(bandStart / sx));
      b1 = Math.min(width - 1, Math.ceil(bandEnd / sx));
    }
    if (b1 < b0) { sections.push([]); continue; }

    const samples = o.direction === 'horizontal' ? width : height;
    const profile = new Float32Array(samples);
    const present = new Uint8Array(samples);
    for (let s = 0; s < samples; s++) {
      let best = -1;
      for (let b = b0; b <= b1; b++) {
        const v = o.direction === 'horizontal' ? values[b * width + s] : values[s * width + b];
        if (inside(v) && v > best) best = v;
      }
      if (best >= 0) { present[s] = 1; profile[s] = depthOf(best); }
    }
    // Bridge short breaks (mask noise) and drop specks so a slab is a few solid runs, not confetti.
    const bridgeSamples = Math.max(1, Math.round(Math.max(o.minFeature * 2, 0.5) / sx));
    const minRunSamples = Math.max(1, Math.round(o.minFeature / sx));
    for (let s = 0; s < samples; s++) {
      if (present[s]) continue;
      let e = s;
      while (e < samples && !present[e]) e++;
      const gapLen = e - s;
      if (s > 0 && e < samples && gapLen <= bridgeSamples) {
        for (let k = s; k < e; k++) { present[k] = 1; profile[k] = o.baseDepth; }
      }
      s = e;
    }
    for (let s = 0; s < samples; s++) {
      if (!present[s]) continue;
      let e = s;
      while (e < samples && present[e]) e++;
      if (e - s < minRunSamples) for (let k = s; k < e; k++) present[k] = 0;
      s = e;
    }
    // Drawing x for sample s.
    const xAt = (s: number) => o.direction === 'horizontal'
      ? o.finishedWidth / 2 - s * sx          // mirror: viewer's right is -x
      : (height - 1 - s) * sx;                // up the wall

    const loops: Polyline[] = [];
    let s = 0;
    while (s < samples) {
      if (!present[s]) { s++; continue; }
      const start = s;
      while (s < samples && present[s]) s++;
      const end = s - 1;
      const run = end - start + 1;
      if (run * sx < o.minFeature) continue;
      let runArea = 0;
      for (let k = start; k <= end; k++) runArea += profile[k] * sx;
      if (runArea < (o.minIslandArea ?? 0)) continue;
      // A run covers its samples and half a cell beyond each end, but never past the picture's edge,
      // so a slab that spans the whole picture is exactly as long as the picture. x falls as s rises.
      const half = sx / 2;
      const xs = Math.min(runMax, xAt(start) + half);
      const xe = Math.max(runMin, xAt(end) - half);
      const front: Polyline = [];
      for (let k = start; k <= end; k++) { front.push({ x: xAt(k), y: profile[k] }); if (profile[k] > deepest) deepest = profile[k]; }
      const outline: Polyline = [{ x: xs, y: 0 }, { x: xs, y: profile[start] }, ...simplifyRdp(front, o.simplifyTolerance), { x: xe, y: profile[end] }, { x: xe, y: 0 }];
      loops.push(dedupe(outline));
    }
    sections.push(regionsFromLoops(loops));
  }
  return { sections, backY: 0, finishedHeight, stackExtent: (count - 1) * pitch + o.thickness, pitch, deepest };
}

function dedupe(poly: Polyline): Polyline {
  const out: Polyline = [];
  for (const p of poly) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(last.x - p.x, last.y - p.y) > 1e-6) out.push(p);
  }
  return out;
}
