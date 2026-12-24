// A shared space for several people with time of its own, for the tests of Edit together: every write is exact and has one order, as at
// the portal; what the others hear comes late, in any order, and an answer may be lost on the way.
import { ChangeSet, Text } from "@codemirror/state";
import { type Copy, copyAt, onScreen, typed } from "../src/together/copy";
import { type Clock, Engine, firstRows, type Port, type Row, type Screen, snapshotOf, type Wrote } from "../src/together/engine";

export const random = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

export class Time implements Clock {
  t = 0;
  private jobs: { at: number; n: number; fn: () => void }[] = [];
  private n = 0;
  now(): number { return this.t; }
  after(ms: number, fn: () => void): () => void {
    const job = { at: this.t + ms, n: this.n++, fn };
    this.jobs.push(job);
    return () => { this.jobs = this.jobs.filter((j) => j !== job); };
  }
  sleep(ms: number): Promise<void> { return new Promise((ok) => { this.after(ms, ok); }); }
  /** Let time pass, with everything that falls into it. */
  async pass(ms: number): Promise<void> {
    const end = this.t + ms;
    for (;;) {
      for (let i = 0; i < 12; i++) await Promise.resolve();
      const next = this.jobs.filter((j) => j.at <= end).sort((a, b) => a.at - b.at || a.n - b.n)[0];
      if (!next) break;
      this.jobs = this.jobs.filter((j) => j !== next);
      this.t = next.at;
      next.fn();
    }
    this.t = end;
  }
}

export class Space {
  rows = new Map<string, Row>();
  seq = 0;
  people: Person[] = [];
  writes: string[] = [];
  constructor(readonly time: Time, readonly rnd: () => number = () => 0.5, readonly o: { delay?: number; lost?: number } = {}) {}
  delay(): number { return Math.floor(this.rnd() * (this.o.delay ?? 10)); }
  put(id: string, value: unknown, from: Person | null): Row {
    const row = { value: JSON.parse(JSON.stringify(value)), seq: ++this.seq };
    this.rows.set(id, row);
    this.writes.push(id);
    for (const p of this.people) if (p !== from) p.hear(id, row, this.delay());
    return row;
  }
  empty(): void { for (const id of [...this.rows.keys()]) { this.rows.delete(id); for (const p of this.people) p.known.delete(id); } for (const p of this.people) p.engine.wake(); }
  /** What it holds, as the portal counts. */
  bytes(): number { return [...this.rows.values()].reduce((n, r) => n + new TextEncoder().encode(JSON.stringify(r.value)).length, 0); }
  start(text: string): void { for (const r of firstRows(text) ?? []) this.put(r.id, r.value, null); }
}

export class Person implements Port, Screen {
  known = new Map<string, Row>();
  line = true;
  may = true;
  composing = false;
  state: Copy;
  engine: Engine;
  doc: Text;
  constructor(readonly space: Space, readonly name: string) {
    for (const [id, r] of space.rows) this.known.set(id, r);
    space.people.push(this);
    const found = snapshotOf(this);
    if (!found) throw new Error("no text to join");
    this.state = copyAt(found.base, found.head.v);
    this.doc = found.base;
    this.engine = new Engine(this, this, space.time, name.padEnd(8, "0"), found.head.seen);
    this.engine.wake();
  }
  get text(): string { return this.doc.toString(); }
  // The space, as this person knows it.
  get(id: string): Row | null { return this.known.get(id) ?? null; }
  online(): boolean { return this.line; }
  writable(): boolean { return this.may; }
  hear(id: string, row: Row, ms: number): void {
    this.space.time.after(ms, () => { if (this.line) this.learn(id, row); });
  }
  private learn(id: string, row: Row): void { if ((this.known.get(id)?.seq ?? 0) < row.seq) { this.known.set(id, row); this.engine.wake(); } }
  async write(id: string, value: unknown, seq: number): Promise<Wrote> {
    const { space } = this;
    await space.time.sleep(space.delay());
    if (!this.line) return "later";
    const there = space.rows.get(id);
    if (!there || there.seq !== seq) { await space.time.sleep(space.delay()); if (!this.line) return "later"; if (there) this.learn(id, there); return "taken"; }
    const row = space.put(id, value, this);
    const lost = space.rnd() < (space.o.lost ?? 0);
    await space.time.sleep(space.delay());
    if (lost || !this.line) return "later";
    this.learn(id, row);
    return "ok";
  }
  async make(rows: { id: string; value: unknown }[]): Promise<Wrote> {
    await this.space.time.sleep(this.space.delay());
    if (!this.line) return "later";
    let all = true;
    for (const r of rows) { const there = this.space.rows.get(r.id); if (there) { all = false; this.learn(r.id, there); } else this.learn(r.id, this.space.put(r.id, r.value, this)); }
    return all ? "ok" : "taken";
  }
  drop(): void { this.line = false; }
  back(): void { this.line = true; this.known = new Map(this.space.rows); this.engine.hurry(); }
  leave(): void { this.engine.stop(); this.line = false; this.space.people = this.space.people.filter((p) => p !== this); }
  // The text on screen.
  copy(): Copy { return this.state; }
  put(copy: Copy, changes: ChangeSet | null): void {
    this.state = copy;
    if (changes) this.doc = changes.apply(this.doc);
    if (!onScreen(copy).eq(this.doc)) throw new Error(`${this.name}: the text on screen is not what the copy says`);
  }
  holding(): boolean { return this.composing; }
  type(from: number, to: number, insert: string): void {
    const set = ChangeSet.of({ from, to, insert: Text.of(insert.split("\n")) }, this.doc.length);
    this.doc = set.apply(this.doc);
    this.state = typed(this.state, set);
    this.engine.wake();
  }
}
