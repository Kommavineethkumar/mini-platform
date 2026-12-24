// A dashboard for each part of the day (Labs): what each tile was kept for, in this workspace's storage beside the layout (never in
// it, so an export or the lab going off shows everything as before), and which tiles that sets aside now. The Store owns it, because
// a tile set aside is neither drawn nor refreshed. With the lab off nothing is read, and `aside` is always the same empty set.
import { batch, computed, signal } from "@preact/signals";
import { asDashError } from "./client";
import { PARTS_KEY, parseParts, partAt, partOf, partsOf, waitingAt, withPart, type Part, type PartRecord } from "./core/dayparts";
import { labOn } from "./core/labs";
import type { Instance } from "./core/types";
import type { Store } from "./store";

const NONE: ReadonlyMap<string, Part> = new Map();
const same = (a: ReadonlyMap<string, Part>, b: ReadonlyMap<string, Part>): boolean => a.size === b.size && [...a].every(([id, p]) => b.get(id) === p);

export class DayParts {
  /** This workspace's choices; null while the lab is off or they are not read yet. A removed tile stays here until the next load, so an Undo brings its part back. */
  readonly record = signal<PartRecord | null>(null);
  /** The part of day on screen. It follows the clock only through `follow`, which waits while a tile is in use. */
  readonly part = signal<Part>("morning");
  /** "Show all", for now: until the next part of day. */
  readonly all = signal(false);
  private last = NONE;
  /** The tiles kept for another part of the day. The same map as before when nothing in it changed. */
  readonly waiting = computed<ReadonlyMap<string, Part>>(() => {
    const doc = this.store.doc.value, r = this.record.value;
    const next = this.on && doc && r ? waitingAt(r, doc.items, this.part.value) : NONE;
    if (!same(this.last, next)) this.last = next.size ? next : NONE;
    return this.last;
  });
  /** The tiles not on screen now: none while editing or after Show all. */
  readonly aside = computed<ReadonlyMap<string, Part>>(() => (this.store.editing.value || this.all.value ? NONE : this.waiting.value));

  /** What storage holds, as text; null when it could not be read, and then nothing is written over it before it has been. */
  private saved: string | null = null;
  private ws = "";
  private writing: Promise<void> = Promise.resolve();
  private seq = 0;
  private team = false;

  constructor(private store: Store, private now: () => number) {}

  /** Never on a dashboard the organization fixed. */
  get on(): boolean { return labOn(this.store.mine.value, "labsDayparts") && !this.store.fixed.value; }

  /** Read a workspace's choices. The Store waits for it before it draws, so no tile shows and then goes. */
  async read(ws: string): Promise<void> {
    const seq = ++this.seq;
    batch(() => { this.record.value = null; this.all.value = false; });
    if (!labOn(this.store.mine.peek(), "labsDayparts")) return;
    let saved: string | null = null, r: PartRecord = {};
    try { r = parseParts(await this.store.kv.get(PARTS_KEY, ws)); saved = JSON.stringify(r); } catch { /* everything shows; the next choice reads again first */ }
    if (seq !== this.seq || !labOn(this.store.mine.peek(), "labsDayparts")) return;
    batch(() => { this.ws = ws; this.saved = saved; this.part.value = partAt(this.now()); this.record.value = r; });
  }

  /** The person's settings changed: the lab going on reads, going off lets everything go. */
  settings(was: boolean): void {
    const is = labOn(this.store.mine.peek(), "labsDayparts");
    if (is === was) return;
    void this.read(this.store.docWorkspace);
  }

  /** Whether a tile is pointed at, focused in, open or being edited. ui/DayPartsLine.tsx knows. */
  busy: () => boolean = () => false;
  /** The clock moved. While a tile is in use what is on screen stays; the next minute asks again. */
  follow(): void {
    const p = partAt(this.now());
    if (p === this.part.peek() || this.busy()) return;
    batch(() => { this.part.value = p; this.all.value = false; });
  }

  partOf(inst: Instance): Part | null { return partOf(this.record.value ?? {}, inst); }

  /** Keep a tile for a part of the day, or null for all day. */
  async pick(id: string, part: Part | null): Promise<void> {
    const r = this.record.peek(), ws = this.ws, seq = this.seq;
    if (!r || ws !== this.store.docWorkspace) return;
    this.record.value = withPart(r, id, part);
    if (this.saved === null) {
      // The first read failed. What is stored must not be lost to this one choice: read it now, and put the choices made since on top.
      try {
        const stored = parseParts(await this.store.kv.get(PARTS_KEY, ws));
        if (seq !== this.seq) return;
        if (this.saved === null) { this.saved = JSON.stringify(stored); this.record.value = withPart({ ...stored, ...this.record.peek() }, id, part); }
      } catch (e) { if (seq === this.seq) this.failed(e); return; }
    }
    this.tidy();
  }

  /**
   * Write what the tiles on this dashboard were kept for, if that is not what storage has. Tiles removed since are forgotten,
   * but not on a team's layout: a widget can be missing there because its app is, and nobody removed it.
   */
  tidy(fromTeam = this.team): void {
    this.team = fromTeam;
    const doc = this.store.doc.peek(), r = this.record.peek(), ws = this.ws;
    if (!doc || !r || this.saved === null || this.store.fixed.peek() || ws !== this.store.docWorkspace) return;
    const next = fromTeam ? r : partsOf(r, doc.items), text = JSON.stringify(next);
    if (text === this.saved) return;
    this.saved = text;
    this.writing = this.writing.then(() => this.store.kv.set(PARTS_KEY, next, ws)).catch((e) => {
      if (this.ws === ws && this.saved === text) { this.saved = ""; this.failed(e); } // the next change writes it again
    });
  }
  private failed(e: unknown): void { this.store.say(`Couldn't save that: ${asDashError(e).message}`, "warn"); }
}
