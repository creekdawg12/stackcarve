import type { PipelineResult, RodInfo } from '../types';

/** Threaded rod sizes, smallest first: the size a hole is drawn for is the largest that passes through it. */
const ROD_SIZES = [
  { diameter: 0.1875, name: '#10-24' },
  { diameter: 0.25, name: '1/4-20' },
  { diameter: 0.3125, name: '5/16-18' },
  { diameter: 0.375, name: '3/8-16' },
  { diameter: 0.5, name: '1/2-13' }
];

/** What to ask for at the hardware shop for a given hole, or a plain description when no common size fits. */
export function rodStock(holeDiameter: number): string {
  let fit: { diameter: number; name: string } | null = null;
  for (const size of ROD_SIZES) if (size.diameter <= holeDiameter - 1 / 64 + 1e-9) fit = size;
  return fit ? `${fit.name} threaded rod` : `threaded rod that slides through a ${Number(holeDiameter.toFixed(3))} in hole`;
}

/** True when the rods run through the body of spaced slabs, with spacers and nuts, and not just a hidden pair. */
export function hasThroughRods(result: PipelineResult): boolean {
  return result.buildMode === 'slabs' && result.rods.some(r => r.role != null);
}

/** The rod you would hang upright slabs by: the higher of the two along the back edge. */
export function hangingRod(result: PipelineResult): RodInfo | null {
  if (result.slabDirection !== 'vertical') return null;
  const back = result.rods.filter(r => r.role === 'back');
  return back.length ? back.reduce((m, r) => r.x > m.x ? r : m) : null;
}

export interface RodTotals {
  count: number;
  totalLength: number;
  spacers: number;
  /** Full nuts, each with a washer, on rod ends in the open. */
  nuts: number;
  washers: number;
  /** Thin nuts on rod ends inside the stack, in a gap. */
  thinNuts: number;
  /** Rod ends inside the stack with no room for a nut, glued into their last slab. */
  glued: number;
}

export function rodTotals(result: PipelineResult): RodTotals {
  const ends = result.rods.flatMap(r => r.ends ?? ['nut', 'nut']);
  const nuts = ends.filter(e => e === 'nut').length;
  return {
    count: result.rods.length,
    totalLength: result.rods.reduce((n, r) => n + r.length, 0),
    spacers: result.rods.reduce((n, r) => n + r.spacerCount, 0),
    nuts, washers: nuts,
    thinNuts: ends.filter(e => e === 'thin').length,
    glued: ends.filter(e => e === 'glued').length
  };
}

/** The fasteners for the rod ends, as one phrase for a list: "14 nuts and 14 washers, plus 8 thin nuts". */
export function fastenersText(t: RodTotals): string {
  const parts = [`${t.nuts} nut${t.nuts === 1 ? '' : 's'} and ${t.washers} washer${t.washers === 1 ? '' : 's'}`];
  if (t.thinNuts) parts.push(`${t.thinNuts} thin nut${t.thinNuts === 1 ? '' : 's'}`);
  return parts.join(', plus ');
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!));

/**
 * The rod map: every slab's outline laid over the others, seen from the side the rods are seen end
 * on, with each rod marked and a cut list beside it. Upright slabs are drawn with the wall on the
 * left and up at the top; side to side slabs are seen from above with the wall at the top.
 * It is the drawing to have at the bench when the stack goes together.
 */
export function rodMapSvg(result: PipelineResult, title = 'Rod map'): string {
  const parts = result.layers.flatMap(l => l.parts).filter(p => p.role !== 'backer');
  if (!parts.length || !result.rods.length) return '';
  const vertical = result.slabDirection === 'vertical';
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of parts) for (const q of p.outer) {
    if (q.x < minX) minX = q.x;
    if (q.x > maxX) maxX = q.x;
    if (q.y < minY) minY = q.y;
    if (q.y > maxY) maxY = q.y;
  }
  const along = maxX - minX, depth = maxY - minY;
  // Upright slabs: depth runs to the right and the slab's length runs up. Side to side: length runs across, depth down.
  const wIn = vertical ? depth : along, hIn = vertical ? along : depth;
  // One column, so it reads on a phone and prints on a sheet: the drawing, then the cut list under it.
  const W = 460, pad = 26, head = 50, rowH = 23;
  const s = Math.min((W - 2 * pad - 30) / wIn, 560 / hIn);
  const dw = wIn * s, dh = hIn * s;
  const ox = pad + Math.max(0, (W - 2 * pad - dw) / 2) * (vertical ? 0.35 : 1);
  const tableY = head + dh + 44;
  const rows = result.rods.length;
  const H = Math.round(tableY + (rows + 2) * rowH + 92);
  const px = (x: number, y: number) => vertical
    ? [ox + (y - minY) * s, head + (maxX - x) * s]
    : [ox + (maxX - x) * s, head + (y - minY) * s];
  const f = (n: number) => n.toFixed(1);
  const ink = '#1d2a24', soft = '#55604f';

  let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Barlow, Arial, sans-serif">`;
  out += `<rect width="${W}" height="${H}" fill="#f3f0e2"/>`;
  out += `<text x="${pad}" y="30" font-size="19" font-weight="700" fill="${ink}">${esc(title)}</text>`;
  // The wall.
  out += vertical
    ? `<rect x="${f(ox - 9)}" y="${head - 4}" width="9" height="${f(dh + 8)}" fill="#c9c5b0"/><line x1="${f(ox)}" y1="${head - 4}" x2="${f(ox)}" y2="${f(head + dh + 4)}" stroke="${ink}" stroke-width="1.4"/>`
    : `<rect x="${f(ox - 4)}" y="${head - 9}" width="${f(dw + 8)}" height="9" fill="#c9c5b0"/><line x1="${f(ox - 4)}" y1="${head}" x2="${f(ox + dw + 4)}" y2="${head}" stroke="${ink}" stroke-width="1.4"/>`;
  for (const p of parts) {
    const d = p.outer.map((q, i) => { const [x, y] = px(q.x, q.y); return `${i ? 'L' : 'M'}${f(x)} ${f(y)}`; }).join('') + 'Z';
    out += `<path d="${d}" fill="#b98a55" fill-opacity="0.045" stroke="#6a5238" stroke-width="0.55"/>`;
  }
  const slices = result.layers.filter(l => l.parts.some(p => p.role !== 'backer')).length;
  result.rods.forEach(r => {
    const [x, y] = px(r.x, r.y);
    const back = r.role === 'back';
    const radius = Math.max(5.5, r.holeDiameter / 2 * s + 3);
    // A rod through every slab is drawn solid; one through a few is drawn lighter.
    const share = (r.toLayer - r.fromLayer + 1) / Math.max(1, slices);
    out += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(radius)}" fill="${back ? '#1f6f8b' : '#c8541a'}" fill-opacity="${(0.45 + 0.55 * share).toFixed(2)}" stroke="${ink}" stroke-width="0.9"/>`;
    out += `<text x="${f(x + radius + 3)}" y="${f(y + 5)}" font-size="14" font-weight="700" fill="${ink}" stroke="#f3f0e2" stroke-width="3.2" paint-order="stroke">${r.columnId}</text>`;
  });
  out += `<text x="${pad}" y="${f(head + dh + 24)}" font-size="13" fill="${soft}">${vertical ? 'Seen from the side. The wall is on the left and up is up.' : 'Seen from above. The wall is at the top.'}</text>`;
  // The cut list.
  const cols = [pad, pad + 62, pad + 176, pad + 318];
  const row = (i: number, cells: string[], bold = false) => cells.map((c, k) => `<text x="${cols[k]}" y="${f(tableY + i * rowH)}" font-size="15" ${bold ? 'font-weight="700" ' : ''}fill="${ink}">${esc(c)}</text>`).join('');
  const rule = (i: number) => `<line x1="${pad}" y1="${f(tableY + i * rowH + 7)}" x2="${W - pad}" y2="${f(tableY + i * rowH + 7)}" stroke="${ink}" stroke-width="0.8"/>`;
  out += row(0, ['Rod', 'Cut to', 'Through slabs', 'Spacers'], true) + rule(0);
  result.rods.forEach((r, i) => {
    const y = tableY + (i + 1) * rowH;
    out += `<circle cx="${pad + 46}" cy="${f(y - 5)}" r="4.5" fill="${r.role === 'back' ? '#1f6f8b' : '#c8541a'}"/>`;
    out += row(i + 1, [r.columnId, `${r.length.toFixed(2)} in`, `${r.fromLayer + 1} to ${r.toLayer + 1}`, String(r.spacerCount)]);
  });
  const t = rodTotals(result);
  out += rule(rows) + row(rows + 1.15, ['All', `${(t.totalLength / 12).toFixed(1)} ft`, '', String(t.spacers)], true);
  const ky = tableY + (rows + 2.45) * rowH;
  out += `<circle cx="${pad + 6}" cy="${f(ky - 5)}" r="5" fill="#1f6f8b"/><text x="${pad + 18}" y="${f(ky)}" font-size="13" fill="${soft}">along the back edge</text>`;
  out += `<circle cx="${pad + 176}" cy="${f(ky - 5)}" r="5" fill="#c8541a"/><text x="${pad + 188}" y="${f(ky)}" font-size="13" fill="${soft}">through the body</text>`;
  out += `<text x="${pad}" y="${f(ky + 22)}" font-size="13" fill="${soft}">Each rod passes through the slabs listed, with a spacer in every gap.</text>`;
  out += `<text x="${pad}" y="${f(ky + 39)}" font-size="13" fill="${soft}">For the rod ends: ${esc(fastenersText(t))}.</text>`;
  return out + '</svg>';
}
