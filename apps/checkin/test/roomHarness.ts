// A shared room as a page sees it: entries, who is asking, a next write that can be made to fail, and writes that wait.
import { vi } from "vitest";
import { fake, SHARED, state } from "./labsHarness";

export interface FakeEntry<V> { id: string; value: V; seq: number; by: string; at: number; pending?: true }
export interface FakePeer { client: string; id: string; name: string; role: string; live?: Record<string, unknown> }
export function makeRoom<V>(name: string, o: { viewer?: boolean; label?: string; kind?: "project" | "workspace" } = {}) {
  const entries = new Map<string, FakeEntry<V>>(), on = new Map<string, Set<(e: unknown) => void>>();
  const say = (type: string, e: unknown) => { for (const cb of [...(on.get(type) ?? [])]) cb(e); };
  const can = { canRead: true, canWrite: !o.viewer, canArrange: !o.viewer, isPersonal: false };
  const project = o.kind !== "workspace";
  const scope = { kind: project ? "project" : "workspace", key: project ? "j:acct/org1/portal/ws1/p1" : "w:acct/org1/portal/ws1", account: "acct", orgId: "org1", workspaceId: "portal/ws1", ...(project ? { projectId: "p1" } : {}),
    label: { workspace: "Studio", ...(project ? { project: o.label ?? "Launch" } : {}) }, role: o.viewer ? "viewer" : "member", capabilities: can, self: { id: "me1", name: "Me" } };
  let seq = 0;
  const conflict = () => Object.assign(new Error("Changed"), { collabCode: "collab_conflict" });
  const room = {
    name, scope, capabilities: can, readOnly: !!o.viewer, status: "live", fail: null as Error | null, closed: 0,
    /** While true, what is written here stays with this device, as when the Portal cannot be reached. */
    queue: false,
    get: (id: string) => entries.get(id), entries: () => [...entries.values()], arrangement: () => ({}),
    /** Who else has this room open, and what they say of themselves. `meet` changes it. */
    peers: [] as FakePeer[], presence: () => room.peers, setPresence: vi.fn((_: { live?: Record<string, unknown> | null }) => {}),
    meet: (...peers: FakePeer[]) => { const joined = peers.filter(p => !room.peers.some(q => q.client === p.client)); room.peers = peers; say("presence", { joined, left: [] }); },
    update: vi.fn(async (id: string, value: V, w?: { ifSeq?: number }) => {
      if (room.fail) throw room.fail;
      if (w?.ifSeq !== undefined && (entries.get(id)?.seq ?? 0) !== w.ifSeq) throw conflict();
      return room.put(id, value, "me1", Date.now());
    }),
    remove: vi.fn(async (id: string) => { if (room.fail) throw room.fail; entries.delete(id); say("change", {}); }),
    batch: vi.fn(async (ops: { op: "set" | "del"; id: string; value?: V }[]) => {
      if (room.fail) throw room.fail;
      for (const x of ops) if (x.op === "del") entries.delete(x.id); else room.put(x.id, x.value as V, "me1", Date.now());
      say("change", {});
    }),
    subscribe: (type: string, cb: (e: unknown) => void) => { const all = on.get(type) ?? new Set(); on.set(type, all.add(cb)); return () => { all.delete(cb); }; },
    discardUnsent: vi.fn(async (_: unknown) => {}), close: () => { room.closed++; }, say,
    put: (id: string, value: V, by: string, at: number) => { const e: FakeEntry<V> = { id, value, by, at, seq: ++seq, ...(room.queue ? { pending: true as const } : {}) }; entries.set(id, e); say("change", {}); return e; },
    go: (status: string) => { room.status = status; say("status", {}); },
  };
  return room;
}
/** `mini.collab` over these rooms, by name. A name that is not there never opens. */
export function joinRooms(rooms: { name: string; scope: unknown }[], opened: (name: string) => void = () => {}): void {
  (fake as unknown as Record<string, unknown>).collab = {
    scope: () => state.context === SHARED ? rooms[0]?.scope : { kind: "personal", key: "p:one", workspaceId: "local:one" }, onScope: () => () => {},
    room: async (name: string) => { opened(name); return rooms.find(r => r.name === name) ?? new Promise(() => {}); },
  };
}
