// A team room in memory for the page tests: what one window writes, every open room of the same place hears.
import type { CollabScope } from "@mini/sdk";
import { capabilitiesFor } from "@mini/types";

// biome-ignore lint/suspicious/noExplicitAny: what is in a room is its own page code's to check
type Value = any;
type Entry = { id: string; value: Value; seq: number; by: string; at: number };
type Op = { op: "set"; id: string; value: Value; ifSeq?: number } | { op: "del"; id: string; ifSeq?: number };
/** Focus's rooms, each apart: who is in focus, the notes, the plans, and what people want to finish. */
type Name = "in-focus" | "focus-notes" | "focus-plans" | "focus-promises";
const roomKey = (key: string, name: string) => (name === "in-focus" ? key : `${key}#${name}`);

export function createTeam() {
  const places = new Map<string, Map<string, Entry>>();
  const rooms = new Set<{ key: string; emit: (type: string, e?: unknown) => void }>();
  const heard = new Set<(s: CollabScope) => void>();
  const state = { scope: undefined as CollabScope | undefined, opened: 0, writes: [] as Op[], refuse: undefined as Error | undefined, /** A write waits for this. */ gate: undefined as Promise<void> | undefined, status: "live", unreachable: false };
  let seq = 0;
  const at = (key: string) => { const m = places.get(key) ?? new Map<string, Entry>(); places.set(key, m); return m; };
  const apply = (key: string, op: Op, by: string, from?: object, when = Date.now()) => {
    if (op.op === "del") at(key).delete(op.id); else at(key).set(op.id, { id: op.id, value: op.value, seq: ++seq, by, at: when });
    const e = op.op === "del" ? { entries: [], removed: [op.id] } : { entries: [at(key).get(op.id)], removed: [] };
    for (const r of [...rooms]) if (r.key === key) r.emit("change", { ...e, origin: r === from ? "local" : "remote" });
  };
  const collab = {
    scope: () => { if (!state.scope) throw new Error("not ready"); return state.scope; },
    onScope: (cb: (s: CollabScope) => void) => { heard.add(cb); return () => { heard.delete(cb); }; },
    room: async (name: string, opts: { validate: (id: string, v: unknown) => string | null }) => {
      if (state.unreachable) throw new Error("No answer.");
      const scope = collab.scope(), key = roomKey(scope.key, name), subs = new Map<string, Set<(e: unknown) => void>>();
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
          if (state.gate) await state.gate;
          // As the Portal does: one that is about another entry than the one there now is refused, and the others are done.
          let first: Error | undefined;
          for (const { ifSeq, ...op } of ops) {
            if (ifSeq !== undefined && (at(key).get(op.id)?.seq ?? 0) !== ifSeq) { first ??= new Error("conflict"); continue; }
            state.writes.push(op); apply(key, op, scope.self?.id ?? "me", me);
          }
          if (first) throw first;
        },
        // One write on top of exactly the entry it names. Somebody else's that came first is there by the time it is refused.
        writeNow: async (op: Op & { ifSeq: number }) => {
          if (closed) throw new Error("closed");
          if (state.refuse) throw state.refuse;
          if (state.gate) await state.gate;
          if (at(key).get(op.id)?.seq !== op.ifSeq) throw new Error("conflict");
          const { ifSeq: _seen, ...plain } = op;
          state.writes.push(plain); apply(key, plain, scope.self?.id ?? "me", me);
          return seq;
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
    entries: (key = "w:acc/org/ws", name: Name = "in-focus") => [...at(roomKey(key, name)).values()].map((e) => ({ id: e.id, by: e.by, ...e.value })),
    /** Someone else's entry, or a wrong one: `id` defaults to its writer. */
    put: (by: string, value: unknown, id = by, key = "w:acc/org/ws") => apply(key, { op: "set", id, value }, by),
    /** `by` has read the note `id` that `to` left. */
    read: (by: string, to: string, id: string, name: string, o: { at?: number } = {}) => apply(roomKey("w:acc/org/ws", "focus-notes"), { op: "set", id: `read:${id}`, value: { read: to, name } }, by, undefined, o.at),
    note: (by: string, to: string, text: string, o: { id?: string; name?: string; toName?: string; at?: number; now?: true } = {}) =>
      apply(roomKey("w:acc/org/ws", "focus-notes"), { op: "set", id: o.id ?? `${by}:${++seq}`, value: { to, toName: o.toName ?? "", name: o.name ?? "", text, ...(o.now ? { now: true } : {}) } }, by, undefined, o.at),
    /** What `by` answered to the note `id` that `to` left. */
    answer: (by: string, to: string, id: string, answer: string, name = "") => apply(roomKey("w:acc/org/ws", "focus-notes"), { op: "set", id: `now:${id}`, value: { answer, to, name } }, by),
    /** `who` is in the plan `tag`. */
    plan: (who: string, tag: string, v: { start: number; minutes?: number; words?: string; name?: string }, o: { id?: string; at?: number } = {}) =>
      apply(roomKey("w:acc/org/ws", "focus-plans"), { op: "set", id: o.id ?? `${tag}:${who}`, value: { minutes: 45, words: "", name: "", ...v } }, who, undefined, o.at),
    /** What `by` wants to finish in the block `key`. */
    promise: (by: string, key: string, words: string, o: { name?: string; how?: string; id?: string } = {}) =>
      apply(roomKey("w:acc/org/ws", "focus-promises"), { op: "set", id: o.id ?? `${key}:${by}`, value: { name: o.name ?? "", words, ...(o.how ? { how: o.how } : {}) } }, by),
    /** Any entry of the plans' room, as `by` wrote it: a plan that repeats, or what someone says of one. */
    entry: (by: string, id: string, value: unknown, at?: number) => apply(roomKey("w:acc/org/ws", "focus-plans"), { op: "set", id, value }, by, undefined, at),
    drop: (id: string, key = "w:acc/org/ws", name: Name = "in-focus") => apply(roomKey(key, name), { op: "del", id }, id),
    setStatus: (s: string) => { state.status = s; for (const r of [...rooms]) r.emit("status", { status: s }); },
    reset: () => { places.clear(); rooms.clear(); heard.clear(); Object.assign(state, { scope: undefined, opened: 0, writes: [], refuse: undefined, gate: undefined, status: "live", unreachable: false }); },
  };
}
export const team = createTeam();
