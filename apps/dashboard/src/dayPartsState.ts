// A dashboard for each part of the day (Labs): what each tile was kept for, in this workspace's storage beside the layout (never in
// it, so an export or the lab going off shows everything as before), and which tiles that sets aside now. The Store owns it, because
// a tile set aside is neither drawn nor refreshed (`store.aside`). How it is read and written: tileRecord.ts. With the lab off nothing is read, and `aside` is always the same empty set.
import { batch, computed, signal } from "@preact/signals";
import { PARTS_KEY, parseParts, partAt, partOf, waitingAt, withPart, type Part } from "./core/dayparts";
import { labOn } from "./core/labs";
import type { Instance } from "./core/types";
import type { Store } from "./store";
import { TileRecord } from "./tileRecord";

const NONE: ReadonlyMap<string, Part> = new Map();
const same = (a: ReadonlyMap<string, Part>, b: ReadonlyMap<string, Part>): boolean => a.size === b.size && [...a].every(([id, p]) => b.get(id) === p);

export class DayParts extends TileRecord<Part> {
  /** The part of day on screen. It follows the clock only through `follow`, which waits while a tile is in use. */
  readonly part = signal<Part>("morning");
  /** "Show all", for now: until the next part of day. */
  readonly all = signal(false);
  private last = NONE;
  /** The tiles kept for another part of the day, but not those kept for another project. The same map as before when nothing in it changed. */
  readonly waiting = computed<ReadonlyMap<string, Part>>(() => {
    const doc = this.store.doc.value, r = this.record.value, elsewhere = this.store.projectTiles.elsewhere.value;
    const next = this.on && doc && r ? waitingAt(r, elsewhere.size ? doc.items.filter((i) => !elsewhere.has(i.id)) : doc.items, this.part.value) : NONE;
    if (!same(this.last, next)) this.last = next.size ? next : NONE;
    return this.last;
  });
  /** The tiles not on screen now: none while editing or after Show all. */
  readonly aside = computed<ReadonlyMap<string, Part>>(() => (this.store.editing.value || this.all.value ? NONE : this.waiting.value));

  constructor(store: Store, private now: () => number) { super(store, PARTS_KEY, parseParts); }

  /** Never on a dashboard the organization fixed. */
  get on(): boolean { return labOn(this.store.mine.value, "labsDayparts") && !this.store.fixed.value; }

  protected override reads(): boolean { return labOn(this.store.mine.peek(), "labsDayparts"); }
  protected override reset(): void { this.all.value = false; }
  protected override arrived(): void { this.part.value = partAt(this.now()); }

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
  pick(id: string, part: Part | null): Promise<void> { return this.change((r) => withPart(r, id, part)); }
}
