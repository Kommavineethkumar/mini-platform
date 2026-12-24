// People in one team room, for tests. The rooms are the SDK's real ones; only the transport is played here, with the portal's rules
// that matter: every write is numbered and stamped with who wrote it, an `ifSeq` that does not hold is refused, and what is written
// without a connection waits, only the last write of an entry, and goes when there is one.
import { createCollabRoom, type CollabDriver, type CollabDriverContext, type CollabDriverEvent, type CollabHost, type CollabRoomOptions, type CollabSendResult, type MiniCollab } from "@mini/sdk";
import { capabilitiesFor, collabScopeKey, type CollabRole, type CollabScope, type WireOp } from "@mini/types";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
interface Member { deliver(m: CollabDriverEvent): void; flush(): void }
interface Row { value?: unknown; seq: number; by: string; at: number; tomb?: true }

export function scopeOf(name: string, role: CollabRole = "member"): CollabScope {
  const ids = { account: "acc", orgId: "org", workspaceId: "ws_1" };
  return { kind: "workspace", key: collabScopeKey("workspace", ids), ...ids, label: { workspace: "Design" }, role, capabilities: capabilitiesFor(role, "workspace"), self: { id: `usr_${name.toLowerCase()}`, name } };
}
export const PERSONAL: CollabScope = { kind: "personal", key: "p:ws_1", workspaceId: "ws_1", label: { workspace: "Mine" }, role: "owner", capabilities: capabilitiesFor("owner", "personal") };

export function portal() {
  let head = 0;
  const rows = new Map<string, Row>();
  const joined = new Set<Member>();
  const put = (by: string, op: WireOp): WireOp => {
    if (op.op === "arr") throw new Error("not used");
    const row: Row = { ...(op.op === "set" ? { value: copy(op.value) } : { tomb: true as const }), seq: ++head, by, at: 1_700_000_000_000 + head * 1000 };
    rows.set(op.id, row);
    return op.op === "set" ? { op: "set", id: op.id, value: copy(op.value), seq: row.seq, by, at: row.at } : { op: "del", id: op.id, seq: row.seq, by, at: row.at };
  };
  const driver = (ctx: CollabDriverContext): CollabDriver => {
    const listeners = new Set<(m: CollabDriverEvent) => void>(), queue: WireOp[] = net.left.splice(0);
    const apply = (ops: WireOp[]): CollabSendResult => {
      const applied: CollabSendResult["applied"] = [], rejected: CollabSendResult["rejected"] = [], done: WireOp[] = [];
      ops.forEach((op, i) => {
        if (op.op === "arr") return;
        if (net.refuse) { rejected.push({ i, code: net.refuse }); return; }
        const cur = rows.get(op.id);
        if (op.ifSeq !== undefined && op.ifSeq !== (cur && !cur.tomb ? cur.seq : 0)) { rejected.push({ i, code: "conflict", current: copy(cur) }); return; }
        const n = put(ctx.scope.self?.id ?? "", op);
        applied.push({ i, seq: n.seq as number }); done.push(n);
      });
      if (done.length) for (const j of joined) if (j !== me) j.deliver({ k: "ops", head, session: ctx.session, ops: copy(done), origin: "remote" });
      return { head, applied, rejected };
    };
    const me: Member = {
      deliver: (m) => { for (const f of [...listeners]) f(m); },
      flush: () => { const ops = queue.splice(0); if (ops.length) me.deliver({ k: "flushed", ops, result: apply(ops) }); },
    };
    joined.add(me);
    return {
      async load() { if (net.connected) me.flush(); return { head, doc: { v: 1, room: ctx.room, head, arrangement: {}, entries: Object.fromEntries([...rows].map(([id, r]) => [id, copy(r)])) as never } }; },
      async send(ops) { if (net.connected) return apply(ops); for (const op of ops) { const at = queue.findIndex((q) => q.op !== "arr" && op.op !== "arr" && q.id === op.id); if (at >= 0) queue.splice(at, 1); queue.push(op); } return { head, applied: [], rejected: [], queued: true }; },
      listen(f) { listeners.add(f); return () => { listeners.delete(f); }; },
      close() { joined.delete(me); },
    };
  };
  const net = {
    rows, connected: true,
    /** Why the portal takes nothing at the moment ("too_large"); "" when it does. */
    refuse: "",
    /** What the next one to open the room had written without a connection before their Mini closed. */
    left: [] as WireOp[],
    get open() { return joined.size; },
    /** The connection goes, or comes back, for everyone who is in the room. */
    connect(on: boolean) { net.connected = on; for (const j of joined) { j.deliver({ k: "status", status: on ? "live" : "offline" }); if (on) j.flush(); } },
    /** An entry written past Voice, by whoever says so to the portal. */
    write(by: string, id: string, value: unknown) { const op = put(by, { op: "set", id, value }); for (const j of joined) j.deliver({ k: "ops", head, session: "other", ops: [op], origin: "remote" }); },
    collab(first: CollabScope): Pick<MiniCollab, "scope" | "room" | "onScope"> & { setScope(s: CollabScope): void } {
      let scope = first;
      const subs = new Set<(s: CollabScope) => void>(), kv = new Map<string, unknown>();
      const host = {
        kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => { kv.set(k, v); }, delete: async (k: string) => { kv.delete(k); }, list: async (p = "") => [...kv.keys()].filter((k) => k.startsWith(p)) },
        scope: () => scope, onScope: (f: (s: CollabScope) => void) => { subs.add(f); return () => { subs.delete(f); }; }, workspace: () => scope.workspaceId, appId: () => "dev.mini.voice",
      } as unknown as CollabHost;
      return { scope: host.scope, onScope: host.onScope, room: ((name: string, o: CollabRoomOptions = {}) => createCollabRoom(host, name, { ...o, driver })) as MiniCollab["room"], setScope(s) { scope = s; for (const f of [...subs]) f(s); } };
    },
  };
  return net;
}
