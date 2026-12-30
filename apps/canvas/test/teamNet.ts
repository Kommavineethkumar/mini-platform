// Two people on one team board, for tests: a stand-in for the portal that every device's `mini.collab` goes through.
// It is the relay collab.ui.test.tsx was written with, shared so tests of other features can open a second person's
// rooms beside the app's. The rooms themselves are the SDK's real ones; only the transport is played here.
import { vi } from "vitest";
import { capabilitiesFor, collabScopeKey, type CollabDocArrangement, type CollabDocEntry, type CollabRole, type CollabScope, type WireOp, type WirePresence } from "@mini/types";
import { MiniApiError, createCollabRoom, type CollabDriver, type CollabDriverContext, type CollabDriverEvent, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function teamScope(role: CollabRole, self = { id: "usr_me", name: "Me" }): CollabScope {
  const ids = { account: "acc_1", orgId: "org_1", workspaceId: "ws_1" };
  return { kind: "workspace", key: collabScopeKey("workspace", ids), ...ids, label: { workspace: "Design", org: "Acme" }, role, capabilities: capabilitiesFor(role, "workspace"), self };
}

/** Field by field, and inside a field that is an object too, as the portal merges (collab_merge.rs): each side's change kept, the same one changed twice is a conflict. */
export function merge(b: unknown, m: unknown, t: unknown): unknown | null {
  const [base, mine, theirs] = [b, m, t] as Record<string, unknown>[];
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    if (same(mine[k], theirs[k]) || same(base[k], theirs[k])) out[k] = mine[k];
    else if (same(base[k], mine[k])) out[k] = theirs[k];
    else {
      const plain = [base[k], mine[k], theirs[k]].every((v) => !!v && typeof v === "object" && !Array.isArray(v)), inside = plain ? merge(base[k], mine[k], theirs[k]) : null;
      if (!inside) return null;
      out[k] = inside;
    }
    // One that a side took out is gone, not there as nothing.
    if (out[k] === undefined) delete out[k];
  }
  return out;
}

/** One portal for every team room: numbers ops with its ifSeq and merge rules, and passes ops and presence on. */
type Stored = { value?: unknown; seq: number; by: string; tomb?: true };
/** Another room in the same workspace (the canvas's comments): its own entries, log and seq. */
export interface OtherRoom { replace(): void; log: WireOp[]; entries: Map<string, Stored>; driver: (ctx: CollabDriverContext) => CollabDriver; pause(): void; resume(): void; refuseAfter(n: number): void; hold(user: string): void; release(user: string): void; status(status: "live" | "offline" | "access-removed"): void; readonly waiting: number }
export function relay(name = "canvas") {
  let generation = 0, head = 0, paused = false, allowed = Infinity;
  const rooms = new Map<string, OtherRoom>();
  const other = (room: string): OtherRoom => { let r = rooms.get(room); if (!r) { r = relay(room); rooms.set(room, r); } return r; };
  const entries = new Map<string, Stored>();
  const arrangement = new Map<string, Stored>();
  const members = new Set<{ user: string; session?: string; deliver: (m: CollabDriverEvent) => void; held: CollabDriverEvent[] | null }>();
  const log: WireOp[] = [];
  const waiting: (() => void)[] = [];
  const net = {
    log, entries, arrangement,
    /** The relay for another room by name; this one serves only `name`. */
    room: other,
    replace() { generation++; for (const m of members) m.deliver({ k: "resync" }); },
    /** Hold back what reaches `user` (a slow connection) until `release`. */
    hold(user: string) { for (const m of members) if (m.user === user) m.held = []; },
    release(user: string) { for (const m of members) if (m.user === user && m.held) { const q = m.held; m.held = null; q.forEach(m.deliver); } },
    status(status: "live" | "offline" | "access-removed") { for (const m of members) m.deliver({ k: "status", status }); },
    /** `user` leaves the room: everyone else hears their goodbye, as the portal sends one. */
    leave(user: string) { for (const m of [...members]) if (m.user === user) { members.delete(m); for (const x of members) x.deliver({ k: "bye", session: m.session } as CollabDriverEvent); } },
    /** Requests wait at the portal's door: `step` lets the oldest one in, `resume` all of them. */
    pause() { paused = true; },
    step() { waiting.shift()?.(); },
    resume() { paused = false; for (const go of waiting.splice(0)) go(); },
    get waiting() { return waiting.length; },
    /** Let `n` more requests in, then refuse every later one whole, as the portal refuses invalid ops. */
    refuseAfter(n: number) { allowed = n; },
    driver: (ctx: CollabDriverContext): CollabDriver => {
      if (ctx.room !== name) return other(ctx.room).driver(ctx);
      let seen = generation;
      const listeners = new Set<(m: CollabDriverEvent) => void>();
      const me = { user: ctx.scope.self?.id ?? "", session: ctx.session, deliver: (m: CollabDriverEvent) => { for (const cb of [...listeners]) cb(copy(m)); }, held: null as CollabDriverEvent[] | null };
      members.add(me);
      const others = (m: CollabDriverEvent) => { for (const x of members) if (x !== me) (x.held ? x.held.push(m) : x.deliver(m)); };
      return {
        async load() {
          const doc = Object.fromEntries([...entries].map(([id, e]): [string, CollabDocEntry<unknown>] => [id, e.tomb ? { tomb: true, seq: e.seq, by: e.by, at: 1 } : { value: copy(e.value), seq: e.seq, by: e.by, at: 1 }]));
          const arr = Object.fromEntries([...arrangement].map(([k, a]): [string, CollabDocArrangement<unknown>] => [k, a.tomb ? { tomb: true, seq: a.seq, by: a.by } : { value: copy(a.value), seq: a.seq, by: a.by }]));
          const replaced = seen !== generation;
          seen = generation;
          return { ...(replaced ? { generationChanged: true as const } : {}), doc: { v: 1, room: ctx.room, head, entries: doc, arrangement: arr }, head };
        },
        async sendNow(op, current) {
          if (!current()) throw new Error("no longer current");
          return this.send([op]);
        },
        async send(ops) {
          if (paused) await new Promise<void>((go) => waiting.push(go));
          if (allowed-- <= 0) throw new MiniApiError("invalid_input", "The portal refused these ops.", 400);
          const applied: { i: number; seq: number; value?: unknown }[] = [], rejected: { i: number; code: string; current?: unknown }[] = [], numbered: WireOp[] = [];
          ops.forEach((op, i) => {
            if (op.op === "arr") {
              const seq = ++head, by = me.user;
              arrangement.set(op.key, op.value === null ? { tomb: true, seq, by } : { value: copy(op.value), seq, by });
              applied.push({ i, seq });
              numbered.push({ op: "arr", key: op.key, value: copy(op.value), seq, by });
              return;
            }
            const cur = entries.get(op.id), live = cur && !cur.tomb ? cur.seq : 0;
            let value = op.op === "set" ? op.value : undefined;
            if (op.ifSeq !== undefined && op.ifSeq !== live) {
              const merged = op.op === "set" && op.base !== undefined && cur && !cur.tomb ? merge(op.base, op.value, cur.value) : null;
              if (!merged) { rejected.push({ i, code: "conflict", ...(cur ? { current: { ...copy(cur), at: 1 } } : {}) }); return; }
              value = merged;
            }
            const seq = ++head, by = me.user;
            entries.set(op.id, op.op === "del" ? { tomb: true, seq, by } : { value: copy(value), seq, by });
            applied.push({ i, seq, ...(op.op === "set" && !same(value, op.value) ? { value: copy(value) } : {}) });
            numbered.push(op.op === "del" ? { op: "del", id: op.id, seq, by, at: 1 } : { op: "set", id: op.id, value: copy(value), seq, by, at: 1 });
          });
          log.push(...numbered);
          if (numbered.length) others({ k: "ops", head, session: ctx.session, ops: numbered, origin: "remote" });
          return { head, applied, rejected };
        },
        presence(p: WirePresence) { others({ k: "presence", peer: copy(p) }); },
        listen(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
        close() { members.delete(me); },
      };
    },
  };
  return net;
}

export function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async compareExchange(key: string, expected: unknown, replacement: unknown, workspace?: string) {
      if ((workspace !== undefined && workspace !== "ws_1") || !same(store.get(key), expected)) return false;
      if (replacement === undefined) store.delete(key); else store.set(key, copy(replacement));
      return true;
    },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}

/** A `mini.collab` for one device: team rooms go through `net`, personal ones (and rooms forced personal) live in its own `mini.kv`. */
export function fakeCollab(scope: CollabScope, net: ReturnType<typeof relay>) {
  let cur = scope;
  const subs = new Set<(s: CollabScope) => void>();
  const kv = fakeKv();
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => cur, onScope(cb) { subs.add(cb); return () => { subs.delete(cb); }; }, workspace: () => cur.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = {
    scope: () => cur, teamScope: () => cur, onScope: host.onScope,
    room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, cur.kind === "personal" || opts.scope === "personal" ? opts : { ...opts, driver: net.driver })) as MiniCollab["room"],
    setMode: vi.fn(),
  };
  return { collab, kv, setScope(s: CollabScope) { cur = s; for (const cb of [...subs]) cb(s); } };
}
