// A shared room without a Portal: every window that joins a name in the same place sees the others' presence, as SDK rooms
// do. What a window sends is kept, so a test can say what was, and was not, told to others.
export interface FakePeer { id: string; name: string; role: string; session: string; hue: number; live?: unknown; at: number }
export interface FakeScope { kind: "personal" | "workspace" | "project"; key: string; account: string; orgId: string; workspaceId: string; projectId?: string; role: string; self?: { id: string; name: string }; capabilities: { canRead: boolean; canWrite: boolean; canArrange: boolean; isPersonal: boolean }; label: { workspace: string } }
type Status = "loading" | "live" | "offline" | "access-removed" | "closed";

export function makeHub() {
  let sessions = 0;
  const rooms = new Map<string, Map<string, { peer: FakePeer; tell: (event: string) => void }>>();
  const sent: { room: string; session: string; presence: unknown }[] = [];

  function join(key: string, name: string, self: { id: string; name: string }, scope: FakeScope) {
    const session = `s${++sessions}`;
    const place = `${key}/${name}`;
    const here = rooms.get(place) ?? new Map();
    rooms.set(place, here);
    const subs = new Map<string, Set<(e: unknown) => void>>();
    let status: Status = "live";
    const tell = (event: string) => { for (const cb of [...subs.get(event) ?? []]) cb({}); };
    const others = (event: string) => { for (const [id, w] of here) if (id !== session) w.tell(event); };
    const me = { peer: { ...self, role: scope.role, session, hue: sessions, at: Date.now() } as FakePeer, tell };
    here.set(session, me);
    others("presence");
    const room = {
      name, scope, session,
      get status() { return status; },
      readOnly: !scope.capabilities.canWrite,
      presence: () => (status === "live" ? [...here].filter(([id]) => id !== session).map(([, w]) => w.peer) : []),
      setPresence(p: { live?: unknown }) {
        if (status === "closed") throw new Error("closed");
        sent.push({ room: name, session, presence: p });
        me.peer = { ...me.peer, live: p.live ?? undefined };
        if (status === "live") others("presence");
      },
      subscribe(event: string, cb: (e: unknown) => void) {
        const set = subs.get(event) ?? new Set();
        subs.set(event, set.add(cb));
        return () => { set.delete(cb); };
      },
      close() {
        if (status === "closed") return;
        status = "closed";
        here.delete(session);
        others("presence");
        tell("status");
        subs.clear();
      },
      /** The connection goes, or comes back. */
      become(next: Status) { status = next; tell("status"); tell("presence"); },
    };
    return room;
  }

  /** `mini.collab` for one window. */
  function collab(first: FakeScope) {
    let scope = first;
    const listeners = new Set<(s: FakeScope) => void>();
    const open: ReturnType<typeof join>[] = [];
    return {
      scope: () => scope,
      onScope(cb: (s: FakeScope) => void) { listeners.add(cb); return () => { listeners.delete(cb); }; },
      async room(name: string) {
        if (!scope.self) throw new Error("nobody");
        const r = join(scope.key, name, scope.self, scope);
        open.push(r);
        return r;
      },
      /** As the SDK does: rooms of another scope close by themselves. */
      moveTo(next: FakeScope) {
        scope = next;
        for (const r of open) if (r.scope.key !== next.key) r.close();
        for (const cb of [...listeners]) cb(next);
      },
      open: () => open.filter((r) => r.status !== "closed"),
    };
  }
  return { join, collab, sent, names: () => [...rooms].filter(([, w]) => w.size).map(([n]) => n) };
}

export const scopeOf = (over: Partial<FakeScope> = {}): FakeScope => ({
  kind: "project", key: "acct_fixture/org_fixture/ws_fixture/prj_fixture", account: "acct_fixture", orgId: "org_fixture", workspaceId: "acct_fixture/ws_fixture", projectId: "prj_fixture",
  role: "member", self: { id: "me", name: "Mina" }, capabilities: { canRead: true, canWrite: true, canArrange: true, isPersonal: false }, label: { workspace: "Fixture" }, ...over,
});
