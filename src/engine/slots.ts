import type { Part2D, Polyline, SlabDirection, SliceLayer, WarningItem } from '../types';
import { differencePolygons, unionPolygons } from '../geometry/clipper';
import { area, bounds, ensureCCW, ensureCW, signedArea } from '../geometry/polygon';
import { rect } from './wallart';

export interface SlotMountOptions {
  /** Drawing y of the slabs' flat back edge. */
  backY: number;
  /** Stock thickness, of the fins and of the backer board. A tab reaches a hair less than this. */
  thickness: number;
  /** Centre to centre of neighbouring slabs, and the gap that was asked for between them. */
  pitch: number;
  gap: number;
  direction: SlabDirection;
  tabLength: number;
  rowSpacing: number;
  bitDiameter: number;
  clearance: number;
  /** How far the backer reaches past the outer slabs. */
  border: number;
  /** Usable sheet, edge margins already taken off. */
  sheetWidth: number;
  sheetHeight: number;
}

/** The sizes every slot and tab share, worked out one way for the slicer and for the plan. */
export interface SlotGeometry {
  tab: number;
  /** How far a tab reaches behind the slab's back edge: a hair short of the board, so the slab always seats on its face. */
  tabDepth: number;
  bit: number;
  slotWidth: number;
  slotLength: number;
  /** How far the end rows sit in from the slabs' ends. */
  inset: number;
  /**
   * Close-set slabs leave too little board between neighbouring slots, so every other slab's tabs
   * step along by this much and the slots fall in two lines. 0 when the slots can share a line.
   */
  stagger: number;
}

export function slotGeometry(o: { thickness: number; gap: number; tabLength: number; bitDiameter: number; clearance: number }): SlotGeometry {
  const tab = Math.max(0.5, o.tabLength);
  const bit = Math.max(0.03, o.bitDiameter);
  const slotWidth = o.thickness + Math.max(0, o.clearance);
  const slotLength = tab + 2 * bit + 2 * Math.max(0, o.clearance);
  // Under a 1/4 in gap there is too little board between slots: it would snap as the fins are tapped in.
  // The rule goes by the gap asked for, so the same setting always gives the same pattern.
  const stagger = o.gap < 0.25 - 1e-9 ? slotLength + 0.75 : 0;
  // The end rows sit far enough in to leave most of an inch of board beyond their slots.
  // A tab that stops 1/32 in short of the wall cannot hold its fin off the board, whatever the wall is like.
  const tabDepth = o.thickness - Math.min(1 / 32, o.thickness / 8);
  return { tab, tabDepth, bit, slotWidth, slotLength, inset: slotLength / 2 + 1, stagger };
}

/** Where the rows of tabs sit along slabs that run from lo to hi. Staggered slabs add the stagger to each. */
export function slotRows(lo: number, hi: number, g: SlotGeometry, rowSpacing: number): number[] {
  const usable = (hi - lo) - 2 * g.inset - g.stagger;
  if (usable <= 0) return [(lo + hi - g.stagger) / 2];
  const count = Math.max(2, Math.ceil(usable / Math.max(2, rowSpacing)) + 1);
  return Array.from({ length: count }, (_, k) => lo + g.inset + usable * k / (count - 1));
}

/** How many boards a backer this wide is cut as, each no wider than the sheet allows. */
export function backerBoards(across: number, along: number, sheetWidth: number, sheetHeight: number): { boards: number; room: number } {
  const room = Math.max(along <= sheetHeight + 1e-6 ? sheetWidth : 0, along <= sheetWidth + 1e-6 ? sheetHeight : 0);
  return { boards: room && across > room + 1e-6 ? Math.ceil(across / room - 1e-9) : 1, room };
}

export interface SlotMount {
  /** Backer boards, in the backer drawing frame (see slabSilhouette), slots as holes. */
  backers: Part2D[];
  /** Where each row of tabs sits along the slabs, in the slab drawing's x. */
  rows: number[];
  tabs: number;
  /** Pieces too short to carry a tab. */
  loose: number;
  slotLength: number;
  slotWidth: number;
  tabDepth: number;
  /** The backer from edge to edge across the stack, and along the slabs. */
  across: number;
  along: number;
  /** True when every other slab's tabs are stepped along so the slots fall in two lines. */
  staggered: boolean;
  warnings: WarningItem[];
}

interface Tab { slab: number; at: number }

/** Where a part touches the flat back edge: the stretch a tab can sit on. */
function backSpan(part: Part2D, backY: number): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  for (const p of part.outer) if (Math.abs(p.y - backY) < 2e-3) { if (p.x < lo) lo = p.x; if (p.x > hi) hi = p.x; }
  return hi > lo ? [lo, hi] : null;
}

/**
 * Hold a stack of slabs with tabs in a slotted backer board, as wave wall cladding is built.
 *
 * Every slab gets tabs on its flat back edge, in rows shared by the whole stack, and the backer
 * gets one slot per tab. A router leaves round inside corners, on the slot and where a tab meets
 * its slab, so each slot is longer than its tab by two bit diameters: the tab and the two small
 * fillets at its root then sit in the part of the slot that is cut to full width.
 *
 * Changes the slabs' outlines in place and returns the backer boards.
 */
export function mountOnSlots(layers: SliceLayer[], o: SlotMountOptions): SlotMount {
  const warnings: WarningItem[] = [];
  const t = o.thickness;
  const geo = slotGeometry(o);
  const { tab, tabDepth, bit, slotWidth, slotLength, stagger } = geo;
  // A tab must leave the slot's extra length hidden under the slab's own back edge.
  const shoulder = bit + 0.125;
  const slabs = layers.map((layer, index) => ({ index, parts: layer.parts.filter(p => p.role !== 'backer') }));
  const spans = new Map<Part2D, [number, number]>();
  let lo = Infinity, hi = -Infinity;
  for (const s of slabs) for (const part of s.parts) {
    const span = backSpan(part, o.backY);
    if (!span) continue;
    spans.set(part, span);
    lo = Math.min(lo, span[0]); hi = Math.max(hi, span[1]);
  }
  const empty: SlotMount = { backers: [], rows: [], tabs: 0, loose: 0, slotLength: 0, slotWidth: 0, tabDepth, across: 0, along: 0, staggered: false, warnings };
  if (!(hi > lo)) return empty;

  // Rows of tabs, shared by every slab so the slots line up across the board.
  const rows = slotRows(lo, hi, geo, o.rowSpacing);

  const tabs: Tab[] = [];
  let loose = 0;
  for (const s of slabs) for (const part of s.parts) {
    const span = spans.get(part);
    const fits = (at: number) => !!span && at - tab / 2 >= span[0] + shoulder && at + tab / 2 <= span[1] - shoulder;
    const step = stagger && s.index % 2 === 1 ? stagger : 0;
    let mine = rows.map(at => at + step).filter(fits);
    // A short piece that misses every row still gets one tab of its own, if it has the room.
    if (!mine.length && span && fits((span[0] + span[1]) / 2)) mine = [(span[0] + span[1]) / 2];
    if (!mine.length) { loose++; continue; }
    const added = mine.map(at => rect(at - tab / 2, o.backY - tabDepth, at + tab / 2, o.backY + 0.02));
    const merged = unionPolygons([part.outer, ...added]);
    if (!merged.length) { loose++; continue; }
    part.outer = signedArea(part.outer) >= 0 ? ensureCCW(merged[0]) : ensureCW(merged[0]);
    part.sourceArea = area(part.outer);
    for (const at of mine) tabs.push({ slab: s.index, at });
  }
  if (!tabs.length) return { ...empty, rows, loose };

  // The backer: one board behind the whole stack, a little wider so the outer slots stay closed.
  const border = Math.max(0.25, o.border);
  const count = layers.filter(l => l.parts.some(p => p.role !== 'backer')).length;
  const first = slabs.find(s => s.parts.length)?.index ?? 0;
  const last = [...slabs].reverse().find(s => s.parts.length)?.index ?? count - 1;
  const a0 = first * o.pitch - border, a1 = last * o.pitch + t + border;      // across the stack
  const b0 = lo + 0.125, b1 = hi - 0.125;                                      // along the slabs, tucked just inside their ends
  // Backer frame, as slabSilhouette draws it: vertical slabs x = -stack, y = up; horizontal x = across, y = stack.
  const vertical = o.direction === 'vertical';
  const place = (across0: number, along0: number, across1: number, along1: number): Polyline =>
    vertical ? rect(-across1, along0, -across0, along1) : rect(along0, across0, along1, across1);
  const slotOf = (s: Tab) => {
    const mid = s.slab * o.pitch + t / 2;
    return place(mid - slotWidth / 2, s.at - slotLength / 2, mid + slotWidth / 2, s.at + slotLength / 2);
  };

  // Boards no bigger than the sheet. A seam runs down the middle of a slab's column of slots, so
  // that slab's tabs bridge the two boards and the seam hides behind it.
  const along = b1 - b0;
  const span = a1 - a0;
  const { boards, room } = backerBoards(span, along, o.sheetWidth, o.sheetHeight);
  if (!room) warnings.push({ id: 'slots-long', severity: 'warning', message: `The fins are ${(hi - lo).toFixed(1)} in long, longer than the sheet. Make the piece shorter, or set a bigger sheet.` });
  const perBoard = Math.ceil((last - first + 1) / boards);
  const seams: number[] = [];     // slab index whose slots each seam splits
  for (let k = 1; k < boards; k++) seams.push(first + k * perBoard);
  const edges = [a0, ...seams.map(i => i * o.pitch + t / 2), a1];

  const backers: Part2D[] = [];
  const layerIndex = layers.length;
  for (let k = 0; k < edges.length - 1; k++) {
    const e0 = edges[k], e1 = edges[k + 1];
    const from = k === 0 ? first : seams[k - 1], to = k === edges.length - 2 ? last : seams[k];
    const holes: Polyline[] = [], notches: Polyline[] = [];
    for (const s of tabs) {
      if (s.slab < from || s.slab > to) continue;
      const onSeam = (k > 0 && s.slab === from) || (k < edges.length - 2 && s.slab === to);
      (onSeam ? notches : holes).push(slotOf(s));
    }
    const board = place(e0, b0, e1, b1);
    const outer = notches.length ? differencePolygons([board], notches)[0] ?? board : board;
    const bb = bounds(outer);
    if (Math.min(bb.width, bb.height) > Math.min(o.sheetWidth, o.sheetHeight) + 1e-6 || Math.max(bb.width, bb.height) > Math.max(o.sheetWidth, o.sheetHeight) + 1e-6) {
      if (room) warnings.push({ id: 'slots-board', severity: 'warning', message: `Backer board ${k + 1} is ${bb.width.toFixed(1)} × ${bb.height.toFixed(1)} in, bigger than the sheet.` });
    }
    // The label goes on clear board between the first two rows of slots, never across a slot.
    const clear = rows.length > 1 && rows[1] - rows[0] > slotLength + stagger + 1 && e1 - e0 > 3
      ? [place(e0 + 1, rows[0] + stagger + slotLength / 2 + 0.25, e1 - 1, rows[1] - slotLength / 2 - 0.25)] : undefined;
    backers.push({
      id: `BK${k + 1}`, layerIndex, islandIndex: k,
      label: boards > 1 ? `BK${k + 1} ${from + 1}-${to + 1}` : 'BK',
      outer: ensureCCW(outer), structuralHoles: holes.map(ensureCW), hollowCuts: [], dowels: [],
      sourceArea: area(outer), warnings: [], role: 'backer', keepSolid: clear
    });
  }

  if (slotWidth < bit - 1e-6) {
    warnings.push({ id: 'slots-bit', severity: 'warning', message: `The slots are ${slotWidth.toFixed(3)} in wide, narrower than the ${bit.toFixed(3)} in bit. Cut them with a bit no wider than the stock, and set that bit size here.` });
  }
  if (stagger) {
    warnings.push({ id: 'slots-stagger', severity: 'info', message: `The fins sit close, so every other fin's tabs are stepped ${stagger.toFixed(2)} in along and the slots fall in two lines. That keeps solid board between neighbouring slots.` });
  }
  if (loose) {
    warnings.push({ id: 'slots-loose', severity: 'warning', message: `${loose} ${loose === 1 ? 'piece is' : 'pieces are'} too short to carry a tab. Glue ${loose === 1 ? 'it' : 'them'} to the backer by the back edge.` });
  }
  warnings.push({
    id: 'slots-info', severity: 'info',
    message: `Slotted backer: ${backers.length === 1 ? 'one board' : `${backers.length} boards that meet behind a fin`} (BK), ${rows.length} rows of slots. Each slot is ${slotLength.toFixed(2)} × ${slotWidth.toFixed(3)} in for a ${tab.toFixed(2)} in tab; the extra length clears the ${bit.toFixed(3)} in bit's round corners. Screw the backer to the wall, etched face in, then tap the fins in, with glue if the fit is loose.`
  });
  return { backers, rows, tabs: tabs.length, loose, slotLength, slotWidth, tabDepth, across: span, along, staggered: stagger > 0, warnings };
}
