// The state of one open outline (no view): what is open, which rows that makes, the row the person is on, and the texts
// shown whole. It is changed in place and drawn again by the view, because `open` has one entry for every value in the file.
import { carryOpen, findPath, firstOpen, holds, type JsonTree, openAll, openLevel, parsePath, rowOf, rowsOf, samePlace } from "./jsonTree";
import { NO_TALL, type TallRows } from "./rowWindow";

export class Outline {
  open: Uint8Array;
  sel: number;
  /** Long texts shown whole. */
  readonly whole = new Set<number>();
  /** How tall those rows were measured to be. */
  readonly heights = new Map<number, number>();
  /** The list shown as a table, or -1. */
  table = -1;
  private kept: Int32Array | null = null;

  constructor(public t: JsonTree, levels?: number | "all") { this.open = firstOpen(t, levels); this.sel = t.root; }

  get rows(): Int32Array { this.kept ??= rowsOf(this.t, this.open); return this.kept; }
  private changed(): void { this.kept = null; }

  /** The text changed: what was open, where the person was and the table stay, wherever they still are. */
  adopt(t: JsonTree): void {
    const old = this.t;
    this.open = carryOpen(old, this.open, t);
    if (!this.open[t.root] && !this.open[old.root]) this.open = firstOpen(t);
    const sel = samePlace(old, t, this.sel), table = samePlace(old, t, this.table), whole = [...this.whole].map((n) => samePlace(old, t, n));
    this.t = t;
    this.whole.clear(); this.heights.clear();
    for (const n of whole) if (n >= 0 && !holds(t, n)) this.whole.add(n);
    this.table = table;
    this.changed();
    this.sel = sel >= 0 ? sel : t.root;
    if (rowOf(this.rows, this.sel) < 0) this.sel = t.root;
  }

  toggle(node: number, to = !this.open[node]): void {
    if (!holds(this.t, node) || !this.t.count[node]) return;
    this.open[node] = to ? 1 : 0;
    this.changed();
    // The person's row must not end up inside what they closed.
    if (!to && this.sel > node && this.sel < this.t.after[node]) this.sel = node;
  }
  /** Opens whatever is folded around `node`, so it can be seen. */
  show(node: number): void { for (let p = this.t.parent[node]; p >= this.t.root; p = this.t.parent[p]) if (!this.open[p]) { this.open[p] = 1; this.changed(); } }
  start(node: number): void { this.table = -1; this.show(node); this.sel = node; }
  /** Opens the list `node` is in: it and all beside it. */
  openBeside(): void {
    const up = this.t.parent[this.sel];
    if (this.sel === this.t.root) { this.toggle(this.sel, true); return; }
    for (let c = up + 1; c < this.t.after[up]; c = this.t.after[c]) if (holds(this.t, c) && this.t.count[c]) this.open[c] = 1;
    this.changed();
  }
  more(node = this.t.root): boolean { const ok = openLevel(this.t, this.open, node); this.changed(); return ok; }
  all(node: number): boolean { const ok = openAll(this.t, this.open, node); this.changed(); return ok; }
  closeAll(node = this.t.root): void {
    this.open.fill(0, node, this.t.after[node]);
    // The top stays open: closed, there would be one row left to read.
    if (node === this.t.root && holds(this.t, node)) { this.open[node] = 1; this.whole.clear(); }
    this.changed();
    for (let p = this.sel; p >= this.t.root; p = this.t.parent[p]) if (rowOf(this.rows, p) >= 0) { this.sel = p; break; }
  }

  tall(rowH: number): TallRows {
    if (!this.heights.size) return NO_TALL;
    const at: number[] = [], sum: number[] = [];
    let all = 0;
    for (const node of [...this.heights.keys()].sort((a, b) => a - b)) {
      const row = rowOf(this.rows, node), extra = (this.heights.get(node) ?? 0) - rowH;
      if (row < 0 || extra <= 0) continue;
      all += extra; at.push(row); sum.push(all);
    }
    return { at, sum };
  }
}

/** The host's marks by node, and how many "bad" ones each folded row has inside. */
export function placeMarks<M extends { tone: "ok" | "bad" }>(t: JsonTree, marks: Readonly<Record<string, M>> | undefined): { on: Map<number, M>; bad: Map<number, number> } {
  const on = new Map<number, M>(), bad = new Map<number, number>();
  for (const [path, mark] of Object.entries(marks ?? {})) {
    const parts = parsePath(path), node = parts ? findPath(t, parts) : -1;
    if (node < 0) continue;
    on.set(node, mark);
    if (mark.tone === "bad") for (let p = t.parent[node]; p >= t.root; p = t.parent[p]) bad.set(p, (bad.get(p) ?? 0) + 1);
  }
  return { on, bad };
}
