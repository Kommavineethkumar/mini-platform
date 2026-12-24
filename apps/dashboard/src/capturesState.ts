// The last three things written down today (core/captures.ts), shared by the greeting's box and the Write it down tile. The Store owns
// it. A new day starts empty by itself.
import { signal } from "@preact/signals";
import { CAPTURED_KEY, CAPTURED_MAX, dayKey, readCaptured, type Captured } from "./core/captures";
import type { Store } from "./store";

export class Captures {
  private readonly kept = signal<{ day: string; items: Captured[] }>({ day: "", items: [] });
  private readFor: string | null = null;
  constructor(private store: Store, private now: () => number) {}

  /** Today's, the newest first. Subscribes to the clock, so yesterday's go at midnight. */
  get list(): Captured[] { const k = this.kept.value; return k.day === dayKey(this.store.minute.value) ? k.items : []; }

  async load(): Promise<void> {
    const ws = this.store.workspace();
    if (this.readFor === ws) return;
    this.readFor = ws; this.kept.value = { day: "", items: [] };
    const v = await this.store.kv.get(CAPTURED_KEY, ws).catch(() => null);
    // Something written down while the read was under way is newer than what was read.
    if (this.readFor === ws && !this.kept.peek().day) this.kept.value = { day: dayKey(this.now()), items: readCaptured(v, this.now()) };
  }
  add(c: Captured): void { this.put([c, ...this.list.filter((x) => !(x.app === c.app && x.id === c.id && x.title === c.title))].slice(0, CAPTURED_MAX)); }
  clear(): void { this.put([]); }
  private put(items: Captured[]): void {
    this.kept.value = { day: dayKey(this.now()), items };
    void this.store.kv.set(CAPTURED_KEY, this.kept.peek(), this.store.workspace()).catch(() => { /* it is only a convenience */ });
  }
}
