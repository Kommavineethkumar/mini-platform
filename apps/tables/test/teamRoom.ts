// A team room in memory for the page tests: what one window writes, every open room of the same place hears.
import type { CollabScope } from "@mini/sdk";
import { capabilitiesFor } from "@mini/types";
import { mergeFields } from "../../../sdk/js/src/collab";

// biome-ignore lint/suspicious/noExplicitAny: what is in a room is its own page code's to check
type Value = any;
interface Entry { id: string; value: Value; seq: number; by: string; at: number }
type Op = { op: "set"; id: string; value: Value; ifSeq?: number; base?: Value } | { op: "del"; id: string; ifSeq?: number };

export function createTeam() {
  const kept = new Map<string, Map<string, Entry>>(), rooms = new Set<{ key: string; emit: (type: string, e?: unknown) => void }>(), heard = new Set<(s: CollabScope) => void>();
  const state = { scope: undefined as CollabScope | undefined, opened: [] as string[], refuse: undefined as Error | undefined, status: "live", unreachable: false, /** What a teammate does just before the next write gets there. */ first: undefined as (() => void) | undefined, /** Until it is settled the Portal has not answered what was written. */ answer: undefined as Promise<void> | undefined, /** What this window says of itself in each room. */ shown: {} as Record<string, Value> };
  const people = new Map<string, Value[]>(), gone = new Map<string, { by: string; at: number }>();
  let seq = 0;
  const at = (key: string) => { const m = kept.get(key) ?? new Map<string, Entry>(); kept.set(key, m); return m; };
  const apply = (key: string, op: Op, by: string, from?: object) => {
    if (op.op === "del") { at(key).delete(op.id); gone.set(`${key}/${op.id}`, { by, at: Date.now() }); } else at(key).set(op.id, { id: op.id, value: structuredClone(op.value), seq: ++seq, by, at: Date.now(), ...(from && state.status === "offline" ? { pending: true } : {}) });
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
        entries: good, arrangement: () => ({}), presence: () => people.get(name) ?? [], setPresence: (p: Value) => { state.shown = { ...state.shown, [name]: p }; }, removedBy: (id: string) => gone.get(`${key}/${id}`), get: (id: string) => good().find((e) => e.id === id),
        batch: async (ops: Op[]) => {
          if (state.refuse) throw state.refuse;
          for (const op of ops) { const bad = op.op === "set" && opts.validate(op.id, op.value); if (bad) throw new Error(`refused ${op.id}: ${bad}`); }
          // A write with a base says which version it was made on: only a newer one there is merged with.
          const known = new Map(ops.map((op) => [op.id, at(key).get(op.id)?.seq]));
          const first = state.first; state.first = undefined; first?.();
          const conflict = () => Object.assign(new Error("conflict"), { collabCode: "collab_conflict" });
          // The Portal merges what was written on an older version, field by field; a field both wrote is a conflict.
          const taken = ops.map((op): Op => {
            const there = at(key).get(op.id);
            if (op.ifSeq !== undefined && (there?.seq ?? 0) !== op.ifSeq) throw conflict();
            if (op.op === "del" || op.base === undefined || (there && there.seq === known.get(op.id))) return op;
            const merged = there && mergeFields(op.base, op.value, there.value);
            if (!merged?.ok) throw conflict();
            return { op: "set", id: op.id, value: merged.value };
          });
          for (const op of taken) apply(key, op, scope.self?.id ?? "", me);
          await state.answer;
        },
        update(id: string, value: Value, o: { base?: Value } = {}) { return this.batch([{ op: "set", id, value, ...o }]); },
        remove(id: string) { return this.batch([{ op: "del", id }]); },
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
    all: (name: string) => [...at(`${KEY}#${name}`).values()],
    put: (name: string, by: string, id: string, value: unknown) => apply(`${KEY}#${name}`, { op: "set", id, value }, by),
    drop: (name: string, id: string) => apply(`${KEY}#${name}`, { op: "del", id }, "asha"),
    /** Who else is in a room, and where. */
    here: (name: string, list: Value[]) => { people.set(name, list); for (const r of [...rooms]) if (r.key === `${KEY}#${name}`) r.emit("presence", list); },
    emit: (name: string, type: string, e: unknown) => { for (const r of [...rooms]) if (r.key === `${KEY}#${name}`) r.emit(type, e); },
    setStatus: (s: string) => { state.status = s; for (const r of [...rooms]) r.emit("status", { status: s }); },
    reset: () => { kept.clear(); rooms.clear(); heard.clear(); Object.assign(state, { scope: undefined, opened: [], refuse: undefined, status: "live", unreachable: false, first: undefined, answer: undefined, shown: {} }); people.clear(); gone.clear(); },
  };
}
