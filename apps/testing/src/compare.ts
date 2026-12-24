// The part of the model behind "Compare two servers" (Labs, `labsCompare`). What came is compared in memory and never stored; only
// what a person says to ignore is kept, with the request it is about.
import { type Compared, compareRun, sayKey, whyNotCompare } from "./core/compare";
import type { ValueSet } from "./core/types";
import type { Tests } from "./model";

/** The comparison on screen. `a` and `b` are ids of sets of values. */
export interface Comparison { set: string; a: string; b: string; live?: { done: number; total: number }; at: number; rows?: Compared[]; stopped?: boolean }

export class Compare {
  private turn = 0;
  constructor(private m: Tests) {}

  /** Shows the view for a collection, with the set in use first. Nothing is sent. */
  show(set: string): void {
    const { m } = this, { values, compare } = m.state, a = m.activeSet()?.id ?? "", b = values.sets.find((s) => s.id !== a)?.id ?? "";
    m.put({ set, view: "compare", compare: compare?.set === set ? compare : { set, a, b, at: 0 } });
    if (compare && compare.set !== set) this.turn++;
  }
  sets(): { a?: ValueSet; b?: ValueSet } { const { values, compare } = this.m.state, of = (id?: string) => values.sets.find((s) => s.id === id); return { a: of(compare?.a), b: of(compare?.b) }; }
  choose(side: "a" | "b", id: string): void {
    const { compare: c } = this.m.state;
    if (!c || c.live) return;
    const other = side === "a" ? "b" : "a";
    // The one that was on the other side changes places with it.
    this.m.put({ compare: { set: c.set, at: 0, a: c.a, b: c.b, [side]: id, ...(c[other] === id ? { [other]: c[side] } : {}) } });
  }
  why(): string | null { const { compare } = this.m.state, c = compare && this.m.setOf(compare.set), { a, b } = this.sets(); return c ? whyNotCompare(c, a, b) : null; }

  async run(changes: boolean): Promise<void> {
    const { m } = this, now = m.state.compare, c = now && m.setOf(now.set), { a, b } = this.sets();
    if (!now || !c || !a || !b || m.busy() || this.why()) return;
    const turn = ++this.turn, base = { set: now.set, a: now.a, b: now.b, at: Date.now() };
    m.put({ compare: { ...base, live: { done: 0, total: 0 } } });
    const rows = await compareRun(c, a, b, m.deps, { changes }, { stopped: () => turn !== this.turn, step: (done, total) => { if (turn === this.turn) m.put({ compare: { ...base, live: { done, total } } }); } });
    if (turn === this.turn && rows) m.put({ compare: { ...base, rows } });
  }
  stop(): void { const { compare: c } = this.m.state; if (!c?.live) return; this.turn++; this.m.put({ compare: { set: c.set, a: c.a, b: c.b, at: c.at, stopped: true } }); }

  ignore(request: string, key: string): void {
    const { m } = this;
    m.change(request, (r) => ({ ...r, ignore: [...new Set([...(r.ignore ?? []), key])] }));
    m.say(`From now on ${sayKey(key)} is not compared`, () => this.unignore(request, key));
  }
  unignore(request: string, key: string): void {
    this.m.change(request, (r) => { const rest = (r.ignore ?? []).filter((k) => k !== key), { ignore: _old, ...others } = r; return rest.length ? { ...r, ignore: rest } : others; });
  }
}
