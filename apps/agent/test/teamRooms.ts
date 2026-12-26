// Two or more people in one team, on Mini's real shared rooms against the SDK's own stand-in for the portal. Each person has a
// device of their own; what one of them writes is stamped with their id, and the others' rooms hear that something changed.
import type { CollabRole, CollabScope } from "@mini/types";
import { capabilitiesFor } from "@mini/types";
import { createCollabRoom } from "../../../sdk/js/src/collab";
import { fakeCollabHost, fakeKv, fakePortal, teamScope } from "../../../sdk/js/test/harness";

type Check = (id: string, value: unknown) => string | null;
type Host = ReturnType<typeof fakeCollabHost>;

export function teamRooms({ project = false } = {}) {
  const rooms = new Map<string, ReturnType<typeof fakePortal>>();
  const hosts = new Set<Host>();
  const roomAt = (name: string) => { let r = rooms.get(name); if (!r) { r = fakePortal(); r.clock = Date.now(); rooms.set(name, r); } return r; };
  const lagged = (but?: Host) => { for (const h of hosts) if (h !== but) h.hostEmit("events.lagged"); };
  return {
    room: roomAt,
    /** The entries of a room that are there now, as the server keeps them. */
    held: (name: string): { id: string; value: unknown; by: string }[] => Object.entries(rooms.get(name)?.entries ?? {}).filter(([, e]) => !e.tomb).map(([id, e]) => ({ id, value: e.value, by: e.by })),
    names: () => [...rooms].filter(([, r]) => Object.values(r.entries).some((e) => !e.tomb)).map(([n]) => n).sort(),
    /** Every room that ever held something, with all of it. Opening one writes nothing. */
    everything: () => JSON.stringify([...rooms].filter(([, r]) => Object.keys(r.entries).length).map(([n, r]) => [n, r.entries])),
    /** A write as the server takes it from anyone, with anything in it. */
    put(name: string, id: string, value: unknown, by: string) { const r = roomAt(name); r.set(id, value); r.entries[id].by = by; lagged(); },
    lagged,
    person(id: string, name: string, role: CollabRole = "member") {
      const kv = fakeKv("acc_1/ws_1"), opened: string[] = [], person = { up: true };
      let scope: CollabScope = { ...teamScope(role, { project }), workspaceId: "acc_1/ws_1", self: { id, name } };
      const subs = new Set<(s: CollabScope) => void>(), mine = new Set<Host>();
      const collab = {
        scope: () => scope,
        onScope: (cb: (s: CollabScope) => void) => { subs.add(cb); return () => { subs.delete(cb); }; },
        room: async (room: string, o: { validate: Check; presenceMs?: number; notifySetConfirmation?: boolean }) => {
          opened.push(room);
          const h: Host = fakeCollabHost(scope, { kv, appId: "dev.mini.agent", request: async (method, path, body) => {
            const at = roomAt(new URL(path, "http://mini.test").pathname.split("/").find((p, i, all) => all[i - 1] === "dev.mini.agent" || p === room) ?? room);
            at.up = person.up;
            const out = await at.request(method, path, body);
            at.up = true;
            if (method === "POST" && path.includes("/ops")) {
              for (const { seq } of (out as { applied: { seq: number }[] }).applied) for (const e of Object.values(at.entries)) if (e.seq === seq) e.by = id;
              queueMicrotask(() => lagged(h));
            }
            return out;
          } });
          hosts.add(h); mine.add(h);
          const opened1 = await createCollabRoom(h.host, room, { validate: o.validate, presenceMs: 0, notifySetConfirmation: true } as never);
          const close = opened1.close.bind(opened1);
          opened1.close = () => { hosts.delete(h); mine.delete(h); return close(); };
          return opened1;
        },
      };
      return {
        id, name, kv, collab, opened,
        get scope() { return scope; },
        /** Mini's own link to the team is gone, or back. */
        online(up: boolean) { person.up = up; for (const h of mine) h.hostEmit("events.lagged"); },
        move(next: Partial<CollabScope>) { scope = { ...scope, ...next }; for (const h of [...mine]) h.setScope(scope); for (const cb of [...subs]) cb(scope); },
        role(next: CollabRole) { this.move({ role: next, capabilities: capabilitiesFor(next, scope.kind) }); },
      };
    },
  };
}
export type Team = ReturnType<typeof teamRooms>;
export type Person = ReturnType<Team["person"]>;
