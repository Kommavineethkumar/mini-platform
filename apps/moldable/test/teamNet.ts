// A team's portal played in memory, for tests: every device's rooms are the SDK's real ones, and only the transport is here. It
// numbers what it takes, joins changes made on an older base as the portal does (each field, line by line), and can take a person
// off the network for a while.
import { capabilitiesFor, collabScopeKey, type CollabRole, type CollabScope, type WireOp } from "@mini/types";
import { vi } from "vitest";
import { MiniApiError, createCollabRoom, mergeText, type CollabDriver, type CollabDriverContext, type CollabDriverEvent, type CollabHost, type CollabRoomOptions, type MiniCollab, type SharedInfo, type SharedItem } from "@mini/sdk";

const copy = <V,>(v: V): V => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

/** Each side's change to a field kept, two changes to one text joined by line; null when they overlap. */
function join(base: Record<string, unknown>, mine: Record<string, unknown>, theirs: Record<string, unknown>): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    const [b, m, t] = [base[k], mine[k], theirs[k]];
    out[k] = m === t || b === t ? m : b === m ? t : typeof b === "string" && typeof m === "string" && typeof t === "string" ? mergeText(b, m, t) : null;
    if (out[k] === null) return null;
  }
  return out;
}

export function teamScope(role: CollabRole, name: string, workspace = "Design"): CollabScope {
  const ids = { account: "acc_1", orgId: "org_1", workspaceId: "ws_1" };
  return { kind: "workspace", key: collabScopeKey("workspace", ids), ...ids, label: { workspace, org: "Acme" }, role, capabilities: capabilitiesFor(role, "workspace"), self: { id: `usr_${name.toLowerCase()}`, name } };
}

interface Stored { value?: unknown; seq: number; by: string; at: number; tomb?: true }
interface Member { user: string; /** Its next load is one from before anything was written. */ early?: boolean; session?: string; deliver(m: CollabDriverEvent): void; away: { heard: CollabDriverEvent[]; sent: WireOp[][] } | null }
type Sent = Awaited<ReturnType<CollabDriver["send"]>>;

export function portal() {
  let head = 0, refusing = false;
  const entries = new Map<string, Stored>(), arrangement = new Map<string, Stored>(), members = new Set<Member>();
  const tell = (from: Member, m: CollabDriverEvent) => { for (const x of members) if (x !== from) { if (x.away) x.away.heard.push(m); else x.deliver(m); } };
  function take(from: Member, ops: WireOp[]): Sent {
    const applied: Sent["applied"] = [], rejected: Sent["rejected"] = [], numbered: WireOp[] = [];
    ops.forEach((op, i) => {
      const stamp = { seq: head + 1, by: from.user, at: Date.now() };
      if (op.op === "arr") {
        arrangement.set(op.key, op.value === null ? { tomb: true, ...stamp } : { value: copy(op.value), ...stamp });
        numbered.push({ op: "arr", key: op.key, value: copy(op.value), ...stamp });
      } else {
        const cur = entries.get(op.id), live = cur && !cur.tomb ? cur : undefined;
        let value = op.op === "set" ? op.value : undefined;
        const refuse = () => rejected.push({ i, code: "conflict", ...(cur ? { current: copy(cur) } : {}) } as Sent["rejected"][number]);
        if (op.op === "set" && op.base !== undefined && JSON.stringify(op.base) !== JSON.stringify(live?.value)) {
          const joined = live && join(op.base as Record<string, unknown>, op.value as Record<string, unknown>, live.value as Record<string, unknown>);
          if (!joined) { refuse(); return; }
          value = joined;
        } else if ((op.op !== "set" || op.base === undefined) && op.ifSeq !== undefined && op.ifSeq !== (live?.seq ?? 0)) { refuse(); return; }
        entries.set(op.id, op.op === "del" ? { tomb: true, ...stamp } : { value: copy(value), ...stamp });
        numbered.push(op.op === "del" ? { op: "del", id: op.id, ...stamp } : { op: "set", id: op.id, value: copy(value), ...stamp });
        if (op.op === "set") { head = stamp.seq; applied.push({ i, seq: stamp.seq, value: copy(value) } as Sent["applied"][number]); return; }
      }
      head = stamp.seq;
      applied.push({ i, seq: stamp.seq });
    });
    if (numbered.length) tell(from, { k: "ops", head, session: from.session ?? "", ops: numbered, origin: "remote" } as CollabDriverEvent);
    return { head, applied, rejected };
  }
  return {
    entries, arrangement,
    /** What the portal holds, removed entries left out. */
    live: () => Object.fromEntries([...entries].filter(([, e]) => !e.tomb).map(([id, e]) => [id, e.value as Record<string, unknown>])),
    /** Put something there that no app of ours would write. */
    plant(id: string, value: unknown) { take({ user: "usr_mallory", session: "x", deliver() {}, away: null }, [{ op: "set", id, value } as WireOp]); },
    refuse(on: boolean) { refusing = on; },
    status(status: "live" | "offline" | "access-removed") { for (const m of members) m.deliver({ k: "status", status }); },
    /** What the portal answered before the last writes arrives after them; `catchUp` is the room putting that right. */
    loadEarly(name: string) { for (const m of members) if (m.user === `usr_${name}`) { m.early = true; m.deliver({ k: "resync" } as CollabDriverEvent); } },
    catchUp(name: string, only = "") {
      const ops = [...entries].filter(([id, e]) => !e.tomb && id.startsWith(only)).map(([id, { value, seq, by, at }]) => ({ op: "set", id, value: copy(value), seq, by, at }));
      for (const m of members) if (m.user === `usr_${name}`) m.deliver({ k: "ops", head, session: "", ops, origin: "remote" } as CollabDriverEvent);
    },
    offline(name: string) { for (const m of members) if (m.user === `usr_${name}`) { m.away = { heard: [], sent: [] }; m.deliver({ k: "status", status: "offline" }); } },
    online(name: string) {
      for (const m of members) if (m.user === `usr_${name}` && m.away) {
        const { heard, sent } = m.away;
        m.away = null;
        for (const e of heard) m.deliver(e);
        for (const ops of sent) m.deliver({ k: "flushed", ops, result: refusing ? { head, applied: [], rejected: ops.map((_, i) => ({ i, code: "forbidden" })) } as Sent : take(m, copy(ops)) });
        m.deliver({ k: "status", status: "live" });
      }
    },
    driver(ctx: CollabDriverContext): CollabDriver {
      const listeners = new Set<(m: CollabDriverEvent) => void>();
      const me: Member = { user: ctx.scope.self?.id ?? "", session: ctx.session, deliver: (m) => { for (const cb of [...listeners]) cb(m.k === "flushed" ? m : copy(m)); }, away: null };
      members.add(me);
      return {
        async load() {
          if (refusing) throw new MiniApiError("network_error", "No answer.", 0);
          if (me.early) { me.early = false; return { doc: { v: 1, room: ctx.room, head: 0, entries: {}, arrangement: {} } as never, head }; }
          return { doc: { v: 1, room: ctx.room, head, entries: copy(Object.fromEntries(entries)), arrangement: copy(Object.fromEntries(arrangement)) } as never, head };
        },
        async send(ops) {
          if (refusing) throw new MiniApiError("invalid_input", "Refused.", 400);
          if (me.away) { me.away.sent.push(ops); return { head, applied: [], rejected: [], queued: true } as Sent; }
          return copy(take(me, copy(ops)));
        },
        presence(peer) { if (!me.away) tell(me, { k: "presence", peer: copy(peer) }); },
        listen(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
        close() { members.delete(me); tell(me, { k: "bye", session: me.session } as CollabDriverEvent); },
      };
    },
  };
}

/** `mini.kv` on one person's device. */
export function memoryKv() {
  const data = new Map<string, unknown>();
  return {
    data,
    async get<T = unknown>(k: string) { return copy(data.get(k)) as T | undefined; },
    async getPrefix<T = unknown>(prefix = "") { return [...data].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key, value: copy(value) as T })); },
    async set(k: string, v: unknown) { data.set(k, copy(v)); },
    async delete(k: string) { data.delete(k); },
    async list(prefix = "") { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
  };
}

/** `mini.collab` on one person's device. */
export function device(scope: CollabScope, net: ReturnType<typeof portal>) {
  let now = scope;
  const subs = new Set<(s: CollabScope) => void>(), store = new Map<string, unknown>();
  const kv = {
    async get(k: string) { return copy(store.get(k)); },
    async set(k: string, v: unknown) { store.set(k, copy(v)); },
    async delete(k: string) { store.delete(k); },
    async compareExchange(k: string, was: unknown, next: unknown) {
      if (JSON.stringify(store.get(k)) !== JSON.stringify(was)) return false;
      if (next === undefined) store.delete(k); else store.set(k, copy(next));
      return true;
    },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
  const host = { kv, scope: () => now, onScope(cb: (s: CollabScope) => void) { subs.add(cb); return () => { subs.delete(cb); }; }, workspace: () => now.workspaceId, appId: () => "dev.mini.moldable" } as unknown as CollabHost;
  const room = ((name: string, o: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, { ...o, driver: net.driver })) as MiniCollab["room"];
  return { room, scope: () => now, onScope: host.onScope, setScope(s: CollabScope) { now = s; for (const cb of [...subs]) cb(s); } };
}

/** Mini's side of `mini.shared`: what a view named, and a teammate's link, which waits until the app listens. */
export function miniItems() {
  const openers = new Set<(key: string) => unknown>(), infos = new Set<(i: SharedInfo) => void>(), looks = new Set<(on: boolean) => void>();
  const none: SharedInfo = { available: false, comments: 0, unread: 0, resolved: false };
  let info = none, waiting: string | null = null;
  const self = {
    named: null as SharedItem | null,
    said: [] as (SharedItem | null)[],
    show(item: SharedItem | null) { self.named = item; self.said.push(item); },
    onOpen(f: (key: string) => unknown) { openers.add(f); if (waiting !== null) { f(waiting); waiting = null; } return () => { openers.delete(f); }; },
    onInfo(f: (i: SharedInfo) => void) { infos.add(f); f(info); return () => { infos.delete(f); }; },
    onActive(f: (on: boolean) => void) { looks.add(f); f(true); return () => { looks.delete(f); }; },
    discuss: vi.fn(),
    did: vi.fn(),
    link(key: string) { if (openers.size) for (const f of openers) f(key); else waiting = key; },
    inform(next: SharedInfo) { info = next; for (const f of infos) f(next); },
    look(on: boolean) { for (const f of looks) f(on); },
  };
  return self;
}
