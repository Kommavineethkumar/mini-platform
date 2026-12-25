// A small stand-in for a team's room, for page tests (test/two-people.integration.test.tsx runs on a real Portal).
export type Entry = { id: string; value: unknown; seq: number; by: string; at: number; pending?: true };
export const fail = (code: string) => Object.assign(new Error(code), { collabCode: code });
export class FakeRoom {
  rows = new Map<string, Entry>(); readOnly = false; status = "live"; closed = false; seq = 1;
  refuse: string[] = []; writes: { id: string; value: unknown }[] = []; kept: unknown[] = []; dropped = 0;
  /** Removed while offline: the version the Portal still has, which is what a write is compared with. */
  waits = new Map<string, number>();
  private subs = new Map<string, Set<(e: unknown) => void>>();
  constructor(readonly scope: Record<string, unknown>) {}
  entries() { return [...this.rows.values()]; }
  get(id: string) { return this.rows.get(id); }
  presence() { return []; }
  unsent() { return this.kept; }
  async discardUnsent() { this.kept = []; this.dropped++; }
  subscribe(t: string, f: (e: unknown) => void) { const s = this.subs.get(t) ?? new Set(); this.subs.set(t, s); s.add(f); return () => { s.delete(f); }; }
  say(t: string, e: unknown = {}) { for (const f of this.subs.get(t) ?? []) f(e); }
  put(id: string, value: unknown, by = "ben", at = Date.now()) { this.waits.delete(id); this.rows.set(id, { id, value, by, at, seq: ++this.seq }); this.say("change"); }
  drop(id: string) { this.rows.delete(id); this.say("change"); }
  private check(id: string, ifSeq?: number) {
    const no = this.refuse.shift(); if (no) throw fail(no);
    if (ifSeq !== undefined && ifSeq !== (this.rows.get(id)?.seq ?? this.waits.get(id) ?? 0)) { this.say("conflict", { id, theirs: this.rows.get(id) }); throw fail("collab_conflict"); }
  }
  async update(id: string, value: unknown, o?: { ifSeq?: number }) { this.check(id, o?.ifSeq); this.writes.push({ id, value }); this.put(id, structuredClone(value), "me"); const row = this.rows.get(id); if (row && this.status === "offline") row.pending = true; return row; }
  async remove(id: string, o?: { ifSeq?: number }) { this.check(id, o?.ifSeq); const had = this.rows.get(id)?.seq; if (had && this.status === "offline") this.waits.set(id, had); this.drop(id); }
  async batch(ops: { id: string }[]) { for (const o of ops) this.drop(o.id); }
  close() { this.closed = true; this.status = "closed"; }
}
