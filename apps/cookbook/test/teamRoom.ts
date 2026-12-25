// A team room in memory for the page tests: what one window writes, every open room of the same place hears.
import type { CollabScope } from "@mini/sdk";
import { capabilitiesFor } from "@mini/types";

// biome-ignore lint/suspicious/noExplicitAny: what is in a room is its own page code's to check
type Value = any;
interface Entry { id: string; value: Value; seq: number; by: string; at: number }
type Op = { op: "set"; id: string; value: Value; ifSeq?: number; base?: Value } | { op: "del"; id: string; ifSeq?: number };

const isObj = (v: unknown): v is Record<string, Value> => typeof v === "object" && v !== null && !Array.isArray(v);
const alike = (a: Value, b: Value): boolean => (isObj(a) && isObj(b) ? [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => alike(a[k], b[k])) : JSON.stringify(a) === JSON.stringify(b));
/** Two changes of one value put together field by field, as the Portal does it (collab_merge.rs). Null when both changed the same field. */
function merged(base: Value, mine: Value, theirs: Value): { value: Value } | null {
  if (alike(mine, theirs) || alike(theirs, base)) return { value: mine };
  if (alike(mine, base)) return { value: theirs };
  if (!isObj(base) || !isObj(mine) || !isObj(theirs)) return null;
  const value: Record<string, Value> = {};
  for (const k of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) { const f = merged(base[k], mine[k], theirs[k]); if (!f) return null; if (f.value !== undefined) value[k] = f.value; }
  return { value };
}

export function createTeam() {
  const kept = new Map<string, Map<string, Entry>>(), gone = new Map<string, { by: string; at: number }>(), rooms = new Set<{ key: string; emit: (type: string, e?: unknown) => void }>(), heard = new Set<(s: CollabScope) => void>();
  const state = { scope: undefined as CollabScope | undefined, opened: [] as string[], refuse: undefined as Error | undefined, status: "live", unreachable: false, /** What a teammate does just before the next write gets there. */ first: undefined as (() => void) | undefined, /** Until it is settled the Portal has not answered what was written. */ answer: undefined as Promise<void> | undefined };
  let seq = 0;
  const at = (key: string) => { const m = kept.get(key) ?? new Map<string, Entry>(); kept.set(key, m); return m; };
  const apply = (key: string, op: Op, by: string, from?: object) => {
    if (op.op === "del") { if (at(key).delete(op.id)) gone.set(`${key} ${op.id}`, { by, at: Date.now() }); } else at(key).set(op.id, { id: op.id, value: structuredClone(op.value), seq: ++seq, by, at: Date.now() });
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
      const room = {
        scope, get readOnly() { return !(state.scope ?? scope).capabilities.canWrite; }, get status() { return closed ? "closed" : state.status; },
        entries: good, arrangement: () => ({}), presence: () => [], get: (id: string) => good().find((e) => e.id === id),
        removedBy: (id: string) => (at(key).has(id) ? undefined : gone.get(`${key} ${id}`)),
        /** As the real one: the room reads what the write is made on. */
        update: async (id: string, value: Value) => { await room.batch([{ op: "set", id, value, ifSeq: at(key).get(id)?.seq ?? 0 }]); return room.get(id); },
        batch: async (ops: Op[], told: { onApplied?: (index: number, seq: number) => void } = {}) => {
          if (state.refuse) throw state.refuse;
          for (const op of ops) { const bad = op.op === "set" && opts.validate(op.id, op.value); if (bad) throw new Error(`refused ${op.id}: ${bad}`); }
          const first = state.first; state.first = undefined; first?.();
          // As the Portal does: what is out of date is refused on its own, and the rest of the batch is kept.
          let stale = 0;
          ops.forEach((op, i) => {
            const cur = at(key).get(op.id), base = op.op === "set" ? op.base : undefined;
            let made = op;
            if ((op.ifSeq !== undefined && (cur?.seq ?? 0) !== op.ifSeq) || (base !== undefined && !(cur && alike(cur.value, base)))) {
              const both = op.op === "set" && base !== undefined && cur ? merged(base, op.value, cur.value) : null;
              if (!both) { stale++; return; }
              made = { op: "set", id: op.id, value: both.value };
            }
            apply(key, made, scope.self?.id ?? "", me);
            told.onApplied?.(i, seq);
          });
          if (stale) throw Object.assign(new Error("conflict"), { collabCode: "collab_conflict" });
          await state.answer;
        },
        subscribe: (type: string, cb: (e: unknown) => void) => { const s = subs.get(type) ?? new Set(); subs.set(type, s.add(cb)); return () => { s.delete(cb); }; },
        close: () => { if (closed) return; closed = true; rooms.delete(me); me.emit("status", { status: "closed" }); },
      };
      return room;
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
    /** The person's role changes while rooms are open. */
    become: (role: "member" | "viewer") => { state.scope = scope({ role }); for (const r of [...rooms]) r.emit("access"); for (const cb of [...heard]) cb(state.scope); },
    all: (name: string) => [...at(`${KEY}#${name}`).values()],
    put: (name: string, by: string, id: string, value: unknown) => apply(`${KEY}#${name}`, { op: "set", id, value }, by),
    drop: (name: string, id: string, by = "asha") => apply(`${KEY}#${name}`, { op: "del", id }, by),
    setStatus: (s: string) => { state.status = s; for (const r of [...rooms]) r.emit("status", { status: s }); },
    reset: () => { kept.clear(); gone.clear(); rooms.clear(); heard.clear(); Object.assign(state, { scope: undefined, opened: [], refuse: undefined, status: "live", unreachable: false, first: undefined, answer: undefined }); },
  };
}
