// Long work in small steps: opening a big file never holds the window for more than a frame or two, can be stopped, and says
// how far it is.

import { TableError } from "../types";
import { clock } from "./plain";

/** How long to work before letting the window have a turn. Well under the 30 ms at which a person starts to notice. */
const SLICE_MS = 12;

/** The clock that never goes back. An app's worker has only the other one. */
const clock = (): number => (typeof performance === "undefined" ? Date.now() : performance.now());

/** A turn of the event loop. Not a timer: nested timers wait at least 4 ms each, and a second when the window is hidden. */
const turn = (): Promise<void> => new Promise((done) => {
  if (typeof MessageChannel === "undefined") { setTimeout(done, 0); return; }
  const channel = new MessageChannel();
  channel.port1.onmessage = () => { channel.port1.close(); done(); };
  channel.port2.postMessage(0);
});

export class Work {
  private last = clock();
  private from = 0;
  private to = 1;
  constructor(private readonly signal?: AbortSignal, private readonly tell?: (done: number) => void) {}

  /** The share of the whole that the next steps are: their 0 to 1 is `from` to `to` of the whole. */
  part(from: number, to: number): this { this.from = from; this.to = to; return this; }

  /** The same small steps for a save, which is never stopped half way and tells nothing. */
  quiet(): Work { return new Work(); }

  check(): void { if (this.signal?.aborted) throw new TableError("stopped", "Opening this file was stopped."); }

  /** Cheap enough to ask every few hundred cells. */
  due(): boolean { return clock() - this.last > SLICE_MS; }

  /** Let the window have its turn. `done` is 0 to 1 of the present part. */
  async rest(done: number): Promise<void> {
    this.check();
    this.say(done);
    await turn();
    this.check();
    this.last = clock();
  }

  say(done: number): void { this.tell?.(this.from + (this.to - this.from) * Math.min(1, Math.max(0, done))); }
}
