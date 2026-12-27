/// <reference lib="webworker" />
/** Runs the painted portrait's bench off the main thread, one job after another. */
import { createBench, PAINT_PROTOCOL, runJob, type PaintReply, type PaintRequest, type StackOut } from './bench';

const bench = createBench();
const post = (msg: PaintReply, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer);

let queue: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<PaintRequest>) => {
  const job = e.data;
  queue = queue.then(async () => {
    try {
      const value = await runJob(bench, job);
      const out = job.kind === 'stack' ? value as StackOut : null;
      post({ kind: 'done', id: job.id, value }, out ? [out.map.levels.buffer, out.shade.light.buffer, out.shade.glint.buffer] as Transferable[] : []);
    } catch (err) {
      post({ kind: 'failed', id: job.id, message: err instanceof Error ? err.message : String(err) });
    }
  });
};
post({ kind: 'hello', protocol: PAINT_PROTOCOL });
