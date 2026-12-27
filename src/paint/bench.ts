import { halfFloats } from './nets';
import { cutPlates, type PlateStack } from './plates';
import { shade, type Shade } from './shade';
import { autoFrame, autoMarks, cutPeople, facesIn, lightOf, planesOf, type Planes } from './subject';
import { levelMap, type LevelMap } from './tone';
import type { Face, Frame, PaintSettings } from './types';

/**
 * The heavy work of a painted portrait in one place: read a photo once, then turn it into plates as
 * often as the settings change. Runs in a worker; where there is none, the page runs it itself.
 */

/** Bumped whenever the messages below change, so a page and a worker from different builds never talk past each other. */
export const PAINT_PROTOCOL = 1;

export interface PhotoIn {
  key: string;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  /** The same photo on the working grid cutouts and marks are kept on. */
  grid: { width: number; height: number; rgba: Uint8ClampedArray };
}

/** What was found in a photo. */
export interface Reading {
  /** 255 where a person is, on the photo's grid. Null when nobody was found. */
  mask: Uint8Array | null;
  marks: Uint8Array;
  faces: Face[];
  /** Set when the files that find people and faces could not be loaded. */
  failed?: string;
}

export interface StackIn {
  key: string;
  mask: Uint8Array | null;
  marks: Uint8Array | null;
  paint: PaintSettings;
  /** Width of the piece and thickness of a layer, in inches. */
  width: number;
  thickness: number;
  /** A quick, coarser version, for while a slider moves. */
  draft: boolean;
}

export interface StackOut {
  stack: PlateStack;
  map: LevelMap;
  shade: Shade;
  /** The part of the photo used, whether framed by hand or not. */
  frame: Frame;
  draft: boolean;
}

export type PaintJob =
  | { kind: 'photo'; photo: PhotoIn; models: { person: string; face: string } }
  | { kind: 'marks'; key: string; mask: Uint8Array | null }
  | { kind: 'stack'; input: StackIn };
export type PaintAnswer = { photo: Reading; marks: Uint8Array; stack: StackOut };
export type PaintRequest = PaintJob & { id: number };
export type PaintReply = { kind: 'hello'; protocol: number } | { kind: 'done'; id: number; value: PaintAnswer[PaintJob['kind']] } | { kind: 'failed'; id: number; message: string };

interface Held { width: number; height: number; light: Float32Array; grid: Planes; faces: Face[] }

/** Photos kept ready at once: the one in use and the last few looked at. */
export const KEPT = 5;
/** Said when a job names a photo this bench does not have, which means it has to be opened again. */
export const GONE = 'That photo is no longer open.';

async function weightsFrom(url: string): Promise<Float32Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url.split('/').pop()} did not load (${response.status})`);
  return halfFloats(new Uint8Array(await response.arrayBuffer()));
}

export function createBench() {
  const photos = new Map<string, Held>();
  let models: Promise<[Float32Array, Float32Array]> | null = null;
  const held = (key: string) => {
    const p = photos.get(key);
    if (!p) throw new Error(GONE);
    return p;
  };

  return {
    async photo({ photo, models: urls }: Extract<PaintJob, { kind: 'photo' }>): Promise<Reading> {
      const grid = planesOf(photo.grid.rgba, photo.grid.width, photo.grid.height);
      const entry: Held = { width: photo.width, height: photo.height, light: lightOf(planesOf(photo.rgba, photo.width, photo.height)), grid, faces: [] };
      photos.set(photo.key, entry);
      while (photos.size > KEPT) photos.delete(photos.keys().next().value!);
      try {
        models ??= Promise.all([weightsFrom(urls.person), weightsFrom(urls.face)]);
        const [person, face] = await models;
        const mask = cutPeople(person, grid);
        entry.faces = facesIn(face, grid, mask);
        return { mask, marks: autoMarks(grid, mask, entry.faces), faces: entry.faces };
      } catch (e) {
        // Without them the whole photo is still there to frame, touch up and cut.
        models = null;
        return { mask: null, marks: new Uint8Array(grid.width * grid.height), faces: [], failed: e instanceof Error ? e.message : String(e) };
      }
    },

    marks({ key, mask }: Extract<PaintJob, { kind: 'marks' }>): Uint8Array {
      const p = held(key);
      return autoMarks(p.grid, mask, p.faces);
    },

    stack({ input }: Extract<PaintJob, { kind: 'stack' }>): StackOut {
      const p = held(input.key), grid = { width: p.grid.width, height: p.grid.height };
      const frame = input.paint.frame ?? autoFrame(p, p.faces, input.mask, grid, input.paint.shape);
      const map = levelMap({ photo: p, mask: input.mask, marks: input.marks, grid, frame, faces: p.faces, paint: input.paint, width: input.width, ...(input.draft ? { cells: 420 } : {}) });
      return { stack: cutPlates(map), map, shade: shade(map, input.thickness, { samples: input.draft ? 12 : 24 }), frame, draft: input.draft };
    }
  };
}

export type Bench = ReturnType<typeof createBench>;

/** Hand one job to the bench. */
export async function runJob(bench: Bench, job: PaintJob): Promise<PaintAnswer[PaintJob['kind']]> {
  return job.kind === 'photo' ? bench.photo(job) : job.kind === 'marks' ? bench.marks(job) : bench.stack(job);
}
