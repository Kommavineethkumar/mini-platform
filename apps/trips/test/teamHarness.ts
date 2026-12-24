// A team as the app sees it: rooms that several people have open at once, each through a `collab` of their own. What the Portal
// does here is kept to what the app relies on: a new entry only where there is none, a deletion only of what was read, a merge
// field by field, and changes that wait while someone has no connection.
import type { MiniCollab } from "@mini/sdk";
import { collabScopeKey } from "@mini/types";

type Value = Record<string, unknown>;
export interface Entry { id: string; value: Value; seq: number; by: string; at: number; pending?: true }
type Op = { op: "set" | "del"; id: string; value?: Value; ifSeq?: number; base?: Value };
interface Room { name: string; who: string; readonly status: string; heard(): void }
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const problem = (collabCode: string): Error => Object.assign(new Error(collabCode), { collabCode });
export const later = (ms = 0): Promise<void> => new Promise((ok) => setTimeout(ok, ms));

export class Team {
  /** What each room holds, for everyone. */
  readonly rooms = new Map<string, Map<string, Entry>>();
  readonly opened: Room[] = [];
  private seq = 0;
  /** Runs before a room takes a batch; it may throw. */
  before: ((room: string, who: string) => void) | null = null;

  constructor(readonly kind: "workspace" | "project" = "workspace") {}
  /** Where a worker is that is asked something in this team. */
  get context() { return { account: "acc", org: "org", workspace: "local:ws_1", ...(this.kind === "project" ? { project: "p1" } : {}) }; }
  get key(): string { return collabScopeKey(this.kind, { account: "acc", orgId: "org", workspaceId: "local:ws_1", projectId: "p1" }); }
  /** What the SDK keeps of a room on someone's device, once they read it. */
  keep(kv: { set(key: string, value: unknown): unknown; delete(key: string): unknown; keys(): Iterable<string> }, name: string): void {
    const at = `collab/v1/t/${this.key}/${name}/`;
    for (const k of [...kv.keys()]) if (k.startsWith(at)) kv.delete(k);
    kv.set(`${at}meta`, { head: this.seq });
    for (const e of this.room(name).values()) kv.set(`${at}e/${e.id}`, copy({ value: e.value, seq: e.seq, by: e.by, at: e.at }));
  }
  room(name: string): Map<string, Entry> { const r = this.rooms.get(name) ?? new Map<string, Entry>(); this.rooms.set(name, r); return r; }
  /** How many rooms someone has open now. */
  openFor(who: string): string[] { return this.opened.filter((r) => r.who === who && r.status !== "closed").map((r) => r.name).sort(); }

  person(id: string, name: string, role = "member"): Person { return new Person(this, id, name, role); }

  open(person: Person, name: string, validate: (id: string, v: unknown) => string | null) {
    const on = new Map<string, Set<(e: unknown) => void>>(), team = this;
    const waiting: Op[] = [];
    const say = (type: string, e: unknown = {}): void => { for (const cb of [...(on.get(type) ?? [])]) cb(e); };
    let unsent: { id: string; op: "set" }[] = [], cache = new Map<string, Entry>(), status = "loading";
    /** A later change of the same entry takes the place of the one that waits, and is still made on what that one was made on. */
    const wait = (op: Op): void => { const i = waiting.findIndex((w) => w.id === op.id), was = waiting[i]; if (!was) { waiting.push(op); return; } waiting.splice(i, 1); waiting.push(op.base && was.base ? { ...op, base: was.base } : op); };
    const read = (): void => { if (person.online) cache = new Map(copy([...team.room(name)])); };
    const seen = (): Entry[] => {
      const all = new Map(cache);
      for (const w of waiting) if (w.op === "del") all.delete(w.id); else all.set(w.id, { id: w.id, value: w.value ?? {}, seq: 0.5, by: person.id, at: Date.now(), pending: true });
      return [...all.values()].filter((e) => validate(e.id, e.value) === null);
    };
    const take = (o: Op): number => {
      const rows = team.room(name), there = rows.get(o.id);
      if (o.ifSeq !== undefined && (there?.seq ?? 0) !== o.ifSeq) throw problem("collab_conflict");
      const seq = ++team.seq;
      if (o.op === "del") { rows.delete(o.id); return seq; }
      const mine = copy(o.value ?? {});
      // Two people's fields go together; a list is one field.
      if (o.base && there) for (const k of new Set([...Object.keys(there.value), ...Object.keys(mine)])) if (JSON.stringify(mine[k]) === JSON.stringify(o.base[k])) mine[k] = there.value[k] ?? null;
      rows.set(o.id, { id: o.id, value: mine, seq, by: person.id, at: Date.now() });
      return seq;
    };
    const room = {
      name, who: person.name, scope: person.scope(),
      get status() { return status; }, get readOnly() { return !person.canWrite; },
      versions: (id: string) => { const e = cache.get(id); return e ? { all: e.seq } : {}; },
      get: (id: string) => seen().find((e) => e.id === id), entries: seen,
      subscribe: (type: string, cb: (e: unknown) => void) => { const all = on.get(type) ?? new Set(); on.set(type, all.add(cb)); return () => { all.delete(cb); }; },
      async batch(ops: Op[], o?: { onApplied?: (i: number, seq: number) => void }) {
        if (status === "closed") throw problem("collab_closed");
        if (!person.canWrite) throw problem("collab_forbidden");
        await later();
        if (!person.online) { for (const op of copy(ops)) wait(op); say("change"); return; }
        try { ops.forEach((op, i) => { team.before?.(name, person.name); const seq = take(op); o?.onApplied?.(i, seq); }); } finally { team.tell(name); }
      },
      update: (id: string, value: Value, o?: { base?: Value }) => room.batch([{ op: "set", id, value, ...o }]),
      remove: (id: string) => room.batch([{ op: "del", id }]),
      unsent: () => unsent, async discardUnsent() { unsent = []; },
      close() { status = "closed"; },
      /** The team's side changed, or the connection did. */
      heard() {
        if (status === "closed") return;
        status = !person.allowed ? "access-removed" : person.online ? "live" : "offline";
        if (!person.allowed) cache = new Map(); else read();
        if (person.online) {
          const out = waiting.splice(0);
          for (const w of out) try { take(w); } catch { unsent.push({ id: w.id, op: "set" }); }
          if (out.length) { read(); team.tell(name, room); }
          if (unsent.length) say("unsent", { writes: unsent });
        }
        say("status");
        say("change");
      },
    };
    this.opened.push(room);
    room.heard();
    return room;
  }
  tell(name: string, not?: Room): void { for (const r of [...this.opened]) if (r.name === name && r !== not) r.heard(); }
}

export class Person {
  online = true;
  allowed = true;
  mode: "team" | "personal" = "team";
  private readonly scopes = new Set<(s: unknown) => void>();
  constructor(private readonly team: Team, readonly id: string, readonly name: string, readonly role: string) {}
  get canWrite(): boolean { return this.role !== "viewer"; }
  scope() {
    if (this.mode === "personal") return { kind: "personal", key: "p:one", workspaceId: "local:ws_1", label: { workspace: "Personal" }, role: "owner", capabilities: { canRead: true, canWrite: true, canArrange: true, isPersonal: true } };
    const project = this.team.kind === "project";
    return { kind: this.team.kind, key: this.team.key, workspaceId: "local:ws_1", ...(project ? { projectId: "p1" } : {}), label: { workspace: "Mini HQ", ...(project ? { project: "Launch" } : {}) }, role: this.role, capabilities: { canRead: true, canWrite: this.canWrite, canArrange: this.canWrite, isPersonal: false }, self: { id: this.id, name: this.name } };
  }
  /** Goes offline, comes back, or loses access: every room this person has open hears of it. */
  now(change: { online?: boolean; allowed?: boolean }): void { Object.assign(this, change); for (const r of [...this.team.opened]) if (r.who === this.name) r.heard(); }
  go(mode: "team" | "personal"): void { this.mode = mode; for (const cb of this.scopes) cb(this.scope()); }
  readonly collab = {
    scope: () => this.scope(), onScope: (cb: (s: unknown) => void) => { this.scopes.add(cb); return () => { this.scopes.delete(cb); }; },
    room: async (name: string, o: { validate: (id: string, v: unknown) => string | null }) => { await later(); return this.team.open(this, name, o.validate); },
  } as unknown as MiniCollab;
}
