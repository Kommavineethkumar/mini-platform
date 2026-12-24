// One team's comments on its notes' text with several people in it, for tests: what one writes the others get at once. The
// parts of a room that "Comments on the text" uses, with the portal's part (who wrote an entry, and when) played by `Shared`.
type Fn = (e: unknown) => void;
export interface Who { id: string; name: string }
export interface FakeEntry { id: string; value: unknown; seq: number; by: string; at: number; pending?: true }
interface Scope { kind: string; key: string; self?: Who | undefined }

export class Shared {
  entries = new Map<string, FakeEntry>();
  rooms = new Set<FakeRoom>();
  seq = 0;
  clock = Date.now() - 60_000;
  set(id: string, value: unknown, by: string, at = ++this.clock): FakeEntry {
    const e = { id, value: JSON.parse(JSON.stringify(value)), seq: ++this.seq, by, at };
    this.entries.set(id, e);
    return e;
  }
  tell(entries: FakeEntry[], removed: string[] = []): void { for (const r of [...this.rooms]) r.emit("change", { entries, removed }); }
}

export class FakeRoom {
  subs = new Map<string, Set<Fn>>();
  status = "live";
  readOnly = false;
  queue: { id: string; value: unknown }[] = [];
  kept: { id: string; op: "set" | "del"; value?: unknown; code: string; at: number }[] = [];
  /** Thrown by the next writes, as a refusal is. */
  fail: unknown = null;
  /** Thrown once the write has shown here as pending: the portal said no to it. */
  refuse: unknown = null;
  constructor(readonly shared: Shared, readonly scope: Scope, readonly validate: (id: string, value: unknown) => string | null = () => null) { shared.rooms.add(this); }
  private get me(): string { return this.scope.self?.id ?? ""; }
  entries(): FakeEntry[] {
    const all = new Map([...this.shared.entries].filter(([id, e]) => this.validate(id, e.value) === null));
    for (const q of this.queue) all.set(q.id, { id: q.id, value: q.value, seq: 0, by: this.me, at: 0, pending: true });
    return [...all.values()];
  }
  get(id: string): FakeEntry | undefined { return this.entries().find((e) => e.id === id); }
  private guard(): void {
    if (this.status === "closed") throw Object.assign(new Error("closed"), { collabCode: "collab_closed" });
    if (this.readOnly) throw Object.assign(new Error("read only"), { collabCode: "collab_forbidden" });
    if (this.fail) throw this.fail;
  }
  async update(id: string, value: unknown, o: { ifSeq?: number } = {}): Promise<unknown> {
    this.guard();
    if (o.ifSeq === 0 && this.shared.entries.has(id)) throw Object.assign(new Error("there already"), { collabCode: "collab_conflict" });
    const why = this.validate(id, value), seen = this.shared.entries.get(id)?.seq ?? 0;
    if (why) throw new Error(why);
    // As the SDK's room does: the entry shows at once as pending, and again when the portal has it.
    this.queue = [...this.queue.filter((q) => q.id !== id), { id, value }];
    this.emit("change", { entries: [this.get(id) as FakeEntry], removed: [] });
    if (this.status === "offline") return this.get(id);
    await Promise.resolve();
    this.queue = this.queue.filter((q) => q.id !== id);
    // Somebody else's write of the same entry was there first.
    if ((this.shared.entries.get(id)?.seq ?? 0) !== seen) {
      this.emit("change", { entries: [this.get(id) as FakeEntry], removed: [] });
      throw Object.assign(new Error("changed by someone else"), { collabCode: "collab_conflict" });
    }
    // Refused by the portal after it showed here.
    if (this.refuse) {
      const e = this.get(id), refusal = this.refuse;
      this.kept.push({ id, op: "set", value, code: "collab_forbidden", at: Date.now() });
      this.emit("change", e ? { entries: [e], removed: [] } : { entries: [], removed: [id] }); this.emit("unsent");
      throw refusal;
    }
    const e = this.shared.set(id, value, this.me);
    this.shared.tell([e]);
    return e;
  }
  /** A field that somebody else changed since `base` was read is a conflict; the others go together. */
  async patch(id: string, fields: Record<string, unknown>, base: Record<string, unknown>): Promise<unknown> {
    const now = this.get(id)?.value as Record<string, unknown> | undefined;
    if (!now || Object.keys(fields).some((k) => JSON.stringify(now[k]) !== JSON.stringify(base[k]))) throw Object.assign(new Error("changed by someone else"), { collabCode: "collab_conflict" });
    return this.update(id, { ...now, ...fields });
  }
  async remove(id: string): Promise<void> { await this.batch([{ op: "del", id }]); }
  async batch(ops: { op: string; id: string }[]): Promise<void> {
    this.guard();
    for (const o of ops) this.shared.entries.delete(o.id);
    this.shared.tell([], ops.map((o) => o.id));
  }
  presence(): unknown[] { return []; }
  unsent(): unknown[] { return this.kept; }
  async discardUnsent(w: (string | { id: string })[]): Promise<void> { this.kept = this.kept.filter((k) => !w.some((x) => (typeof x === "string" ? x : x.id) === k.id)); }
  subscribe(kind: string, fn: Fn): () => void { const s = this.subs.get(kind) ?? new Set(); this.subs.set(kind, s.add(fn)); return () => { s.delete(fn); }; }
  emit(kind: string, payload: unknown = {}): void { for (const fn of [...(this.subs.get(kind) ?? [])]) fn(payload); }
  setStatus(status: string): void {
    this.status = status;
    if (status === "live") { for (const q of this.queue.splice(0)) this.shared.tell([this.shared.set(q.id, q.value, this.me)]); }
    this.emit("status");
  }
  close(): void { this.status = "closed"; this.shared.rooms.delete(this); }
}
