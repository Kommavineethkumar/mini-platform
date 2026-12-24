// Two people in one workspace, for tests: the SDK's real rooms over a stand-in for the portal, which numbers what each device
// sends, stamps it with who and when, and passes it on.
import { capabilitiesFor, collabScopeKey, type CollabDocEntry, type CollabRole, type CollabScope, type WireOp } from "@mini/types";
import { MiniApiError, createCollabRoom, type CollabDriver, type CollabDriverContext, type CollabDriverEvent, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));

export function teamScope(role: CollabRole, self: { id: string; name: string }, workspace = "Design"): CollabScope {
  const ids = { account: "acc_1", orgId: "org_1", workspaceId: `ws_${workspace.toLowerCase()}` };
  return { kind: "workspace", key: collabScopeKey("workspace", ids), ...ids, label: { workspace, org: "Acme" }, role, capabilities: capabilitiesFor(role, "workspace"), self };
}
export const personalScope = (): CollabScope => ({ kind: "personal", key: "p:ws_own", workspaceId: "ws_own", label: { workspace: "Personal" }, role: "owner", capabilities: capabilitiesFor("owner", "personal"), self: { id: "usr_sam", name: "Sam" } });

export function portal() {
  let head = 0, down = false, full = false, slow = 0;
  const entries = new Map<string, CollabDocEntry<unknown>>();
  const members = new Set<{ user: string; deliver(m: CollabDriverEvent): void }>();
  /** Requests the portal took, for "nothing was sent". */
  const sent: WireOp[] = [];
  /** Kept on the sender's device while there is no connection, as the SDK's own driver keeps them. */
  let kept: { from: object; by: string; ops: WireOp[] }[] = [];
  const take = (ops: WireOp[], by: string) => {
    const numbered = ops.filter((op) => op.op !== "arr").map((op): WireOp => {
      const seq = ++head, at = Date.now();
      entries.set(op.id, op.op === "del" ? { tomb: true, seq, by, at } : { value: copy(op.value), seq, by, at });
      return op.op === "del" ? { op: "del", id: op.id, seq, by, at } : { op: "set", id: op.id, value: copy(op.value), seq, by, at };
    });
    sent.push(...numbered);
    return numbered;
  };
  return {
    entries, sent, members,
    /** The room holds all it can: a request that adds something is refused whole. */
    fill(on: boolean) { full = on; },
    /** How long an answer takes. */
    delay(ms: number) { slow = ms; },
    /** Cut everyone off, and connect them again. */
    offline(on: boolean) { down = on; for (const m of members) m.deliver({ k: "status", status: on ? "offline" : "live" }); if (on) return; for (const k of kept) { const ops = take(k.ops, k.by); for (const m of members) m.deliver(m === k.from ? { k: "flushed", ops: k.ops, result: { head, applied: ops.map((op, i) => ({ i, seq: (op as { seq: number }).seq })), rejected: [] } } : { k: "ops", head, session: "", ops, origin: "remote" }); } kept = []; },
    /** Connect again, and take nothing of what waited. */
    refuse() { down = false; for (const m of members) m.deliver({ k: "status", status: "live" }); for (const k of kept) for (const m of members) if (m === k.from) m.deliver({ k: "flushed", ops: k.ops, result: { head, applied: [], rejected: k.ops.map((_, i) => ({ i, code: "too_large" })) } }); kept = []; },
    driver: (ctx: CollabDriverContext): CollabDriver => {
      const listeners = new Set<(m: CollabDriverEvent) => void>(), by = ctx.scope.self?.id ?? "";
      const me = { user: by, deliver: (m: CollabDriverEvent) => { for (const cb of [...listeners]) cb(m.k === "flushed" ? m : copy(m)); } };
      members.add(me);
      return {
        async load() { return { doc: { v: 1, room: ctx.room, head, entries: Object.fromEntries(copy([...entries])), arrangement: {} }, head, ...(down ? { offline: true } : {}) }; },
        async send(ops) {
          if (slow) await new Promise((r) => setTimeout(r, slow));
          if (full && ops.some((op) => op.op === "set")) throw new MiniApiError("invalid_input", "This room is full.", 413);
          if (down) { kept.push({ from: me, by, ops }); return { head, applied: [], rejected: [], queued: true }; }
          const numbered = take(ops, by);
          for (const m of members) if (m !== me) m.deliver({ k: "ops", head, session: ctx.session, ops: numbered, origin: "remote" });
          return { head, applied: numbered.map((op, i) => ({ i, seq: (op as { seq: number }).seq })), rejected: [] };
        },
        presence() {},
        listen(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
        close() { members.delete(me); },
      };
    },
  };
}

/** One device's `mini.collab`. */
export function device(scope: CollabScope, net: ReturnType<typeof portal>) {
  let cur = scope;
  const subs = new Set<(s: CollabScope) => void>(), store = new Map<string, unknown>();
  const kv = {
    get: async (k: string) => (store.has(k) ? copy(store.get(k)) : undefined), set: async (k: string, v: unknown) => { store.set(k, copy(v)); }, delete: async (k: string) => { store.delete(k); },
    list: async (prefix = "") => [...store.keys()].filter((k) => k.startsWith(prefix)),
    compareExchange: async (k: string, was: unknown, next: unknown) => { if (JSON.stringify(store.get(k)) !== JSON.stringify(was)) return false; if (next === undefined) store.delete(k); else store.set(k, copy(next)); return true; },
  };
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => cur, onScope(cb) { subs.add(cb); return () => { subs.delete(cb); }; }, workspace: () => cur.workspaceId, appId: () => "dev.mini.terminal" };
  const collab: MiniCollab = {
    scope: () => cur, onScope: host.onScope, setMode: () => {},
    room: ((name: string, o: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, { ...o, driver: net.driver })) as MiniCollab["room"],
  };
  return { collab, store, move(s: CollabScope) { cur = s; for (const cb of [...subs]) cb(s); } };
}
