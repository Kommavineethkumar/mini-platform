// A session's room shared by several people in one test: one set of entries, and for each person the room as the SDK gives it to
// them, with the app's own validation at the door, conflicts on a changed base, and a `change` for everyone.
import { validItem, type Entry, type Item, type Person } from "../../src/model";

type Cb = (e: unknown) => void;
type Op = { op: "set"; id: string; value: Item; ifSeq?: number } | { op: "del"; id: string; ifSeq?: number };

export function sharedRoom(first: Entry<Item>[] = [], key = "k", arrangement: Record<string, unknown> = {}) {
  const held = new Map<string, { value: Item; seq: number; at: number }>();
  const subs = new Set<{ type: string; cb: Cb }>();
  let seq = 0;
  for (const e of first) held.set(e.id, { value: e.value, seq: ++seq, at: Date.now() });
  const list = () => [...held].map(([id, h]) => ({ id, ...h }));
  let now = list();
  const changed = () => { now = list(); for (const s of [...subs]) if (s.type === "change") s.cb({}); };
  /** Set by a test: the next writes wait for it, or fail with it. */
  const gate: { wait?: Promise<void>; fail?: Error } = {};
  const write = async (ops: Op[]) => {
    await gate.wait;
    if (gate.fail) throw gate.fail;
    for (const o of ops) if (o.op === "set") { const why = validItem(o.id, o.value); if (why) throw new Error(why); }
    for (const o of ops) if (o.ifSeq !== undefined && o.ifSeq !== (held.get(o.id)?.seq ?? 0)) throw Object.assign(new Error("Someone else changed this a moment ago."), { collabCode: "collab_conflict" });
    for (const o of ops) if (o.op === "set") held.set(o.id, { value: o.value, seq: ++seq, at: Date.now() }); else held.delete(o.id);
    changed();
  };
  const as = (self: Person, readOnly = false) => ({
    scope: { kind: "workspace", key, label: { workspace: "Team" }, self, role: readOnly ? "viewer" : "member", capabilities: { canWrite: !readOnly, canArrange: !readOnly, canRead: true, isPersonal: false } }, status: "live", readOnly,
    capabilities: { canArrange: !readOnly, canRead: true, canWrite: !readOnly },
    entries: () => now, get: (id: string) => now.find((e) => e.id === id),
    arrangement: () => arrangement, arrange: async (patch: Record<string, unknown>) => { Object.assign(arrangement, patch); for (const s of [...subs]) if (s.type === "arrange") s.cb({}); }, presence: () => [], freshPresence: () => [], setPresence: () => {}, close: () => {},
    subscribe: (type: string, cb: Cb) => { const s = { type, cb }; subs.add(s); return () => { subs.delete(s); }; },
    update: async (id: string, value: Item, o: { ifSeq?: number } = {}) => { await write([{ op: "set", id, value, ...o }]); return now.find((e) => e.id === id); },
    remove: (id: string, o: { ifSeq?: number } = {}) => write([{ op: "del", id, ...o }]),
    batch: (ops: Op[]) => write(ops),
    patch: async (id: string, fields: Partial<Item>, base: Item) => {
      const is = held.get(id)?.value;
      if (!is || JSON.stringify(is) !== JSON.stringify(base)) throw new Error("Someone else changed this a moment ago.");
      await write([{ op: "set", id, value: { ...is, ...fields } as Item }]);
    },
  });
  return { as, gate, write, value: (id: string) => held.get(id)?.value, ids: () => [...held.keys()] };
}
