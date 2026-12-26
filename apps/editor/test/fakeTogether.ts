// The team's shared spaces with several people in them, for tests of Edit together: rooms by name, exact writes, presence that ends
// with a room, and a line that can be cut. The parts of `mini.collab` the Editor uses, with the portal's part played by `Team`.
type Fn = (e: unknown) => void;
export interface Who { id: string; name: string }
interface Entry { id: string; value: unknown; seq: number; by: string; at: number; pending?: true }
const err = (collabCode: string) => Object.assign(new Error(collabCode), { collabCode });
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

export class Team {
  spaces = new Map<string, Map<string, Entry>>();
  rooms = new Set<TeamRoom>();
  seq = 0;
  /** Every space that was opened, by whom. */
  opened: string[] = [];
  space(key: string): Map<string, Entry> { const s = this.spaces.get(key) ?? new Map<string, Entry>(); this.spaces.set(key, s); return s; }
  tell(kind: string, key?: string): void { for (const r of [...this.rooms]) if (!key || r.key === key) r.emit(kind); }
  names(): string[] { return [...this.spaces].filter(([, s]) => s.size).map(([k]) => k); }
}
export class TeamRoom {
  subs = new Map<string, Set<Fn>>();
  status = "live";
  readOnly = false;
  mine: { cursor?: unknown; live?: Record<string, unknown> | null } = {};
  /** What this person last heard while the line is cut. */
  private cut: Map<string, Entry> | null = null;
  readonly key: string;
  readonly session = `s${Math.random()}`;
  constructor(readonly team: Team, readonly scope: { key: string; self: Who }, readonly name: string) { this.key = `${scope.key}|${name}`; team.rooms.add(this); team.opened.push(`${scope.self.name}:${name}`); setTimeout(() => team.tell("presence", this.key), 0); }
  private get all(): Map<string, Entry> { return this.cut ?? this.team.space(this.key); }
  entries(): Entry[] { return [...this.all.values()]; }
  get(id: string): Entry | undefined { return this.all.get(id); }
  private guard(): void { if (this.status === "closed") throw err("collab_closed"); if (this.readOnly) throw err("collab_forbidden"); if (this.status !== "live") throw err("collab_offline"); }
  private set(id: string, value: unknown): void { const old = this.all.get(id); if (JSON.stringify(value).length > 32_768) throw err("collab_too_large"); this.all.set(id, { id, value: copy(value), seq: ++this.team.seq, by: this.scope.self.id, at: old?.at ?? Date.now() }); }
  async writeNow(op: { id: string; value: unknown; ifSeq: number }): Promise<number> {
    this.guard();
    await Promise.resolve();
    if (this.all.get(op.id)?.seq !== op.ifSeq) throw err("collab_conflict");
    this.set(op.id, op.value);
    for (const r of [...this.team.rooms]) if (r !== this && r.key === this.key) r.emit("change");
    return this.team.seq;
  }
  async update(id: string, value: unknown): Promise<void> { this.guard(); this.set(id, value); this.team.tell("change", this.key); }
  async remove(id: string): Promise<void> { await this.batch([{ op: "del", id }]); }
  async batch(ops: { op: string; id: string; value?: unknown; ifSeq?: number }[]): Promise<void> {
    this.guard();
    let refused = false;
    for (const o of ops) { if (o.op === "del") this.all.delete(o.id); else if (o.ifSeq === 0 && this.all.has(o.id)) refused = true; else this.set(o.id, o.value); }
    this.team.tell("change", this.key);
    if (refused) throw err("collab_conflict");
  }
  presence(): unknown[] {
    if (this.status !== "live") return [];
    return [...this.team.rooms].filter((r) => r !== this && r.key === this.key && r.status === "live").map((r, i) => ({ ...r.scope.self, role: "member", session: r.session, hue: i + 1, at: Date.now(), ...copy(r.mine) }));
  }
  setPresence(p: { cursor?: unknown; live?: Record<string, unknown> | null }): void { this.mine = { ...this.mine, ...p }; this.team.tell("presence", this.key); }
  unsent(): unknown[] { return []; }
  async discardUnsent(): Promise<void> {}
  subscribe(kind: string, fn: Fn): () => void { const s = this.subs.get(kind) ?? new Set(); this.subs.set(kind, s.add(fn)); return () => { s.delete(fn); }; }
  emit(kind: string): void { if (this.status === "offline" && kind !== "status") return; for (const fn of [...(this.subs.get(kind) ?? [])]) fn({}); }
  line(on: boolean): void { this.cut = on ? null : new Map(this.team.space(this.key)); this.status = on ? "live" : "offline"; this.emit("status"); this.team.tell("presence", this.key); }
  close(): void { this.status = "closed"; this.team.rooms.delete(this); this.team.tell("presence", this.key); }
}
