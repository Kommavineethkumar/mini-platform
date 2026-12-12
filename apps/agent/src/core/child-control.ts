import { HeadlessControl, anySignal, withoutRemoteSteers, type RemoteCommand } from "./control";
import { stableStringify } from "./stall";
import { K, updateKv } from "./store";
import type { KvStore, RunControl } from "./types";

/** A child owns its remote keys and cancellation, while inheriting parent pause and stop. */
export class ChildControl extends HeadlessControl {
  private id = "";
  private aborter = new AbortController();
  private linked: ReturnType<typeof anySignal>;
  // The worker runtime has setTimeout but no setInterval, so polling re-arms a timeout after each poll.
  private timer?: ReturnType<typeof setTimeout>;
  private live = false;
  // Each bind starts a new chain; a poll from an older chain that finishes later does not re-arm.
  private chain = 0;
  private polling?: Promise<void>;
  readonly signal: AbortSignal;
  constructor(store: KvStore, private parent?: RunControl, parentSignal?: AbortSignal, parentRunId?: string) {
    let stop = () => {};
    super(async () => {
      if (parentRunId && await store.get(K.stop(parentRunId))) stop();
      return this.id ? { stop: await store.get(K.stop(this.id)), ctl: await store.get<RemoteCommand>(K.ctl(this.id)) } : {};
    }, () => stop(), { pollMs: 500, ackSteers: async (observed) => {
      await updateKv<RemoteCommand>(store, K.ctl(this.id), (current) => stableStringify(current) === stableStringify(observed) ? withoutRemoteSteers(observed) : current);
    } });
    stop = () => this.aborter.abort();
    this.parent = parent ?? (parentRunId ? new HeadlessControl(async () => ({
      stop: await store.get(K.stop(parentRunId)), ctl: await store.get<RemoteCommand>(K.ctl(parentRunId)),
    }), () => stop()) : undefined);
    this.linked = anySignal(parentSignal, this.aborter.signal);
    this.signal = this.linked.signal;
  }
  bind(id: string) {
    this.id = id;
    if (this.signal.aborted) return;
    clearTimeout(this.timer);
    this.live = true;
    const chain = ++this.chain;
    const tick = () => {
      void this.poll().catch(() => undefined).finally(() => {
        if (this.live && chain === this.chain) this.timer = setTimeout(tick, 500);
      });
    };
    this.timer = setTimeout(tick, 500);
  }
  override get paused() { return super.paused || !!this.parent?.paused; }
  override get takenOver() { return super.takenOver || !!this.parent?.takenOver; }
  override poll() {
    // A run checkpoint must wait for the same Stop/Pause read if the timer started it first.
    this.polling ??= (async () => {
      await this.parent?.poll?.();
      await super.poll();
    })().finally(() => { this.polling = undefined; });
    return this.polling;
  }
  cancel() { this.aborter.abort(); this.dispose(); }
  dispose() { this.live = false; clearTimeout(this.timer); this.linked.dispose(); }
}
