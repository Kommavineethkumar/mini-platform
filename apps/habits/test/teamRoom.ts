// A team room in memory for the page tests: what one window writes, every open room of the same place hears.
import type { CollabScope } from "@mini/sdk";
import { capabilitiesFor } from "@mini/types";
import type { Op, RoomEntry } from "../src/together";

type Entry = RoomEntry & { seq: number; at: number };

export function createTeam() {
  const places = new Map<string, Map<string, Entry>>();
  const rooms = new Set<{ key: string; emit: (type: string, e?: unknown) => void }>();
  const heard = new Set<(s: CollabScope) => void>();
  const start = { scope: undefined as CollabScope | undefined, opened: 0, writes: [] as Op[], refuse: undefined as Error | undefined, first: undefined as (() => void) | undefined, status: "live", unreachable: false };
  const state = { ...start };
  let seq = 0;
  const at = (key: string) => { const m = places.get(key) ?? new Map<string, Entry>(); places.set(key, m); return m; };
  const apply = (key: string, op: Op, by: string, from?: object) => {
    if (op.op === "del") at(key).delete(op.id); else at(key).set(op.id, { id: op.id, value: op.value, seq: ++seq, by, at: 0 });
    const e = op.op === "del" ? { entries: [], removed: [op.id] } : { entries: [at(key).get(op.id)], removed: [] };
    for (const r of [...rooms]) if (r.key === key) r.emit("change", { ...e, origin: r === from ? "local" : "remote" });
  };
  const collab = {
    scope: () => { if (!state.scope) throw new Error("not ready"); return state.scope; },
    onScope: (cb: (s: CollabScope) => void) => { heard.add(cb); return () => { heard.delete(cb); }; },
    room: async (name: string, opts: { validate: (id: string, v: unknown) => string | null }) => {
      if (state.unreachable) throw new Error("No answer.");
      const scope = collab.scope(), key = `${scope.key}#${name}`, subs = new Map<string, Set<(e: unknown) => void>>();
      let closed = false;
      const me = { key, emit: (type: string, e?: unknown) => { for (const cb of [...(subs.get(type) ?? [])]) cb(e); } };
      rooms.add(me);
      state.opened++;
      const good = () => (closed ? [] : [...at(key).values()].filter((e) => opts.validate(e.id, e.value) === null));
      return {
        get scope() { return scope; },
        get readOnly() { return !(state.scope ?? scope).capabilities.canWrite; },
        get status() { return closed ? "closed" : state.status; },
        entries: good, arrangement: () => ({}), presence: () => [], get: (id: string) => good().find((e) => e.id === id),
        batch: async (ops: Op[]) => {
          if (closed) throw new Error("closed");
          if (state.refuse) throw state.refuse;
          // A teammate's write that reaches the Portal first.
          const { first } = state; state.first = undefined; first?.();
          if (ops.some((op) => { const { ifSeq } = op as { ifSeq?: number }; return ifSeq !== undefined && ifSeq !== (at(key).get(op.id)?.seq ?? 0); })) throw new Error("conflict");
          for (const op of ops) { state.writes.push(op); apply(key, op, scope.self?.id ?? "me", me); }
        },
        subscribe: (type: string, cb: (e: unknown) => void) => { const s = subs.get(type) ?? new Set(); subs.set(type, s.add(cb)); return () => { s.delete(cb); }; },
        close: () => { if (closed) return; closed = true; rooms.delete(me); me.emit("status", { status: "closed" }); },
      };
    },
  };
  const team = (o: { role?: "member" | "viewer"; project?: string } = {}): CollabScope => ({
    kind: o.project ? "project" : "workspace", key: o.project ? `j:acc/org/w1/${o.project}` : "w:acc/org/w1", account: "acc", orgId: "org", workspaceId: "w1",
    ...(o.project ? { projectId: o.project } : {}), label: { workspace: "Studio", org: "Acme", ...(o.project ? { project: o.project } : {}) },
    role: o.role ?? "member", capabilities: capabilitiesFor(o.role ?? "member", o.project ? "project" : "workspace"), self: { id: "me1", name: "Ben" },
  });
  const ROOM_KEY = "w:acc/org/w1#together";
  return {
    collab, state, team,
    say: (scope: CollabScope) => { state.scope = scope; for (const cb of [...heard]) cb(scope); for (const r of [...rooms]) r.emit("access", {}); },
    entries: (key = ROOM_KEY) => [...at(key).values()],
    put: (by: string, id: string, value: unknown) => apply(ROOM_KEY, { op: "set", id, value } as Op, by),
    drop: (id: string) => apply(ROOM_KEY, { op: "del", id }, ""),
    setStatus: (s: string) => { state.status = s; for (const r of [...rooms]) r.emit("status", { status: s }); },
    reset: () => { places.clear(); rooms.clear(); heard.clear(); Object.assign(state, start, { writes: [] }); },
  };
}
export const team = createTeam();
