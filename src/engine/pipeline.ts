import type { BuildMode, MeshModel, Part2D, PipelineResult, Polyline, ProjectSettings, RodInfo, SliceLayer, WarningItem } from '../types';
import { area, bounds } from '../geometry/polygon';
import { prepareGeometry, regionsFromLoops, sectionGeometry, type SectionRegion } from '../mesh/slice';
import { marchingSquares, type HeightmapData } from '../relief/heightmap';
import { panelBorder, slabFillFor, slabsFromHeightmap, slotBorder } from '../relief/slabs';
import { applyHollowing } from './hollow';
import { intersectPolygons, offsetPolygons } from '../geometry/clipper';
import { placeDowels } from './dowels';
import { buildEtch } from './hershey';
import { nestParts } from './nest';
import { backStrip, clipRegionsToBack, coveredZone, fillEnclosedVoids, placeRods, silhouetteOfLayers, slabSilhouette } from './wallart';
import { mountOnSlots, type SlotMount } from './slots';
import { finishRodEnds, gluedEnds, placeThroughRods, throughRodWarnings, type ThroughRodPlacement } from './rods';
import type { PlateStack } from '../paint/plates';
import { LAYER_HARD_LIMIT, STOCK_SHEET_AREA } from '../defaults';

/** A, B … Z, then AA, AB and on, for the pieces of one layer. */
function letters(i: number): string {
  return (i >= 26 ? letters(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + i % 26);
}

function makeLayers(sections: SectionRegion[][], thickness: number): SliceLayer[] {
  return sections.map((regions, layerIndex) => ({
    index: layerIndex,
    z: (layerIndex + 0.5) * thickness,
    thickness,
    parts: regions.map((region, islandIndex): Part2D => {
      const suffix = regions.length > 1 ? letters(islandIndex) : '';
      return {
        id: `L${layerIndex + 1}${suffix || 'A'}`,
        layerIndex,
        islandIndex,
        label: `${layerIndex + 1}${suffix}`,
        outer: region.outer,
        structuralHoles: region.holes,
        hollowCuts: [],
        dowels: [],
        sourceArea: area(region.outer),
        warnings: [],
        role: 'slice'
      };
    })
  }));
}

/** Fold identical per-part messages into one line so 190 slabs do not produce 190 warnings. */
function collectWarnings(layers: SliceLayer[], seed: WarningItem[]) {
  const warnings = [...seed];
  const grouped = new Map<string, { first: Part2D; layer: number; count: number }>();
  for (const layer of layers) for (const part of layer.parts) {
    for (const message of part.warnings) {
      const g = grouped.get(message);
      if (g) g.count++; else grouped.set(message, { first: part, layer: layer.index, count: 1 });
    }
    if (part.etch?.omitted) {
      const key = part.role === 'backer' ? 'etch-backer' : 'etch';
      const g = grouped.get(key);
      if (g) g.count++; else grouped.set(key, { first: part, layer: layer.index, count: 1 });
    }
  }
  for (const [message, g] of grouped) {
    const text = message === 'etch' || message === 'etch-backer'
      ? `Etched label omitted (no hidden spot or too small); use the sheet map.`
      : message;
    const suffix = g.count > 1 ? ` (${g.count} parts, first: ${g.first.label})` : ` (${g.first.label})`;
    warnings.push({ id: `${g.first.id}-${warnings.length}`, severity: 'warning', message: text + suffix, partId: g.first.id, layerIndex: g.layer });
  }
  return warnings;
}

function axisExtent(box: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }, axis: 'X' | 'Y' | 'Z') {
  const k = axis.toLowerCase() as 'x' | 'y' | 'z';
  return { min: box.min[k], max: box.max[k] };
}

export async function runPipeline(input: {
  settings: ProjectSettings;
  mesh?: MeshModel | null;
  heightmap?: HeightmapData | null;
  /** Layers already outlined, bottom to top, and the board they are glued to. */
  plates?: PlateStack | null;
}): Promise<PipelineResult> {
  const { settings } = input;
  const t = settings.materialThickness;
  const relief = settings.inputMode === 'relief';
  const mode: BuildMode = relief ? (settings.buildMode === 'slabs' ? 'slabs' : 'terraced') : settings.buildMode;
  const wallArt = mode !== 'statue';
  // A whole panel of fins opens its gaps a hair to fill the width exactly, so these two can change below.
  let gap = mode === 'slabs' ? Math.max(0, settings.wallArt.slabGap) : 0;
  let pitch = t + gap;
  const slabDirection = settings.wallArt.slabDirection;
  const sections: SectionRegion[][] = [];
  const warnings: WarningItem[] = [];
  let achievedHeight = 0;
  let achievedDepth = 0;
  let stackExtent = 0;
  let backY = 0; // slabs: drawing y of the flat back edge
  let flatBack = true; // slabs: false when a model keeps its curved back

  if (input.plates) {
    for (const layer of input.plates.layers) sections.push(layer.map(p => ({ outer: p.outer, holes: p.holes })));
    achievedHeight = input.plates.height;
    achievedDepth = sections.length * t;
  } else if (relief) {
    if (!input.heightmap) throw new Error('Load a photo before generating relief slices.');
    const reliefDepth = settings.relief.depth;
    if (mode === 'slabs') {
      const r = slabsFromHeightmap(input.heightmap, {
        finishedWidth: settings.relief.finishedWidth,
        reliefDepth,
        baseDepth: Math.min(settings.relief.baseDepth, reliefDepth),
        thickness: t,
        gap,
        direction: slabDirection,
        backgroundThreshold: settings.relief.backgroundThreshold,
        simplifyTolerance: Math.max(0.005, settings.minFeature * 0.2),
        minFeature: settings.minFeature,
        minIslandArea: settings.relief.minIslandArea,
        fill: slabFillFor(settings),
        border: panelBorder(settings)
      });
      sections.push(...r.sections);
      backY = 0;
      pitch = r.pitch;
      gap = Math.max(0, pitch - t);
      // A panel says what its deepest fin really stands off the back edge, to the sixteenth: flat, or in
      // low waves, that is less than asked. (A crest that peaks in a gap leaves the fins a hair short of it.)
      achievedDepth = settings.relief.field !== 'none' && r.deepest > 0 ? Math.min(reliefDepth, Math.round(r.deepest * 16) / 16) : reliefDepth;
      stackExtent = r.stackExtent;
      achievedHeight = slabDirection === 'horizontal' ? r.stackExtent : r.finishedHeight;
    } else {
      const layerCount = Math.max(1, Math.round(reliefDepth / t));
      if (layerCount > LAYER_HARD_LIMIT) throw new Error(`${layerCount} layers is more than this tool will cut (${LAYER_HARD_LIMIT}). Lower the relief depth or use thicker stock.`);
      achievedHeight = settings.relief.finishedWidth * (input.heightmap.height - 1) / Math.max(1, input.heightmap.width - 1);
      achievedDepth = layerCount * t;
      for (let i = 0; i < layerCount; i++) {
        const terrace = settings.relief.backgroundThreshold + (1 - settings.relief.backgroundThreshold) * (i / Math.max(1, layerCount - 1));
        const loops = marchingSquares(input.heightmap, terrace, settings.relief.finishedWidth, Math.max(0.01, settings.minFeature * 0.25), settings.relief.minIslandArea);
        sections.push(regionsFromLoops(loops));
      }
    }
  } else {
    if (!input.mesh) throw new Error('Load or generate a mesh before slicing.');
    const simplify = Math.max(0.005, settings.minFeature * 0.2);
    if (input.mesh.diagnostics.nonManifoldEdges || input.mesh.diagnostics.boundaryEdges) {
      warnings.push({ id: 'mesh-topology', severity: 'warning', message: 'The source mesh is not fully manifold. All sections are best effort and should be visually checked.' });
    }

    if (mode === 'statue') {
      const layerCount = Math.max(1, Math.round(settings.targetHeight / t));
      achievedHeight = layerCount * t;
      const g = prepareGeometry(input.mesh.geometry, { rotationDeg: settings.rotationDeg, scaleAxis: settings.sliceAxis, scaleTo: achievedHeight });
      const ext = axisExtent(g.boundingBox!, settings.sliceAxis);
      const depthAxis = settings.sliceAxis === 'Z' ? 'Y' : 'Z';
      const d = axisExtent(g.boundingBox!, depthAxis);
      achievedDepth = d.max - d.min;
      for (let i = 0; i < layerCount; i++) sections.push(sectionGeometry(g, ext.min + (i + 0.5) * t, settings.sliceAxis, simplify));
    } else {
      // Wall art: model is oriented Y up, face toward +Z. Height on the wall sets the scale.
      const wa = settings.wallArt;
      const g = prepareGeometry(input.mesh.geometry, { rotationDeg: settings.rotationDeg, scaleAxis: 'Y', scaleTo: settings.targetHeight, depthScale: wa.depthScale });
      const box = g.boundingBox!;
      const modelDepth = box.max.z - box.min.z;
      const keepDepth = wa.reliefDepth > 0 ? Math.min(wa.reliefDepth, modelDepth) : modelDepth;
      const backZ = box.max.z - keepDepth;

      if (mode === 'terraced') {
        const layerCount = Math.max(1, Math.round(keepDepth / t));
        achievedDepth = layerCount * t;
        achievedHeight = settings.targetHeight;
        const start = box.max.z - achievedDepth; // layer 0 sits against the wall
        for (let i = 0; i < layerCount; i++) sections.push(sectionGeometry(g, start + (i + 0.5) * t, 'Z', simplify));
        if (keepDepth >= modelDepth - 1e-6 && wa.reliefDepth > 0 && wa.reliefDepth > modelDepth + 1e-6) {
          warnings.push({ id: 'depth-clamped', severity: 'info', message: `Relief depth clamped to the model depth of ${modelDepth.toFixed(2)} in.` });
        }
      } else {
        // Horizontal slabs are Y sections stacked bottom to top; vertical slabs are X sections
        // stacked from the viewer's left to right. Either way the drawing y is model Z (depth).
        const axis = slabDirection === 'horizontal' ? 'Y' : 'X';
        const ext = axisExtent(box, axis);
        const span = ext.max - ext.min;
        const layerCount = Math.max(1, Math.round((span + gap) / pitch));
        stackExtent = layerCount * pitch - gap;
        achievedHeight = slabDirection === 'horizontal' ? stackExtent : settings.targetHeight;
        achievedDepth = keepDepth;
        backY = backZ;
        for (let i = 0; i < layerCount; i++) {
          const regions = sectionGeometry(g, ext.min + i * pitch + t / 2, axis, simplify);
          sections.push(keepDepth < modelDepth - 1e-6 ? clipRegionsToBack(regions, backY) : regions);
        }
        // Pockets sealed inside the model would only weaken the slabs and leave nowhere for rods.
        const filled = fillEnclosedVoids(sections);
        if (filled) warnings.push({ id: 'voids-filled', severity: 'info', message: `The model has hollows sealed inside it (${filled} hole${filled === 1 ? '' : 's'} across the slabs). Nobody could see them, so those slabs are cut solid.` });
        if (keepDepth >= modelDepth - 1e-6) {
          backY = box.min.z;
          flatBack = false;
          warnings.push({ id: 'slabs-no-back-cut', severity: 'info', message: gap > 1e-6
            ? 'No back cut: the slabs keep the model\'s curved back, so nothing sits flat against the wall. Set a depth off the wall to give every slab a straight back edge.'
            : 'No back cut: slabs keep the model\'s curved back, so only slabs that reach the back plane can take rods. Set a relief depth to give every slab a flat back.' });
        }
      }
    }
  }

  if (sections.length > LAYER_HARD_LIMIT) throw new Error(`${sections.length} ${mode === 'slabs' ? 'slabs' : 'layers'} is more than this tool will cut (${LAYER_HARD_LIMIT}). Use thicker stock, a bigger gap, or a smaller piece.`);

  // Slivers thinner than the minimum feature cannot be cut; drop them rather than nesting junk.
  let slivers = 0;
  for (const regions of sections) {
    for (let k = regions.length - 1; k >= 0; k--) {
      const b = bounds(regions[k].outer);
      if (Math.min(b.width, b.height) < settings.minFeature || !offsetPolygons([regions[k].outer], -settings.minFeature / 2).length) {
        regions.splice(k, 1);
        slivers++;
      }
    }
  }
  if (slivers) warnings.push({ id: 'slivers-dropped', severity: 'info', message: `${slivers} sliver${slivers === 1 ? '' : 's'} thinner than ${settings.minFeature.toFixed(3)} in dropped (tips of the model that are too small to cut).` });

  // Slabs that stand apart are held by their rods and nothing else. A piece too small to take a hole
  // (a sliver at the end of the stack, the tip of an ear cut off from its slab) could not be held, so
  // it is not cut. With a backer plate behind, such pieces glue to that and are kept.
  const throughRods = mode === 'slabs' && settings.wallArt.mount !== 'slots' && gap > 1e-6;
  const rodOptions = { zoneDepth: settings.wallArt.backZoneDepth, holeDiameter: settings.wallArt.rodHoleDiameter, edgeClearance: settings.dowelEdgeClearance, thickness: t };
  // The rods are worked out here, to find those pieces, and kept: unless hollowing changes the slabs
  // afterwards, they are the rods the piece is built on.
  let early: { placed: ThroughRodPlacement; parts: Map<Polyline, Part2D>; shift: number } | null = null;
  if (throughRods && !settings.wallArt.backerPlate) {
    const trial = makeLayers(sections, t);
    const placed = placeThroughRods(trial, { ...rodOptions, backY, pitch, gap, reach: settings.wallArt.rodReach, flatBack });
    // No rod at all means the settings are at fault, not the pieces: leave everything for the error below.
    if (placed.rods.length) {
      let loose = 0;
      trial.forEach((layer, i) => {
        for (let k = layer.parts.length - 1; k >= 0; k--) if (!layer.parts[k].dowels.length) { sections[i].splice(k, 1); loose++; }
      });
      if (loose) warnings.push({ id: 'loose-dropped', severity: 'info', message: `${loose} small piece${loose === 1 ? '' : 's'} that no rod could hold ${loose === 1 ? 'was' : 'were'} left out (too small for a hole). With a backer plate ${loose === 1 ? 'it' : 'they'} would be cut and glued to that.` });
      early = { placed, parts: new Map(trial.flatMap(l => l.parts).map(p => [p.outer, p])), shift: 0 };
    }
  }

  // Wall art: slabs or layers that fall entirely behind the back plane do not exist. Trim them
  // from the ends so numbering starts at the first real piece.
  if (wallArt) {
    let first = 0, last = sections.length - 1;
    // Terraced keeps layer 1 (the wall side) even if the photo's background made it empty; slabs trim both ends.
    if (mode === 'slabs' || !relief) while (first <= last && !sections[first].length) first++;
    while (last >= first && !sections[last].length) last--;
    const dropped = sections.length - (last - first + 1);
    if (dropped > 0 && last >= first) {
      sections.splice(last + 1);
      sections.splice(0, first);
      // Slabs are renumbered from the first one left; rods placed already count from there too.
      if (early) early.shift = first;
      if (mode === 'slabs') {
        stackExtent = sections.length * pitch - gap;
        if (slabDirection === 'horizontal') achievedHeight = stackExtent;
      } else achievedDepth = sections.length * t;
      const what = mode === 'slabs' ? (slabDirection === 'horizontal' ? 'height' : 'width') : 'depth';
      const size = mode === 'slabs' ? stackExtent : sections.length * t;
      warnings.push({ id: 'trimmed-layers', severity: 'info', message: `${dropped} ${mode === 'slabs' ? 'slab' : 'layer'}${dropped === 1 ? '' : 's'} at the ends had nothing to cut (behind the back plane or too thin) and ${dropped === 1 ? 'was' : 'were'} dropped. Finished ${what} is ${size.toFixed(2)} in.` });
    }
  }
  {
    const empty: number[] = [];
    for (let i = 0; i < sections.length; i++) if (!sections[i].length && (wallArt || (i > 0 && i < sections.length - 1))) empty.push(i + 1);
    if (empty.length) {
      const list = empty.length > 10 ? `${empty.slice(0, 10).join(', ')} and ${empty.length - 10} more` : empty.join(', ');
      warnings.push({ id: 'gap-layers', severity: 'warning', message: `${empty.length} ${mode === 'slabs' ? 'slab' : 'layer'} position${empty.length === 1 ? '' : 's'} (${list}) ${empty.length === 1 ? 'has' : 'have'} nothing cuttable; shim ${empty.length === 1 ? 'it' : 'them'} with scrap of the same stock, or reduce the relief depth so the thin tip disappears.`, layerIndex: empty[0] - 1 });
    }
  }

  const layers = makeLayers(sections, t);

  // Terraced: swap the back layer for the full silhouette so the piece hangs as one plaque.
  if (mode === 'terraced' && !relief && settings.wallArt.basePlate && layers.length) {
    const silhouette = silhouetteOfLayers(layers);
    if (silhouette.length) {
      const regions = regionsFromLoops(silhouette);
      layers[0].parts = makeLayers([regions], t)[0].parts;
    }
  }

  for (const layer of layers) {
    if (!layer.parts.length && !wallArt) warnings.push({ id: `empty-layer-${layer.index}`, severity: 'warning', message: `Layer ${layer.index + 1} has no closed section contours.`, layerIndex: layer.index });
    for (const part of layer.parts) {
      if (mode === 'slabs') part.keepSolid = [backStrip(part.outer, backY, settings.wallArt.backZoneDepth)];
    }
  }

  if (mode === 'slabs' && gap > 0 && settings.hollowEnabled) {
    warnings.push({ id: 'gap-hollow', severity: 'info', message: `Slabs are gapped ${gap.toFixed(3)} in, so hollow voids can be seen through the gaps from the side. Turn hollowing off for a clean look, or keep it to save wood.` });
  }
  applyHollowing(layers, {
    enabled: settings.hollowEnabled,
    wall: settings.wallThickness,
    overlap: settings.overlapMargin,
    bottomCaps: settings.bottomSolidCaps,
    topCaps: settings.topSolidCaps,
    reliefMode: relief,
    reliefBaseSolid: settings.reliefBaseSolid,
    minFeature: settings.minFeature
  });

  let rods: RodInfo[] = [];
  if (input.plates && layers.length) {
    // The board the layers are glued to, from the same sheet. It stands under layer 1.
    const outer = input.plates.board;
    layers.push({ index: layers.length, z: 0, thickness: t, parts: [{ id: 'BK1', layerIndex: layers.length, islandIndex: 0, label: 'BK', outer, structuralHoles: [], hollowCuts: [], dowels: [], sourceArea: area(outer), warnings: [], role: 'backer' }] });
    achievedDepth += t;
  }
  // Slabs are held one of two ways: tabs in a slotted backer board, or two rods through a back strip.
  const slotted = mode === 'slabs' && settings.wallArt.mount === 'slots';
  let slotMount: SlotMount | null = null;
  if (slotted) {
    // A fin longer than the sheet cannot be cut at all; say so in plain terms before the nester trips over it.
    const fits = Math.max(settings.sheetWidth, settings.sheetHeight) - 2 * settings.sheetEdgeMargin;
    const longest = layers.flatMap(l => l.parts).reduce((m, p) => Math.max(m, bounds(p.outer).width), 0);
    if (longest > fits + 1e-6) throw new Error(`The fins come out ${longest.toFixed(1)} in long, but the sheet only fits ${fits.toFixed(1)} in. Make the panel shorter, or pick a bigger sheet on the Plan step.`);
    slotMount = mountOnSlots(layers, {
      backY, thickness: t, pitch, gap: Math.max(0, settings.wallArt.slabGap), direction: slabDirection,
      tabLength: settings.wallArt.tabLength, rowSpacing: settings.wallArt.tabRowSpacing,
      bitDiameter: settings.wallArt.bitDiameter, clearance: settings.wallArt.slotClearance, border: slotBorder(settings),
      sheetWidth: settings.sheetWidth - 2 * settings.sheetEdgeMargin, sheetHeight: settings.sheetHeight - 2 * settings.sheetEdgeMargin
    });
    warnings.push(...slotMount.warnings);
    if (slotMount.backers.length) {
      layers.push({ index: layers.length, z: 0, thickness: t, parts: slotMount.backers });
      // The fins sit on the face of the backer, so the piece stands one board further off the wall,
      // and the board reaches a border past the outer fins: it is the backer that sets the finished size.
      achievedDepth += t;
      stackExtent = Math.max(stackExtent, slotMount.across);
      if (slabDirection === 'horizontal') achievedHeight = stackExtent;
    }
  } else if (mode === 'slabs') {
    // Touching slabs are glued, and two hidden rods line them up. Slabs with air between them hang on
    // their rods alone, so those run through the body of the slabs too, with a spacer in every gap.
    let placed: { rods: RodInfo[]; warnings: WarningItem[] };
    const hollowed = layers.some(l => l.parts.some(p => p.hollowCuts.length > 0));
    if (early && early.placed.summary && !hollowed) {
      // Same slabs as when the rods were worked out: give each its holes and renumber.
      const { parts: from, shift, placed: was } = early;
      const now = new Map<Polyline, Part2D>();
      for (const layer of layers) for (const part of layer.parts) {
        now.set(part.outer, part);
        const source = from.get(part.outer);
        if (source) part.dowels.push(...source.dowels.map(d => ({ ...d })));
      }
      const rods = was.rods.map(r => ({ ...r, fromLayer: r.fromLayer - shift, toLayer: r.toLayer - shift }));
      // A rod that ended against a piece since left out now ends in the open, and takes a full nut.
      finishRodEnds(rods, layers, { gap, holeDiameter: settings.wallArt.rodHoleDiameter });
      // The loose pieces are gone; the rest are named by the numbers they now carry.
      placed = { rods, warnings: throughRodWarnings({ ...was.summary!, loose: [], glued: gluedEnds(rods) }, part => now.get(part.outer)?.label ?? part.label) };
    } else {
      placed = throughRods
        ? placeThroughRods(layers, { ...rodOptions, backY, pitch, gap, reach: settings.wallArt.rodReach, flatBack })
        : placeRods(layers, { ...rodOptions, backY, pitch, gap });
    }
    rods = placed.rods;
    warnings.push(...placed.warnings);
  } else if (!input.plates) {
    // Painted layers are glued: a pin would show, and most pieces are too small to take one.
    warnings.push(...placeDowels(layers, settings.dowelDiameter, settings.dowelEdgeClearance, settings.dowelBossDiameter, { hidePins: wallArt }));
  }

  // Slabs: optional silhouette backer plate for hanging hardware, cut from the same stock.
  if (mode === 'slabs' && !slotted && settings.wallArt.backerPlate && layers.length) {
    const outline = slabSilhouette(layers, t, pitch, slabDirection).flatMap(p => offsetPolygons([p], -0.25));
    if (outline.length) {
      const regions = regionsFromLoops(outline);
      const backerLayer: SliceLayer = { index: layers.length, z: 0, thickness: t, parts: [] };
      backerLayer.parts = regions.map((region, i): Part2D => ({
        id: `BK${i + 1}`, layerIndex: layers.length, islandIndex: i, label: `BK${regions.length > 1 ? i + 1 : ''}`,
        outer: region.outer, structuralHoles: region.holes, hollowCuts: [], dowels: [], sourceArea: area(region.outer), warnings: [], role: 'backer'
      }));
      layers.push(backerLayer);
      warnings.push({ id: 'backer-info', severity: 'info', message: 'Backer plate added (BK): glue the flat back edges of the slabs to it and mount hanging hardware on its back.' });
    }
  }

  const sliceCount = layers.filter(l => l.parts.some(p => p.role !== 'backer')).length;
  for (let i = 0; i < layers.length; i++) {
    for (const part of layers[i].parts) {
      if (part.role === 'backer') { part.etch = buildEtch(part, part.label, settings.textHeight, settings.minTextHeight, part.keepSolid ? { zones: part.keepSolid } : {}); continue; }
      const totalText = `${part.label}/${sliceCount}`;
      // What comes after the top painted layer is the board, which lies under the stack and hides nothing.
      let zones: Polyline[] = coveredZone(part, input.plates && i + 1 >= sliceCount ? undefined : layers[i + 1], 0.1);
      if (mode === 'slabs' && part.keepSolid) {
        // Prefer the covered part of the back strip, then the whole strip (only visible from above).
        const covered = zones.length ? intersectPolygons(zones, part.keepSolid) : [];
        zones = covered.length ? covered : intersectPolygons(offsetPolygons([part.outer], -0.1), part.keepSolid);
        // Slabs standing apart show only their edges from the front, so a number that does not fit the
        // strip may go anywhere on the face. The last slab's face is the outside of the piece: strip only.
        if (throughRods && i < sliceCount - 1) zones = [...zones, ...offsetPolygons([part.outer], -0.15)];
      }
      part.etch = buildEtch(part, totalText, settings.textHeight, settings.minTextHeight, { zones, requireZone: wallArt });
    }
  }

  const parts = layers.flatMap(l => l.parts);
  const nest = (rotate90: boolean) => nestParts(parts, {
    width: settings.sheetWidth,
    height: settings.sheetHeight,
    margin: settings.sheetEdgeMargin,
    gap: settings.partGap,
    rotate90,
    nestInCutouts: settings.nestInCutouts
  });
  let sheets = nest(settings.allowRotate90);
  if (settings.allowRotate90 && sheets.length > 1) {
    // Long wavy parts sometimes pack tighter all lying the same way, flipped to face each other.
    // It is quick to try, so try it and keep whichever layout uses fewer sheets.
    try { const oneWay = nest(false); if (oneWay.length < sheets.length) sheets = oneWay; } catch { /* a part only fits turned; keep the first layout */ }
  }
  const utilization = sheets.length ? sheets.reduce((s, sh) => s + sh.utilization, 0) / sheets.length : 0;
  const stockSheets = Math.ceil((sheets.length * settings.sheetWidth * settings.sheetHeight) / STOCK_SHEET_AREA - 1e-9);

  return {
    layers,
    sheets,
    warnings: collectWarnings(layers, warnings),
    achievedHeight,
    achievedDepth,
    utilization,
    generatedAt: new Date().toISOString(),
    buildMode: mode,
    rods,
    slots: slotMount && slotMount.backers.length ? { boards: slotMount.backers.length, rows: slotMount.rows.length, tabs: slotMount.tabs, slotLength: slotMount.slotLength, slotWidth: slotMount.slotWidth, tabDepth: slotMount.tabDepth, border: slotBorder(settings), staggered: slotMount.staggered } : undefined,
    stockSheets,
    pitch,
    slabDirection,
    stackExtent
  };
}
