// Widgets kept for the project the person is in (Labs: Projects; docs/design/projects.md): which project that is, as the shell says it
// (its name, colour and lasting key, nothing of what is in it), and which tiles that sets aside or puts first. The saved layout is never
// touched. The rules are in core/projectTiles.ts, the storage in tileRecord.ts. A dashboard the organization fixed shows everything.
import type { ProjectHere } from "@mini/kit";
import { batch, computed, signal } from "@preact/signals";
import { withPart } from "./core/dayparts";
import { PROJECT_TILES_KEY, elsewhereOf, generalOf, keptOf, onlyIn, ownOf, parseKept, renamed, withOnly, type Kept } from "./core/projectTiles";
import type { Instance } from "./core/types";
import type { Store } from "./store";
import { TileRecord } from "./tileRecord";

const NONE: ReadonlySet<string> = new Set();

export class ProjectTiles extends TileRecord<Kept> {
  /** The project the person is in; null outside one, while presenting or locked, and with the switch off. */
  readonly here = signal<{ key: string; name: string; color: string } | null>(null);
  /** Someone else may be looking: what is kept for a project does not show, not even while editing. */
  readonly hushed = signal(false);

  constructor(store: Store) { super(store, PROJECT_TILES_KEY, parseKept); }

  private get on(): boolean { return !this.store.fixed.value; }
  /** The project a tile can be kept for now. */
  readonly offered = computed(() => (this.on && !this.hushed.value ? this.here.value : null));
  /** What the sets below are made from; null when nothing is kept or it does not count now. */
  private readonly now = computed(() => {
    const doc = this.store.doc.value, r = this.record.value;
    return this.on && doc && r && Object.keys(r).length ? { r, items: doc.items, key: this.offered.value?.key } : null;
  });
  /** Kept for a project the person is not in. While editing they all show, marked with the project's name, so none can be lost. */
  readonly elsewhere = computed<ReadonlySet<string>>(() => {
    const n = this.now.value;
    return n && (!this.store.editing.value || this.hushed.value) ? elsewhereOf(n.r, n.items, n.key) : NONE;
  });
  /** This project's own on screen, which come first. None while editing, where the layout is as it is saved. */
  readonly own = computed<ReadonlySet<string>>(() => {
    const n = this.now.value;
    if (!n?.key || this.store.editing.value) return NONE;
    const own = ownOf(n.r, n.items, n.key), waits = this.store.dayParts.aside.value;
    return waits.size ? new Set([...own].filter((id) => !waits.has(id))) : own;
  });
  /** The tiles that "Only these" would set aside. */
  readonly general = computed<ReadonlySet<string>>(() => { const n = this.now.value; return n && this.own.value.size ? generalOf(n.r, n.items) : NONE; });
  readonly only = computed(() => { const n = this.now.value; return !!n?.key && this.own.value.size > 0 && onlyIn(n.r, n.key); });
  /** The tiles this sets aside now. */
  readonly aside = computed<ReadonlySet<string>>(() => {
    const away = this.elsewhere.value, rest = this.only.value ? this.general.value : NONE;
    return away.size && rest.size ? new Set([...away, ...rest]) : away.size ? away : rest;
  });

  /** The shell's word. On the way out, a notice that names the project goes with it. */
  enter(p: ProjectHere | null): void {
    const was = this.here.peek(), next = p?.key ? { key: p.key, name: p.name, color: p.color } : null;
    batch(() => {
      this.here.value = next;
      if (was && was.key !== next?.key) this.store.unsay(was.name);
      this.arrived();
    });
    this.tidy();
  }
  /** The project's name is kept as it is now. */
  protected override arrived(): void {
    const h = this.here.peek(), r = this.record.peek();
    if (h && r && Object.values(r).some((k) => k.key === h.key && k.name !== h.name)) this.record.value = renamed(r, h.key, h.name);
  }

  keptOf(inst: Pick<Instance, "id" | "ref">): Kept | null { return this.on && !this.hushed.value ? keptOf(this.record.value ?? {}, inst) : null; }

  /** Keep a tile for a project, or null to show it everywhere. */
  keep(id: string, here: Pick<Kept, "key" | "name"> | null): Promise<void> {
    return this.change((r) => withPart(r, id, here ? { key: here.key, name: here.name, ...(onlyIn(r, here.key) ? { only: true as const } : {}) } : null));
  }
  /** "Only these" and "Show the rest", remembered for each project. */
  setOnly(on: boolean): void { const h = this.here.peek(); if (h) void this.change((r) => withOnly(r, h.key, on)); }
}
