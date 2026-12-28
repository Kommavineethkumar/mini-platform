// A team in memory: rooms that several people write to, each under their own name, with Portal's checks left to the real test.
import type { MiniCollab } from "@mini/sdk";
import type { CollabEntry, CollabScope } from "@mini/types";
import { vi } from "vitest";

type Change = { op: "set"; id: string; value: unknown; base?: unknown; ifSeq?: number } | { op: "del"; id: string };
interface Peer { id: string; name: string; role: string; session: string; hue: number; at: number; live?: Record<string, unknown> }
interface Options { presenceMs?: number; validate?: (id: string, v: unknown) => string | null }

export function fakeTeam() {
  const rooms = new Map<string, Map<string, CollabEntry<unknown>>>(), hear = new Map<string, Set<() => void>>();
  const here = new Map<string, Map<object, Peer>>(), hearHere = new Map<string, Set<() => void>>();
  const tell = (room: string) => { for (const f of [...hearHere.get(room) ?? []]) f(); };
  // A little while ago, one second for each change.
  let at = Date.now() - 30 * 60_000;
  const of = (name: string) => { const r = rooms.get(name) ?? new Map<string, CollabEntry<unknown>>(); rooms.set(name, r); return r; };
  /** Who may write now, where that changed since they opened a room. */
  const may = new Map<string, boolean>();
  const state = { status: "live", refuse: undefined as string | undefined, /** The connection went a moment ago: a change waits on the device. */ waits: false };
  /** Portal's merge, for the fields of a record: what was not changed since `base` stays as the team has it. */
  const merged = (v: unknown, base: unknown, now: unknown) => {
    if (!base || !now) return v;
    const b = base as Record<string, unknown>, theirs = Object.entries(now), mine = Object.entries(v as object).filter(([k, x]) => JSON.stringify(x) !== JSON.stringify(b[k]));
    return Object.fromEntries([...theirs.filter(([k]) => !(k in b) || k in (v as object)), ...mine]);
  };
  /** An entry written past Builder, as a changed copy of it could. */
  const put = (room: string, id: string, by: string, value: unknown) => { at += 1000; of(room).set(id, { id, value: structuredClone(value), by, seq: at, at }); for (const f of hear.get(room) ?? []) f(); };
  const person = (id: string, name: string, over: Partial<CollabScope> = {}, canWrite = true) => {
    const scope = {
      kind: "project", key: "j:a/o/w/p", workspaceId: "w", projectId: "p", label: { workspace: "Home", project: "Garden" }, role: "member",
      capabilities: { canRead: true, canWrite, canArrange: true, isPersonal: false }, self: { id, name }, ...over,
    } as CollabScope;
    const open = vi.fn(async (room: string, o: Options = {}) => {
      const batch = vi.fn(async (ops: Change[]) => {
        if (state.refuse) throw Object.assign(new Error("raw"), { code: "x", collabCode: state.refuse });
        for (const op of ops) {
          if (op.op === "del") of(room).delete(op.id);
          else if (op.ifSeq !== undefined && op.ifSeq !== (of(room).get(op.id)?.seq ?? 0)) throw Object.assign(new Error("raw"), { code: "x", collabCode: "collab_conflict" });
          else { const no = o.validate?.(op.id, op.value); if (no) throw Object.assign(new Error(no), { code: "x", collabCode: "collab_invalid" }); at += 1000; of(room).set(op.id, { id: op.id, value: structuredClone(merged(op.value, op.base, of(room).get(op.id)?.value)), by: id, seq: at, at, ...(state.waits ? { pending: true } : {}) }); }
        }
        for (const f of hear.get(room) ?? []) f();
      });
      const seen = (e: CollabEntry<unknown> | undefined) => (e && !o.validate?.(e.id, e.value) ? e : undefined);
      const me = {}, around = here.get(room) ?? new Map<object, Peer>();
      here.set(room, around);
      const say = (live?: Record<string, unknown> | null) => { around.set(me, { id, name, role: "member", session: `s${around.size}`, hue: id.charCodeAt(id.length - 1) % 8, at, ...(live ? { live: structuredClone(live) } : {}) }); tell(room); };
      if (o.presenceMs !== 0) say();
      return {
        freshPresence: () => [...around].filter(([k]) => k !== me).map(([, p]) => p), setPresence: (p: { live?: Record<string, unknown> | null }) => say(p.live),
        get capabilities() { return { canWrite: may.get(id) ?? canWrite }; }, get status() { return state.status; }, batch, entries: () => [...of(room).values()].filter(seen), get: (key: string) => seen(of(room).get(key)),
        update: (key: string, value: unknown, o?: { base?: unknown; ifSeq?: number }) => batch([{ op: "set", id: key, value, ...o }]), remove: (key: string) => batch([{ op: "del", id: key }]),
        subscribe: (type: string, f: () => void) => { if (type !== "change" && type !== "presence") return () => {}; const all = type === "change" ? hear : hearHere, s = all.get(room) ?? new Set<() => void>(); all.set(room, s); s.add(f); return () => { s.delete(f); }; }, close: vi.fn(() => { around.delete(me); tell(room); }),
      };
    });
    return { scope: () => scope, room: open } as unknown as Pick<MiniCollab, "scope" | "room"> & { room: typeof open };
  };
  /** Someone becomes a viewer, or a member again, while their rooms are open. */
  const become = (id: string, writes: boolean) => { may.set(id, writes); for (const all of hear.values()) for (const f of [...all]) f(); };
  return { rooms, state, put, person, of, become };
}
