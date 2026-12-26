// What some tiles are kept for (a part of the day, a project), by tile, in this workspace's storage beside the layout. Never in the
// layout, so an export, a team's layout and what the Agent reads of the Dashboard say nothing of it. dayPartsState.ts and
// projectTilesState.ts say what a tile is kept for and what that sets aside.
import { batch, signal } from "@preact/signals";
import { asDashError } from "./client";
import { partsOf } from "./core/dayparts";
import type { Store } from "./store";

type Rec<V> = Readonly<Record<string, V>>;

export abstract class TileRecord<V> {
  /** This workspace's choices; null while they are not read. A removed tile stays here until the next load, so an Undo brings its choice back. */
  readonly record = signal<Rec<V> | null>(null);
  /** What storage holds, as text; null when it could not be read, and then nothing is written over it before it has been. */
  private saved: string | null = null;
  private ws = "";
  private writing: Promise<void> = Promise.resolve();
  private seq = 0;
  private team = false;

  constructor(protected store: Store, private key: string, private parse: (v: unknown) => Rec<V>) {}

  /** Whether storage is looked at at all. */
  protected reads(): boolean { return true; }
  /** In one step with the record: before a read, and when it is there. */
  protected reset(): void {}
  protected arrived(): void {}

  /** Read a workspace's choices. The Store waits for it before it draws, so no tile shows and then goes. */
  async read(ws: string): Promise<void> {
    const seq = ++this.seq;
    batch(() => { this.record.value = null; this.reset(); });
    if (!this.reads()) return;
    let saved: string | null = null, r: Rec<V> = {};
    try { r = this.parse(await this.store.kv.get(this.key, ws)); saved = JSON.stringify(r); } catch { /* everything shows; the next choice reads again first */ }
    if (seq !== this.seq || !this.reads()) return;
    batch(() => { this.ws = ws; this.saved = saved; this.record.value = r; this.arrived(); });
  }

  protected async change(fn: (r: Rec<V>) => Rec<V>): Promise<void> {
    const r = this.record.peek(), ws = this.ws, seq = this.seq;
    if (!r || ws !== this.store.docWorkspace) return;
    this.record.value = fn(r);
    if (this.saved === null) {
      // The first read failed. What is stored must not be lost to this one choice: read it now, and put the choices made since on top.
      try {
        const stored = this.parse(await this.store.kv.get(this.key, ws));
        if (seq !== this.seq) return;
        if (this.saved === null) { this.saved = JSON.stringify(stored); this.record.value = fn({ ...stored, ...this.record.peek() }); }
      } catch (e) { if (seq === this.seq) this.failed(e); return; }
    }
    this.tidy();
  }

  /**
   * Write what the tiles on this dashboard are kept for, if that is not what storage has. Tiles removed since are forgotten,
   * but not on a team's layout: a widget can be missing there because its app is, and nobody removed it.
   */
  tidy(fromTeam = this.team): void {
    this.team = fromTeam;
    const doc = this.store.doc.peek(), r = this.record.peek(), ws = this.ws;
    if (!doc || !r || this.saved === null || this.store.fixed.peek() || ws !== this.store.docWorkspace) return;
    // What is kept for a tile of another dashboard stays; while those are not read, everything does.
    const others = this.store.pages.elsewhere();
    const next = fromTeam || !others ? r : partsOf(r, doc.items, others), text = JSON.stringify(next);
    if (text === this.saved) return;
    this.saved = text;
    this.writing = this.writing.then(() => this.store.kv.set(this.key, next, ws)).catch((e) => {
      if (this.ws === ws && this.saved === text) { this.saved = ""; this.failed(e); } // the next change writes it again
    });
  }
  private failed(e: unknown): void { this.store.say(`Couldn't save that: ${asDashError(e).message}`, "warn"); }
}
