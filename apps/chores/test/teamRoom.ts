// A team room in memory for the page tests: what one window writes, every open room of the same place hears.
import type { CollabScope } from "@mini/sdk";
import { capabilitiesFor } from "@mini/types";

// biome-ignore lint/suspicious/noExplicitAny: what is in a room is its own page code's to check
type Value = any;
interface Entry { id: string; value: Value; seq: number; by: string; at: number }
type Op = { op: "set"; id: string; value: Value; base?: Value } | { op: "del"; id: string };

/** As the Portal does: fields that only one of the two changed are put together, and the same field changed twice is refused. */
function merged(base: Value, value: Value, now: Value): Value {
  const next = { ...now }, same = (a: Value, b: Value) => JSON.stringify(a) === JSON.stringify(b);
  for (const k of new Set([...Object.keys(base), ...Object.keys(value)])) {
    if (same(base[k], value[k])) continue;
    if (!same(now?.[k], base[k]) && !same(now?.[k], value[k])) throw Object.assign(new Error("conflict"), { collabCode: "collab_conflict" });
    if (value[k] === undefined) delete next[k]; else next[k] = value[k];
  }
  return next;
}

export function createTeam() {
  const kept = new Map<string, Map<string, Entry>>(), rooms = new Set<{ key: string; emit: (type: string, e?: unknown) => void }>(), heard = new Set<(s: CollabScope) => void>();
  const state = { scope: undefined as CollabScope | undefined, opened: [] as string[], refuse: undefined as Error | undefined, first: undefined as (() => void) | undefined, status: "live", unreachable: false };
  let seq = 0;
  const at = (key: string) => { const m = kept.get(key) ?? new Map<string, Entry>(); kept.set(key, m); return m; };
  const apply = (key: string, op: Op, by: string, from?: object) => {
    if (op.op === "del") at(key).delete(op.id); else at(key).set(op.id, { id: op.id, value: structuredClone(op.value), seq: ++seq, by, at: Date.now() });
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
      state.opened.push(name);
      const good = () => (closed ? [] : [...at(key).values()].filter((e) => opts.validate(e.id, e.value) === null));
      return {
        scope, get readOnly() { return !(state.scope ?? scope).capabilities.canWrite; }, get status() { return closed ? "closed" : state.status; },
        entries: good, arrangement: () => ({}), presence: () => [], get: (id: string) => good().find((e) => e.id === id),
        batch: async (ops: Op[]) => {
          if (state.refuse) throw state.refuse;
          // A teammate's write that reaches the Portal first.
          const { first } = state; state.first = undefined; first?.();
          for (const op of ops) { const bad = op.op === "set" && opts.validate(op.id, op.value); if (bad) throw new Error(`refused ${op.id}: ${bad}`); }
          for (const op of ops) apply(key, op.op === "set" && op.base ? { ...op, value: merged(op.base, op.value, at(key).get(op.id)?.value) } : op, scope.self?.id ?? "", me);
        },
        subscribe: (type: string, cb: (e: unknown) => void) => { const s = subs.get(type) ?? new Set(); subs.set(type, s.add(cb)); return () => { s.delete(cb); }; },
        close: () => { if (closed) return; closed = true; rooms.delete(me); me.emit("status", { status: "closed" }); },
      };
    },
  };
  const KEY = "w:acc/org/ws";
  const scope = (o: { role?: "member" | "viewer"; name?: string } = {}): CollabScope => ({
    kind: "workspace", key: KEY, account: "acc", orgId: "org", workspaceId: "acc/ws", label: { workspace: "Flat 4", org: "Home" },
    role: o.role ?? "member", capabilities: capabilitiesFor(o.role ?? "member", "workspace"), self: { id: "me1", name: o.name ?? "Ben" },
  });
  return {
    collab, state, scope,
    say: (s: CollabScope) => { state.scope = s; for (const cb of [...heard]) cb(s); },
    /** How many rooms are open now. */
    open: () => rooms.size,
    all: (name: string) => [...at(`${KEY}#${name}`).values()],
    put: (name: string, by: string, id: string, value: unknown) => apply(`${KEY}#${name}`, { op: "set", id, value }, by),
    setStatus: (s: string) => { state.status = s; for (const r of [...rooms]) r.emit("status", { status: s }); },
    reset: () => { kept.clear(); rooms.clear(); heard.clear(); Object.assign(state, { scope: undefined, opened: [], refuse: undefined, first: undefined, status: "live", unreachable: false }); },
  };
}
