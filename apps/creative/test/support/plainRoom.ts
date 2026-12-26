// A shared room of any kind in memory, as the SDK gives it: its own validation at the door, and a `change` for everyone who listens.
import type { Person } from "../../src/model";
import type { Validate } from "../../src/rooms";

type Cb = (e: unknown) => void;
type Op = { op: "set"; id: string; value: unknown } | { op: "del"; id: string };

export function plainRoom(validate: Validate, first: { id: string; value: unknown }[] = [], o: { self?: Person; kind?: string; name?: string; readOnly?: boolean; key?: string } = {}) {
  const held = new Map(first.map((e) => [e.id, e.value])), subs = new Set<{ type: string; cb: Cb }>();
  const list = () => [...held].map(([id, value]) => ({ id, value, seq: 1 }));
  let now = list();
  const gate: { fail?: Error } = {};
  const write = async (ops: Op[]) => {
    if (gate.fail) throw gate.fail;
    if (o.readOnly) throw new Error("Your role cannot change this.");
    for (const x of ops) if (x.op === "set") { const why = validate(x.id, x.value); if (why) throw new Error(why); }
    for (const x of ops) if (x.op === "set") held.set(x.id, x.value); else held.delete(x.id);
    now = list();
    for (const s of [...subs]) if (s.type === "change") s.cb({});
  };
  const room = {
    scope: { kind: o.kind ?? "workspace", key: o.key ?? "team", label: { workspace: o.name ?? "Studio" }, self: o.self, role: o.readOnly ? "viewer" : "member", capabilities: { canRead: true, canWrite: !o.readOnly, canArrange: !o.readOnly, isPersonal: o.kind === "personal" } }, status: "live", readOnly: o.readOnly ?? false, capabilities: { canRead: true, canWrite: !o.readOnly },
    entries: () => now, get: (id: string) => now.find((e) => e.id === id), arrangement: () => ({}), presence: () => [], setPresence: () => {}, close: () => {},
    subscribe: (type: string, cb: Cb) => { const s = { type, cb }; subs.add(s); return () => { subs.delete(s); }; },
    update: async (id: string, value: unknown) => { await write([{ op: "set", id, value }]); return now.find((e) => e.id === id); },
    patch: async (id: string, fields: object) => { await write([{ op: "set", id, value: { ...(held.get(id) as object), ...fields } }]); },
    remove: (id: string) => write([{ op: "del", id }]), batch: (ops: Op[]) => write(ops),
  };
  return { room, gate, ids: () => [...held.keys()], value: (id: string) => held.get(id) };
}
