// A team room in memory: what one window writes, every open room of the same place hears. A write over a version that is no longer
// there is refused, as on the Portal.
import type { CollabScope } from "@mini/sdk";
import { capabilitiesFor } from "@mini/types";

// biome-ignore lint/suspicious/noExplicitAny: what is in a room is its own page code's to check
type Value = any;
type Entry = { id: string; value: Value; seq: number; by: string; at: number };
const KEY = "w:acc/org/ws";
const refused = (collabCode: string) => Object.assign(new Error(collabCode), { collabCode });

export function createTeam() {
  const held = new Map<string, Entry>(), rooms = new Set<(type: string, e?: unknown) => void>(), heard = new Set<(s: CollabScope) => void>();
  const state = { scope: undefined as CollabScope | undefined, refuse: undefined as string | undefined, status: "live", unreachable: false };
  let seq = 0;
  const tellAll = (type: string, e?: unknown) => { for (const r of [...rooms]) r(type, e); };
  const set = (id: string, value: Value, by: string): Entry => { const e = { id, value, seq: ++seq, by, at: seq }; held.set(id, e); tellAll("change", { entries: [e], removed: [], origin: "remote" }); return e; };
  const drop = (id: string) => { seq++; held.delete(id); tellAll("change", { entries: [], removed: [id], origin: "remote" }); };
  const check = (id: string, ifSeq?: number) => {
    if (state.refuse) throw refused(state.refuse);
    if (ifSeq !== undefined && (held.get(id)?.seq ?? 0) !== ifSeq) throw refused("collab_conflict");
  };
  const collab = {
    scope: () => { if (!state.scope) throw new Error("not ready"); return state.scope; },
    onScope: (cb: (s: CollabScope) => void) => { heard.add(cb); return () => { heard.delete(cb); }; },
    room: async (name: string, opts: { validate: (id: string, v: unknown) => string | null; notifySetConfirmation?: boolean }) => {
      if (state.unreachable || name !== "subscriptions") throw new Error("No answer.");
      const scope = collab.scope(), subs = new Map<string, Set<(e: unknown) => void>>();
      let closed = false;
      const emit = (type: string, e?: unknown) => { for (const cb of [...(subs.get(type) ?? [])]) cb(e); };
      rooms.add(emit);
      const good = () => (closed ? [] : [...held.values()].filter((e) => opts.validate(e.id, e.value) === null));
      const me = scope.self?.id ?? "";
      return {
        scope, get readOnly() { return !(state.scope ?? scope).capabilities.canWrite; }, get status() { return closed ? "closed" : state.status; },
        entries: good, arrangement: () => ({}), presence: () => [], get: (id: string) => good().find((e) => e.id === id),
        update: async (id: string, value: Value, o: { ifSeq?: number } = {}) => {
          check(id, o.ifSeq);
          const wrong = opts.validate(id, value);
          if (wrong) throw new Error(wrong);
          // Shown at once, under a number that is not the Portal's; its own comes with the answer, which the room tells only on request.
          held.set(id, { id, value, seq: seq + 0.5, by: me, at: seq });
          tellAll("change", { entries: [], removed: [], origin: "local" });
          await new Promise((r) => setTimeout(r, 0));
          const e = { id, value, seq: ++seq, by: me, at: seq };
          held.set(id, e);
          if (opts.notifySetConfirmation) tellAll("change", { entries: [e], removed: [], origin: "local" });
          return e;
        },
        remove: async (id: string, o: { ifSeq?: number } = {}) => { check(id, o.ifSeq); drop(id); },
        batch: async (ops: { op: "set" | "del"; id: string; value?: Value; ifSeq?: number }[], o: { onApplied?: (i: number, seq: number) => void } = {}) => {
          for (const op of ops) if (op.op === "set") { const wrong = opts.validate(op.id, op.value); if (wrong) throw new Error(wrong); }
          // As the Portal does: what is out of date is refused on its own, and the rest of the batch is kept.
          let late: unknown;
          for (const [i, op] of ops.entries()) { try { check(op.id, op.ifSeq); } catch (e) { late ??= e; continue; } if (op.op === "set") set(op.id, op.value, me); else drop(op.id); o.onApplied?.(i, seq); }
          if (late) throw late;
        },
        discardUnsent: async () => {},
        subscribe: (type: string, cb: (e: unknown) => void) => { const s = subs.get(type) ?? new Set(); subs.set(type, s.add(cb)); return () => { s.delete(cb); }; },
        close: () => { if (closed) return; closed = true; rooms.delete(emit); emit("status", { status: "closed" }); },
      };
    },
  };
  return {
    collab, state, drop, tellAll,
    scope: (role: CollabScope["role"] = "member", kind: "workspace" | "personal" = "workspace"): CollabScope => ({
      kind, key: KEY, account: "acc", orgId: "org", workspaceId: "local:ws_1", label: { workspace: "Studio", org: "Acme" }, role, capabilities: capabilitiesFor(role, "workspace"), self: { id: "me", name: "Ben" },
    }),
    say: (scope: CollabScope) => { state.scope = scope; for (const cb of [...heard]) cb(scope); tellAll("access", {}); },
    values: () => Object.fromEntries([...held.values()].map((e) => [e.id, e.value])),
    put: (by: string, id: string, value: unknown) => set(id, value, by),
    setStatus: (s: string) => { state.status = s; tellAll("status", { status: s }); },
    reset: () => { held.clear(); rooms.clear(); heard.clear(); Object.assign(state, { scope: undefined, refuse: undefined, status: "live", unreachable: false }); },
  };
}
