// One shared set of comments with several people in it, for tests: what one writes, the others get at once. The parts of
// `mini.collab` that Comments on a line uses, with the portal's part (who wrote an entry, and when) played by `Shared`.
type Fn = (e: unknown) => void;
export interface Who { id: string; name: string }
export interface FakeEntry { id: string; value: unknown; seq: number; by: string; at: number; pending?: true }

export class Shared {
  entries = new Map<string, FakeEntry>();
  rooms = new Set<FakeRoom>();
  seq = 0;
  clock = Date.now();
  set(id: string, value: unknown, by: string, at = this.clock): FakeEntry {
    const e = { id, value: JSON.parse(JSON.stringify(value)), seq: ++this.seq, by, at };
    this.entries.set(id, e);
    return e;
  }
  tell(kind: string): void { for (const r of [...this.rooms]) r.emit(kind); }
}

export class FakeRoom {
  subs = new Map<string, Set<Fn>>();
  status = "live";
  readOnly = false;
  live: Record<string, unknown> | null = null;
  /** Everything this person ever sent, presence too. */
  sent: { op: string; id?: string; value?: unknown }[] = [];
  queue: { id: string; value: unknown }[] = [];
  kept: { id: string; op: "set" | "del"; value?: unknown; code: string; at: number }[] = [];
  fail: unknown = null;
  scope: { kind: string; key: string; workspaceId: string; self: Who };
  constructor(readonly shared: Shared, scope: { kind: string; key: string; workspaceId: string; self: Who }, readonly validate: (id: string, value: unknown) => string | null = () => null) { this.scope = scope; shared.rooms.add(this); }
  get me(): Who { return this.scope.self; }
  entries(): FakeEntry[] {
    const all = new Map([...this.shared.entries].filter(([id, e]) => this.validate(id, e.value) === null));
    for (const q of this.queue) all.set(q.id, { id: q.id, value: q.value, seq: 0, by: this.me.id, at: 0, pending: true });
    return [...all.values()];
  }
  get(id: string): FakeEntry | undefined { return this.entries().find((e) => e.id === id); }
  private guard(): void {
    if (this.status === "closed") throw Object.assign(new Error("closed"), { collabCode: "collab_closed" });
    if (this.readOnly) throw Object.assign(new Error("read only"), { collabCode: "collab_forbidden" });
    if (this.fail) throw this.fail;
  }
  /** As the portal does: a write that names the version it is for is refused when there is another. */
  private at(id: string, ifSeq: number | undefined): void {
    if (ifSeq !== undefined && (this.shared.entries.get(id)?.seq ?? 0) !== ifSeq) throw Object.assign(new Error("changed since"), { collabCode: "collab_conflict" });
  }
  async update(id: string, value: unknown, o: { ifSeq?: number } = {}): Promise<unknown> {
    this.guard();
    this.at(id, o.ifSeq);
    const why = this.validate(id, value);
    if (why) throw new Error(why);
    this.sent.push({ op: "set", id, value });
    if (this.status === "offline") { this.queue.push({ id, value }); this.emit("change"); return this.get(id); }
    const e = this.shared.set(id, value, this.me.id);
    this.shared.tell("change");
    return e;
  }
  async remove(id: string, o: { ifSeq?: number } = {}): Promise<void> { this.at(id, o.ifSeq); await this.batch([{ op: "del", id }]); }
  async batch(ops: { op: string; id: string }[]): Promise<void> {
    this.guard();
    for (const o of ops) { this.sent.push(o); this.shared.entries.delete(o.id); }
    this.shared.tell("change");
  }
  presence(): unknown[] {
    return [...this.shared.rooms].filter((r) => r !== this && r.status !== "closed").map((r, i) => ({ ...r.me, role: "member", session: `s${i}`, hue: i, at: this.shared.clock, ...(r.live ? { live: r.live } : {}) }));
  }
  setPresence(p: { live?: Record<string, unknown> | null }): void { this.live = p.live ?? null; this.sent.push({ op: "presence", value: p.live }); this.shared.tell("presence"); }
  unsent(): unknown[] { return this.kept; }
  async discardUnsent(w: { id: string }[]): Promise<void> { this.kept = this.kept.filter((k) => !w.some((x) => x.id === k.id)); }
  subscribe(kind: string, fn: Fn): () => void { const s = this.subs.get(kind) ?? new Set(); this.subs.set(kind, s.add(fn)); return () => { s.delete(fn); }; }
  emit(kind: string): void { for (const fn of [...(this.subs.get(kind) ?? [])]) fn({}); }
  setStatus(status: string): void {
    this.status = status;
    if (status === "live") { for (const q of this.queue.splice(0)) this.shared.set(q.id, q.value, this.me.id); this.shared.tell("change"); }
    this.emit("status");
  }
  close(): void { this.status = "closed"; this.shared.rooms.delete(this); this.shared.tell("presence"); }
}
