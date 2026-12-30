// The command history in storage, for a person who keeps it (`persistHistory`). Every Terminal on screen has a history of its own and one
// stored list: what is stored is read and put under this one's before each write, so none takes away what another ran. What could not be
// read is not written over.
import { type CommandHistory, HISTORY_KEY } from "./history";

export class KeptHistory {
  private known = false;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private readonly kv: { get(key: string): Promise<unknown>; set(key: string, v: unknown): Promise<unknown>; delete(key: string): Promise<unknown> }, private readonly history: CommandHistory, private readonly keeps: () => boolean) {}

  /** What was kept, put under what was run since Terminal opened. */
  async read(): Promise<void> {
    if (!this.keeps()) return;
    try { this.history.merge(await this.kv.get(HISTORY_KEY)); this.known = true; } catch { /* read again before the next write */ }
  }

  /** `closing`: the page is going, so there is no time to look what another Terminal stored since. */
  save(closing = false): Promise<void> {
    const write = async () => {
      if (!this.keeps()) return;
      const { lines, back } = this.history.store();
      try { await this.kv.set(HISTORY_KEY, lines); } catch (e) { back(); throw e; }
    };
    if (closing) return this.known ? write().catch(() => {}) : Promise.resolve();
    const work = this.queue.then(async () => {
      if (!this.keeps()) return;
      this.history.merge(await this.kv.get(HISTORY_KEY));
      this.known = true;
      await write();
    }).catch(() => { /* not remembered: tried again with the next command */ });
    this.queue = work;
    return work;
  }

  /** The person keeps no history any more. */
  drop(): void { this.history.unstored(); this.queue = this.queue.then(() => this.kv.delete(HISTORY_KEY)).catch(() => {}); void this.kv.delete(HISTORY_KEY).catch(() => {}); }
}
