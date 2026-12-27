import type { PipelineResult, ProjectSettings } from '../types';
import { actualPlan } from '../plan/plan';
import { fastenersText, hangingRod, hasThroughRods, rodStock, rodTotals } from './rodmap';

export interface ChecklistItem {
  /** Short group heading. */
  group: string;
  text: string;
}

/** The pre-cut checklist shown on the Sheets tab and written into the ZIP. */
export function buildChecklist(result: PipelineResult, settings: ProjectSettings): ChecklistItem[] {
  const items: ChecklistItem[] = [];
  const slices = result.layers.filter(l => l.parts.some(p => p.role !== 'backer'));
  const parts = result.layers.flatMap(l => l.parts);
  const one = result.slots ? 'fin' : result.buildMode === 'slabs' ? 'slab' : 'layer';
  const pieceWord = one + 's';
  const backers = parts.filter(p => p.role === 'backer').length;
  const gap = result.pitch - settings.materialThickness;
  const t = settings.materialThickness;
  const backerText = !backers ? '' : result.painted ? ` (${result.painted.pieces} pieces) plus the board they are glued to`
    : result.slots
    ? (backers === 1 ? ' plus the slotted backer board' : ` plus ${backers} slotted backer boards`)
    : ` plus ${backers} backer plate${backers === 1 ? '' : 's'}`;

  items.push({ group: 'Stock', text: `${slices.length} ${slices.length === 1 ? one : pieceWord}${backerText} from ${t} in stock. Measure the sheet with calipers and make sure ${t} in matches, then recut if not.` });
  items.push({ group: 'Stock', text: `${result.sheets.length} sheet${result.sheets.length === 1 ? '' : 's'} of ${settings.sheetWidth} × ${settings.sheetHeight} in, which is ${result.stockSheets} four-by-eight sheet${result.stockSheets === 1 ? '' : 's'}.` });
  const size = actualPlan(result, settings).size;
  const tenth = (n: number) => String(Number(n.toFixed(1)));
  items.push({ group: 'Stock', text: `Finished size: ${tenth(size.width)} in wide, ${tenth(size.height)} in tall, ${result.buildMode === 'statue' ? `${tenth(size.depth)} in deep` : `${Number(size.depth.toFixed(2))} in off the wall`}${result.slots ? ', backer included' : ''}.` });

  items.push({ group: 'CAM', text: 'DXF layers: OUTER_CUT (red) outside profile; INNER_CUT (blue) voids, cut these before the outer profile; DOWEL (green) holes, drill or bore to the drawn diameter; ETCH (purple) single-line engraving, V-bit or small end mill, shallow.' });
  items.push({ group: 'CAM', text: 'Geometry is nominal. Apply cutter compensation in CAM; nothing is pre-offset.' });
  if (t <= 0.3) items.push({ group: 'CAM', text: 'Thin stock: hold it down with tape and CA or tabs, and cut parts nested inside voids first.' });

  if (result.buildMode === 'slabs' && result.slots) {
    const k = result.slots;
    const bit = settings.wallArt.bitDiameter;
    items.push({ group: 'Backer', text: `${k.boards === 1 ? 'One slotted backer board' : `${k.boards} slotted backer boards`} (BK) from the same ${t} in stock, ${k.rows} rows of slots, ${k.tabs} slots in all. Each slot is ${k.slotLength.toFixed(2)} × ${k.slotWidth.toFixed(3)} in. Cut them with a ${bit} in bit or smaller: they are drawn longer than the tabs so the bit's round corners clear. The tabs stop 1/32 in short of the back of the board, so a fin always seats on its face.` });
    items.push({ group: 'Backer', text: `Test the fit first: cut one slot and one tab from scrap of this sheet. A tab should go in with a firm push or a light tap. If it is tight or loose, change the slot clearance and regenerate.` });
    items.push({ group: 'Backer', text: `The backer sets the finished ${result.slabDirection === 'vertical' ? 'width' : 'height'}: the outer fins sit ${Number(k.border.toFixed(3))} in inside its edges, and the fins are ${Number(gap.toFixed(3))} in apart${k.staggered ? ', with every other fin\'s slots stepped along the board' : ''}.` });
    if (k.boards > 1) items.push({ group: 'Backer', text: `The boards meet behind a fin: its tabs sit half in each board and pull the seam together. Each board's label says which fins it holds.` });
    items.push({ group: 'Assembly', text: `Screw the backer to the wall first: etched face to the wall, arrow up. Put the screws where a gap will be, or countersink them flush. Check it is level.` });
    items.push({ group: 'Assembly', text: result.slabDirection === 'vertical'
      ? `Tap in fin 1 at the viewer's left and work across to fin ${slices.length}, tabs into slots. Use a mallet and a scrap block, and glue the tabs if the fit is not tight.`
      : `Tap in fin 1 at the bottom and work up to fin ${slices.length}, tabs into slots. Use a mallet and a scrap block, and glue the tabs if the fit is not tight.` });
  } else if (hasThroughRods(result)) {
    // Slabs standing apart: rods through the slabs, a spacer in every gap, nuts on the ends.
    const totals = rodTotals(result);
    const backer = backers > 0;
    const vertical = result.slabDirection === 'vertical';
    items.push({ group: 'Hardware', text: `${totals.count} rods from ${rodStock(settings.wallArt.rodHoleDiameter)}, ${(totals.totalLength / 12).toFixed(1)} ft in all, cut to the lengths below. For the rod ends: ${fastenersText(totals)}. Holes are drawn Ø${settings.wallArt.rodHoleDiameter.toFixed(3)} in.` });
    items.push({ group: 'Hardware', text: `${totals.spacers} spacers, each ${gap.toFixed(3)} in long with a bore that slides over the rod. Print them or cut them from tube. Make one first and check the gap it gives before making the rest.` });
    for (const r of result.rods) {
      items.push({ group: 'Rods', text: `Rod ${r.columnId}${r.role === 'back' ? ', back edge' : ''}: cut ${r.length.toFixed(2)} in, through slabs ${r.fromLayer + 1} to ${r.toLayer + 1}, ${r.spacerCount} spacers.` });
    }
    const loose = result.warnings.find(w => w.id === 'rod-loose');
    if (loose) items.push({ group: 'Rods', text: loose.message });
    items.push({ group: 'Assembly', text: `Build it lying down with slab 1 (${vertical ? "the viewer's left" : 'the bottom'}) on the bench. Stand each rod that starts at slab 1 in its hole, with a washer and a nut under the slab. Then work up to slab ${slices.length}: a spacer on every rod, then the next slab. A rod that starts further in goes in when you reach its first slab. The rod map in the download shows which rod is which.` });
    items.push({ group: 'Assembly', text: `Close each rod that ends in the open with a washer and a nut, and tighten them a little at a time, working round, until every spacer is pinched and nothing rattles.${totals.thinNuts ? ' A rod that ends inside the stack takes a thin nut, which fits in the gap.' : ''}${totals.glued ? ` ${totals.glued} rod end${totals.glued === 1 ? '' : 's'} inside the stack ${totals.glued === 1 ? 'has' : 'have'} no room for a nut: put a drop of epoxy in the hole of the last slab and leave the rod flush with its face.` : ''}` });
    const hanger = hangingRod(result);
    const weight = Math.max(1, Math.round(actualPlan(result, settings).weightLb));
    if (backer) items.push({ group: 'Assembly', text: `Glue the flat back edges of the slabs to the backer plate (BK) and hang the piece by the backer.` });
    else if (hanger) items.push({ group: 'Assembly', text: `To hang it: two screw hooks in the wall under rod ${hanger.columnId}, the upper rod along the back edge, each in a gap between slabs. Fix them into studs, or use anchors rated for well over the ${weight} lb the piece weighs. For a heavy piece, add the backer plate and hang it on a French cleat.` });
    else items.push({ group: 'Assembly', text: `These slabs have no level rod along the back to hang by. Add the backer plate (Slices step, Rods and spacers) and hang the piece by that.` });
  } else if (result.buildMode === 'slabs') {
    for (const r of result.rods) {
      items.push({ group: 'Rods', text: `Rod ${r.columnId}: cut ${r.length.toFixed(2)} in long, hole Ø${r.holeDiameter.toFixed(3)} in, runs through slabs ${r.fromLayer + 1} to ${r.toLayer + 1}${r.spacerCount ? `, ${r.spacerCount} spacers × ${r.spacerLength.toFixed(3)} in` : ''}.` });
    }
    if (!result.rods.length) items.push({ group: 'Rods', text: 'No rod fits. Glue the slabs against a straight board instead.' });
    const glueOnly = result.warnings.find(w => w.id === 'rod-glue-only');
    if (glueOnly) items.push({ group: 'Rods', text: glueOnly.message });
    if (gap > 1e-6) items.push({ group: 'Rods', text: `Slabs are gapped ${gap.toFixed(3)} in. Total spacers: ${result.rods.reduce((n, r) => n + r.spacerCount, 0)} sleeves of ${gap.toFixed(3)} in, inner diameter to suit the rod.` });
    items.push({ group: 'Assembly', text: result.slabDirection === 'vertical'
      ? `Stack 1 (viewer's left) to ${slices.length} (right) on the rods, lying face down with the flat backs against a straight board. Glue, clamp, then fit the backer.`
      : `Stack 1 (bottom) to ${slices.length} (top) on the rods with the flat backs against a straight board. Glue, clamp, then fit the backer.` });
  } else if (result.painted) {
    const { colours, backer } = result.painted;
    items.push({ group: 'Paint', text: `One color a layer, darkest at the bottom. Board ${backer}; layers from the board up: ${colours.map((c, i) => `${i + 1} ${c}`).join(', ')}.` });
    items.push({ group: 'Paint', text: 'Paint before gluing. Coat the edges, the part of each face that stays in sight and a little beyond. Where the next layer covers a face, bare wood holds glue better.' });
    items.push({ group: 'Assembly', text: `Glue layer 1 to the board (BK), then work up to layer ${slices.length}, one layer at a time. Pieces of one layer are lettered from the largest down.` });
    items.push({ group: 'Assembly', text: 'These files do not mark where each piece lands. Keep the painted preview beside you, and lay out a whole layer dry before gluing any of it.' });
  } else if (result.buildMode === 'terraced') {
    const pinned = result.layers.flatMap(l => l.parts).reduce((n, p) => n + p.dowels.length, 0) / 2;
    items.push({ group: 'Pins', text: `${Math.round(pinned)} pin positions. Cut pins ${(2 * t).toFixed(3)} in long from ${settings.dowelDiameter} in dowel.` });
    const glue = result.warnings.find(w => w.id === 'pins-glue-only');
    if (glue) items.push({ group: 'Pins', text: glue.message });
    items.push({ group: 'Assembly', text: `Layer 1 goes on the wall. Dry-fit the whole stack on the pins before glue, then glue from the wall out, one layer at a time.` });
  } else {
    items.push({ group: 'Assembly', text: `Stack bottom (1) to top (${slices.length}) on the dowel columns. Dry-fit first.` });
  }

  const omitted = result.warnings.filter(w => /Etched label omitted/.test(w.message));
  if (omitted.length) items.push({ group: 'Labels', text: `Some parts have no etched number (${omitted.map(w => w.message.match(/\((\d+) parts?/)?.[1] ?? '1').join(' + ')}). Mark them from the sheet map CSV as they come off the machine.` });
  else items.push({ group: 'Labels', text: hasThroughRods(result)
    ? 'Every slab carries an etched number and up arrow: in the strip along the back edge where it fits, otherwise on the face, which only shows from the side.'
    : 'Every part carries an etched number and up arrow on a hidden face.' });

  const errors = result.warnings.filter(w => w.severity === 'error');
  for (const e of errors) items.push({ group: 'Fix first', text: e.message });
  return items;
}

export function checklistText(items: ChecklistItem[]) {
  const lines: string[] = [];
  let group = '';
  for (const it of items) {
    if (it.group !== group) { group = it.group; lines.push('', group.toUpperCase()); }
    lines.push(`[ ] ${it.text}`);
  }
  return lines.join('\n').trim();
}
