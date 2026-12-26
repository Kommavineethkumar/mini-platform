// Two or more people on one shared board, for tests: the SDK's real rooms, with a stand-in for the portal that numbers the
// writes and passes writes and presence between devices.
import { capabilitiesFor, collabScopeKey, personalCollabScope, type CollabRole, type CollabScope, type WireOp } from "@mini/types";
import { createCollabRoom, type CollabDriver, type CollabDriverContext, type CollabDriverEvent, type CollabHost, type CollabRoom, type CollabRoomOptions } from "@mini/sdk";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
type Stored = { value?: unknown; seq: number; by: string; tomb?: true };
type Member = { deliver: (m: CollabDriverEvent) => void };

export const teamScope = (self: { id: string; name: string }, role: CollabRole = "member"): CollabScope => {
  const ids = { account: "acct", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1" };
  return { kind: "project", key: collabScopeKey("project", ids), ...ids, label: { workspace: "Team", project: "Launch" }, role, capabilities: capabilitiesFor(role, "project"), self };
};
export const mineScope = () => personalCollabScope("local");

export function teamNet() {
  const rooms = new Map<string, { entries: Map<string, Stored>; members: Set<Member>; head: number }>();
  const at = (name: string) => { let r = rooms.get(name); if (!r) { r = { entries: new Map(), members: new Set(), head: 0 }; rooms.set(name, r); } return r; };
  let refuse: string | null = null;
  const net = {
    /** What the portal holds for a room now, deleted entries left out. */
    stored: (name: string) => Object.fromEntries([...at(name).entries].filter(([, e]) => !e.tomb).map(([id, e]) => [id, e.value])),
    /** Turn every write down with this code, until it is null again. */
    refuse(code: string | null) { refuse = code; },
    /** Every device loses its connection to a room, or has it back. */
    online(name: string, yes: boolean) { for (const m of [...at(name).members]) m.deliver({ k: "status", status: yes ? "live" : "offline" }); },
    driver: (ctx: CollabDriverContext): CollabDriver => {
      const room = at(ctx.room);
      const listeners = new Set<(m: CollabDriverEvent) => void>();
      const me: Member = { deliver: (m) => { for (const cb of [...listeners]) cb(copy(m)); } };
      room.members.add(me);
      const others = (m: CollabDriverEvent) => { for (const x of [...room.members]) if (x !== me) x.deliver(m); };
      const by = ctx.scope.self?.id ?? "";
      const own: CollabDriver = {
        async load() {
          return { head: room.head, doc: { v: 1, room: ctx.room, head: room.head, arrangement: {},
            entries: Object.fromEntries([...room.entries].map(([id, e]) => [id, e.tomb ? { tomb: true as const, seq: e.seq, by: e.by, at: 1 } : { value: copy(e.value), seq: e.seq, by: e.by, at: 1 }])) } };
        },
        async send(ops) {
          const applied: { i: number; seq: number }[] = [], rejected: { i: number; code: string; current?: unknown }[] = [], numbered: WireOp[] = [];
          ops.forEach((op, i) => {
            if (op.op === "arr") return;
            const cur = room.entries.get(op.id), live = cur && !cur.tomb ? cur.seq : 0;
            if (refuse) { rejected.push({ i, code: refuse }); return; }
            if (op.ifSeq !== undefined && op.ifSeq !== live) { rejected.push({ i, code: "conflict", ...(cur ? { current: { ...copy(cur), at: 1 } } : {}) }); return; }
            const seq = ++room.head;
            room.entries.set(op.id, op.op === "del" ? { tomb: true, seq, by } : { value: copy(op.value), seq, by });
            applied.push({ i, seq });
            numbered.push(op.op === "del" ? { op: "del", id: op.id, seq, by, at: 1 } : { op: "set", id: op.id, value: copy(op.value), seq, by, at: 1 });
          });
          if (numbered.length) others({ k: "ops", head: room.head, session: ctx.session, ops: numbered, origin: "remote" });
          return { head: room.head, applied, rejected };
        },
        presence(peer) { others({ k: "presence", peer: copy(peer) }); },
        listen(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
        close() { room.members.delete(me); others({ k: "bye", session: ctx.session }); },
      };
      return { ...own, sendNow: (op) => own.send([op]) };
    },
  };
  return net;
}

/** A `mini.collab` for one device. A personal scope keeps its rooms on that device (in `store`), as the SDK does. */
export function device(net: ReturnType<typeof teamNet>, scope: CollabScope, store = new Map<string, unknown>()) {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  let show: (visible: boolean) => void = () => {};
  const kv = {
    get: async (k: string) => { const v = store.get(k); return v === undefined ? undefined : copy(v); },
    set: async (k: string, v: unknown) => { store.set(k, copy(v)); },
    delete: async (k: string) => { store.delete(k); },
    compareExchange: async (k: string, was: unknown, next: unknown) => {
      if (!same(store.get(k), was)) return false;
      if (next === undefined) store.delete(k); else store.set(k, copy(next));
      return true;
    },
    list: async (prefix = "") => [...store.keys()].filter((k) => k.startsWith(prefix)),
  };
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.teamboard",
    onVisibility: (cb) => { show = cb; return () => {}; } };
  return {
    /** The window is hidden (it falls silent) or shown again. */
    visible: (v: boolean) => show(v),
    onScope: host.onScope,
    scope: () => scope,
    room: <T = unknown>(name: string, opts: CollabRoomOptions<T> = {}): Promise<CollabRoom<T, unknown>> => createCollabRoom<T, unknown>(host, name, scope.kind === "personal" ? opts : { ...opts, driver: net.driver }),
  };
}
