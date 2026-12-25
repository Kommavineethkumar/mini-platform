// Two people in one team workspace, for tests: a stand-in for the portal that every device's `mini.collab` goes through. The
// rooms are the SDK's real ones; only the transport is played here (as in apps/canvas/test/teamNet.ts, with only what these need).
import { type CollabDocEntry, type CollabRole, type CollabScope, type WireOp, capabilitiesFor, collabScopeKey } from "@mini/types";
import { type CollabDriver, type CollabDriverContext, type CollabDriverEvent, type CollabHost, type CollabRoomOptions, type MiniCollab, MiniApiError, createCollabRoom, personalCollabScope } from "@mini/sdk";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));

export function teamScope(id: string, name: string, role: CollabRole = "member"): CollabScope {
  const ids = { account: "acc_1", orgId: "org_1", workspaceId: "ws_1" };
  return { kind: "workspace", key: collabScopeKey("workspace", ids), ...ids, label: { workspace: "Garden", org: "Acme" }, role, capabilities: capabilitiesFor(role, "workspace"), self: { id, name } };
}
export const ownScope = (): CollabScope => personalCollabScope("ws_1");

type Stored = { value?: unknown; seq: number; by: string; at: number; tomb?: true };
/** The portal: numbers what is written, holds a write to its `ifSeq`, and passes it on. */
export function relay() {
  let head = 0;
  const entries = new Map<string, Stored>();
  const members = new Set<{ user: string; deliver: (m: CollabDriverEvent) => void }>();
  const log: WireOp[] = [];
  /** People whose connection is gone. */
  const away = new Set<string>();
  /** What they wrote meanwhile, as the SDK keeps it, sent once they are back. */
  const kept: { user: string; send: () => void }[] = [];
  const net = {
    entries, log, members, away,
    /** Says no to every write; 413: the room is full. */
    refuse: false as boolean | 413,
    offline(user: string, on: boolean) { if (on) away.add(user); else away.delete(user);
      for (const m of members) if (m.user === user) m.deliver({ k: "status", status: on ? "offline" : "live" });
      if (!on) for (const k of kept.splice(0).filter((x) => x.user === user)) k.send();
    },
    /** Someone writes straight to the portal, past the app. */
    put(user: string, id: string, value: unknown) {
      const seq = ++head, op = { op: "set" as const, id, value: copy(value), seq, by: user, at: Date.now() };
      entries.set(id, { value: copy(value), seq, by: user, at: op.at });
      for (const m of members) m.deliver({ k: "ops", head, session: "other", ops: [op], origin: "remote" } as CollabDriverEvent);
    },
    driver(ctx: CollabDriverContext): CollabDriver {
      const listeners = new Set<(m: CollabDriverEvent) => void>();
      const me = { user: ctx.scope.self?.id ?? "", deliver: (m: CollabDriverEvent) => { for (const cb of [...listeners]) cb(m.k === "flushed" ? m : copy(m)); } };
      members.add(me);
      return {
        async load() {
          const doc = Object.fromEntries([...entries].map(([id, e]): [string, CollabDocEntry<unknown>] => [id, copy(e) as CollabDocEntry<unknown>]));
          return { doc: { v: 1, room: ctx.room, head, entries: doc, arrangement: {} }, head };
        },
        async sendNow(op) { return this.send([op]); },
        async send(ops) {
          if (away.has(me.user)) {
            kept.push({ user: me.user, send: () => { void this.send(ops).then((result) => me.deliver({ k: "flushed", ops, result })); } });
            return { head, applied: [], rejected: [], queued: true };
          }
          if (net.refuse) throw new MiniApiError("invalid_input", "The portal refused these ops.", net.refuse === 413 ? 413 : 400);
          const applied: { i: number; seq: number }[] = [], rejected: { i: number; code: string; current?: unknown }[] = [], numbered: WireOp[] = [];
          ops.forEach((op, i) => {
            if (op.op === "arr") return;
            const cur = entries.get(op.id), live = cur && !cur.tomb ? cur.seq : 0;
            if (op.ifSeq !== undefined && op.ifSeq !== live) { rejected.push({ i, code: "conflict", ...(cur ? { current: copy(cur) } : {}) }); return; }
            const seq = ++head, by = me.user, at = Date.now();
            entries.set(op.id, op.op === "del" ? { tomb: true, seq, by, at } : { value: copy(op.value), seq, by, at });
            applied.push({ i, seq });
            numbered.push(op.op === "del" ? { op: "del", id: op.id, seq, by, at } : { op: "set", id: op.id, value: copy(op.value), seq, by, at });
          });
          log.push(...numbered);
          for (const m of members) if (m !== me && !away.has(m.user) && numbered.length) m.deliver({ k: "ops", head, session: ctx.session, ops: numbered, origin: "remote" });
          return { head, applied, rejected };
        },
        presence() {},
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
    async compareExchange(key: string, expected: unknown, next: unknown) {
      if (JSON.stringify(store.get(key)) !== JSON.stringify(expected)) return false;
      if (next === undefined) store.delete(key); else store.set(key, copy(next));
      return true;
    },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}

/** `mini.collab` as one person has it. */
export function collabOf(scope: CollabScope, net: ReturnType<typeof relay>) {
  let cur = scope;
  const subs = new Set<(s: CollabScope) => void>();
  const host: CollabHost = { kv: fakeKv() as unknown as CollabHost["kv"], scope: () => cur, onScope(cb) { subs.add(cb); return () => { subs.delete(cb); }; }, workspace: () => cur.workspaceId, appId: () => "dev.mini.recipes" };
  const collab: MiniCollab = {
    scope: () => cur, onScope: host.onScope,
    room: ((name: string, o: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, cur.kind === "personal" ? o : { ...o, driver: net.driver })) as MiniCollab["room"],
    setMode() {},
  };
  return { collab, setScope(s: CollabScope) { cur = s; for (const cb of [...subs]) cb(s); } };
}
