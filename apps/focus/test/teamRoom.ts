// A team room in memory for the page tests: what one window writes, every open room of the same place hears.
import type { CollabScope } from "@mini/sdk";
import { capabilitiesFor } from "@mini/types";
import type { Spot } from "../src/inFocus";

type Entry = { id: string; value: Spot; seq: number; by: string; at: number };
type Op = { op: "set"; id: string; value: Spot } | { op: "del"; id: string };

export function createTeam() {
  const places = new Map<string, Map<string, Entry>>();
  const rooms = new Set<{ key: string; emit: (type: string, e?: unknown) => void }>();
  const heard = new Set<(s: CollabScope) => void>();
  const state = { scope: undefined as CollabScope | undefined, opened: 0, writes: [] as Op[], refuse: undefined as Error | undefined, status: "live", unreachable: false };
  let seq = 0;
  const at = (key: string) => { const m = places.get(key) ?? new Map<string, Entry>(); places.set(key, m); return m; };
  const apply = (key: string, op: Op, by: string, from?: object) => {
    if (op.op === "del") at(key).delete(op.id); else at(key).set(op.id, { id: op.id, value: op.value, seq: ++seq, by, at: Date.now() });
    const e = op.op === "del" ? { entries: [], removed: [op.id] } : { entries: [at(key).get(op.id)], removed: [] };
    for (const r of [...rooms]) if (r.key === key) r.emit("change", { ...e, origin: r === from ? "local" : "remote" });
  };
  const collab = {
    scope: () => { if (!state.scope) throw new Error("not ready"); return state.scope; },
    onScope: (cb: (s: CollabScope) => void) => { heard.add(cb); return () => { heard.delete(cb); }; },
    room: async (_name: string, opts: { validate: (id: string, v: unknown) => string | null }) => {
      if (state.unreachable) throw new Error("No answer.");
      const scope = collab.scope(), key = scope.key, subs = new Map<string, Set<(e: unknown) => void>>();
      let closed = false;
      const me = { key, emit: (type: string, e?: unknown) => { for (const cb of [...(subs.get(type) ?? [])]) cb(e); } };
      rooms.add(me);
      state.opened++;
      const good = () => (closed ? [] : [...at(key).values()].filter((e) => opts.validate(e.id, e.value) === null));
      return {
        get scope() { return scope; },
        get readOnly() { return !(state.scope ?? scope).capabilities.canWrite; },
        get status() { return closed ? "closed" : state.status; },
        entries: good, arrangement: () => ({}), presence: () => [],
        get: (id: string) => good().find((e) => e.id === id),
        batch: async (ops: Op[]) => {
          if (closed) throw new Error("closed");
          if (state.refuse) throw state.refuse;
          for (const op of ops) { state.writes.push(op); apply(key, op, scope.self?.id ?? "me", me); }
        },
        subscribe: (type: string, cb: (e: unknown) => void) => { const s = subs.get(type) ?? new Set(); subs.set(type, s.add(cb)); return () => { s.delete(cb); }; },
        close: () => { if (closed) return; closed = true; rooms.delete(me); me.emit("status", { status: "closed" }); },
      };
    },
  };
  const team = (o: { role?: "member" | "viewer"; project?: string; name?: string } = {}): CollabScope => ({
    kind: o.project ? "project" : "workspace", key: o.project ? `j:acc/org/ws/${o.project}` : "w:acc/org/ws", account: "acc", orgId: "org", workspaceId: "acc/ws",
    ...(o.project ? { projectId: o.project } : {}), label: { workspace: "Studio", org: "Acme", ...(o.project ? { project: o.project } : {}) },
    role: o.role ?? "member", capabilities: capabilitiesFor(o.role ?? "member", o.project ? "project" : "workspace"), self: { id: "me1", name: o.name ?? "Ben" },
  });
  return {
    collab, state, team,
    say: (scope: CollabScope) => { state.scope = scope; for (const cb of [...heard]) cb(scope); for (const r of [...rooms]) r.emit("access", {}); },
    entries: (key = "w:acc/org/ws") => [...at(key).values()].map((e) => ({ id: e.id, by: e.by, ...e.value })),
    /** Someone else's entry, or a wrong one: `id` defaults to its writer. */
    put: (by: string, value: unknown, id = by, key = "w:acc/org/ws") => apply(key, { op: "set", id, value: value as Spot }, by),
    drop: (id: string, key = "w:acc/org/ws") => apply(key, { op: "del", id }, id),
    setStatus: (s: string) => { state.status = s; for (const r of [...rooms]) r.emit("status", { status: s }); },
    reset: () => { places.clear(); rooms.clear(); heard.clear(); Object.assign(state, { scope: undefined, opened: 0, writes: [], refuse: undefined, status: "live", unreachable: false }); },
  };
}
export const team = createTeam();
