import type { PlateStack } from './plates';
import type { Shade } from './shade';
import { layerColours } from './ramps';
import type { PaintSettings } from './types';

/** What a picture of the painted piece is made from. */
export interface Art { stack: PlateStack; shade: Shade }

type Colours = Pick<PaintSettings, 'ramp' | 'backer'>;

const paths = new WeakMap<PlateStack, { board: Path2D; layers: Path2D[] }>();

function pathsOf(stack: PlateStack) {
  let p = paths.get(stack);
  if (!p) {
    const add = (path: Path2D, poly: { x: number; y: number }[]) => { poly.forEach((q, i) => i ? path.lineTo(q.x, q.y) : path.moveTo(q.x, q.y)); path.closePath(); };
    const board = new Path2D();
    add(board, stack.board);
    p = { board, layers: stack.layers.map(layer => { const path = new Path2D(); for (const piece of layer) { add(path, piece.outer); for (const hole of piece.holes) add(path, hole); } return path; }) };
    paths.set(stack, p);
  }
  return p;
}

const sheets = new WeakMap<Shade, { light: HTMLCanvasElement; glint: HTMLCanvasElement; wall: HTMLCanvasElement }>();

function canvasOf(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width)); canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

/** The light as three sheets to lay over a picture: what darkens the paint, what brightens it, and the shadow on the wall. */
function sheetsOf(shade: Shade, stack: PlateStack) {
  let s = sheets.get(shade);
  if (s) return s;
  const { width: w, height: h, pad, light, glint } = shade, n = w * h, bw = w - 2 * pad, bh = h - 2 * pad;
  const onBoard = (x: number, y: number) => stack.shape === 'circle' ? (x + 0.5 - w / 2) ** 2 + (y + 0.5 - h / 2) ** 2 <= (bw / 2) ** 2 : x >= pad && y >= pad && x < pad + bw && y < pad + bh;
  const make = (fill: (i: number, x: number, y: number, px: Uint8ClampedArray) => void) => {
    const canvas = canvasOf(w, h), ctx = canvas.getContext('2d')!, img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) fill(y * w + x, x, y, img.data);
    ctx.putImageData(img, 0, 0);
    return canvas;
  };
  // Scaled up, a cell at the rim blends with its neighbour across it. Give that neighbour the rim's own
  // value, so the board's edge does not pick up the wall's shadow or the other way round.
  const across = (i: number, x: number, y: number, side: boolean) => {
    let sum = 0, count = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const X = x + dx, Y = y + dy;
      if (X < 0 || Y < 0 || X >= w || Y >= h || onBoard(X, Y) !== side) continue;
      sum += light[Y * w + X]; count++;
    }
    return count ? sum / count : light[i];
  };
  const board = new Uint8Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) board[y * w + x] = onBoard(x, y) ? 1 : 0;
  s = {
    light: make((i, x, y, px) => { const v = board[i] ? light[i] : across(i, x, y, true); px[4 * i] = px[4 * i + 1] = px[4 * i + 2] = v; px[4 * i + 3] = 255; }),
    glint: make((i, _x, _y, px) => { px[4 * i] = px[4 * i + 1] = px[4 * i + 2] = 255; px[4 * i + 3] = glint[i]; }),
    wall: make((i, x, y, px) => { px[4 * i + 3] = 255 - (board[i] ? across(i, x, y, false) : light[i]); })
  };
  sheets.set(shade, s);
  return s;
}

/**
 * Paint the finished piece onto a canvas `px` pixels wide: flat paint on each layer, then the light over
 * it. `wall` keeps some wall round the piece, with its shadow on it; without, the picture is the board's
 * own size and see-through outside it.
 */
export function drawArt(canvas: HTMLCanvasElement, art: Art, paint: Colours, px: number, wall = true) {
  const { stack, shade } = art, p = pathsOf(stack), light = sheetsOf(shade, stack);
  const pad = wall ? shade.pad : 0, cells = shade.width - 2 * shade.pad, scale = px / (cells + 2 * pad);
  const width = Math.round(px), height = Math.round((shade.height - 2 * shade.pad + 2 * pad) * scale);
  const inch = cells / stack.width * scale, left = pad * scale, foot = height - pad * scale;
  const piece = canvasOf(width, height), ctx = piece.getContext('2d')!;
  const inches = () => ctx.setTransform(inch, 0, 0, -inch, left, foot), pixels = () => ctx.setTransform(1, 0, 0, 1, 0, 0);
  const lay = (to: CanvasRenderingContext2D, sheet: HTMLCanvasElement) => { to.imageSmoothingQuality = 'high'; to.drawImage(sheet, (pad - shade.pad) * scale, (pad - shade.pad) * scale, shade.width * scale, shade.height * scale); };

  inches();
  ctx.fillStyle = paint.backer;
  ctx.fill(p.board);
  const colours = layerColours(paint.ramp, stack.layers.length);
  p.layers.forEach((path, k) => { ctx.fillStyle = colours[k]; ctx.fill(path, 'evenodd'); });
  pixels();
  ctx.globalCompositeOperation = 'multiply';
  lay(ctx, light.light);
  ctx.globalCompositeOperation = 'screen';
  lay(ctx, light.glint);
  // The sheets of light covered the whole canvas: cut it back to the board.
  ctx.globalCompositeOperation = 'destination-in';
  inches();
  ctx.fill(p.board);

  canvas.width = width; canvas.height = height;
  const out = canvas.getContext('2d')!;
  out.clearRect(0, 0, width, height);
  if (wall) lay(out, light.wall);
  out.drawImage(piece, 0, 0);
}

/** The piece on its own as an image address, for drawings that take one. */
export function artUrl(art: Art, paint: Colours, px: number): string {
  if (typeof document === 'undefined') return '';
  const canvas = document.createElement('canvas');
  drawArt(canvas, art, paint, px, false);
  return canvas.toDataURL('image/png');
}
