// Shared rooms for tests: one place that holds them, and a `mini.collab` for each person. It keeps the rules the real ones keep:
// who wrote is stamped here, entries have a size limit, a write made offline waits, and a room belongs to one workspace.
import type { CopyRoom } from "../src/shelf/copy";

export interface Who { id: string; name: string }
interface Stored { value: unknown; seq: number; by: string; at: number }
type Check = (id: string, value: unknown) => string | null;
export const err = (collabCode: string) => Object.assign(new Error(collabCode), { collabCode, code: "x" });

export class FakeRooms {
  /** By workspace key and room name. */
  readonly rooms = new Map<string, Map<string, Stored>>();
  readonly opened: string[] = [];
  seq = 0;
  clock = 1_800_000_000_000;
  roomBytes = 4 * 1024 * 1024;
  private clients = new Set<FakeClient>();

  room(key: string, name: string): Map<string, Stored> {
    const at = `${key}/${name}`;
    let room = this.rooms.get(at);
    if (!room) { room = new Map(); this.rooms.set(at, room); }
    return room;
  }
  names(key = "ws1"): string[] { return [...this.rooms].filter(([at, room]) => at.startsWith(`${key}/`) && room.size).map(([at]) => at.slice(key.length + 1)).sort(); }
  /** A write as the server takes it: from anyone, with anything in it. */
  put(key: string, name: string, id: string, value: unknown, by: string): number {
    const room = this.room(key, name);
    if (JSON.stringify(value).length > 32 * 1024) throw err("collab_too_large");
    if ([...room].reduce((sum, [k, e]) => sum + (k === id ? 0 : JSON.stringify(e.value).length), JSON.stringify(value).length) > this.roomBytes) throw err("collab_too_large");
    room.set(id, { value: structuredClone(value), seq: ++this.seq, by, at: this.clock });
    this.tell(key, name);
    return this.seq;
  }
  drop(key: string, name: string, id: string) { this.room(key, name).delete(id); this.tell(key, name); return ++this.seq; }
  tell(key: string, name: string) { for (const client of this.clients) client.heard(key, name); }
  client(me: Who, scope: Partial<FakeScope> = {}) { const client = new FakeClient(this, me, scope); this.clients.add(client); return client; }
}

export interface FakeScope { kind: "personal" | "workspace" | "project"; key: string; label: { workspace: string; project?: string }; role: string; capabilities: { canRead: boolean; canWrite: boolean; canArrange: boolean }; self?: Who }
type Live = CopyRoom & { name: string; fire: (type: string) => void };

export class FakeClient {
  online = true;
  readonly open = new Set<Live>();
  private scopeNow: FakeScope;
  private scopeSubs = new Set<(s: FakeScope) => void>();
  constructor(readonly server: FakeRooms, readonly me: Who, scope: Partial<FakeScope>) {
    this.scopeNow = { kind: "workspace", key: "ws1", label: { workspace: "Acme" }, role: "member", capabilities: { canRead: true, canWrite: true, canArrange: true }, self: me, ...scope };
  }
  heard(key: string, name: string) { if (this.online) for (const room of this.open) if (room.scope.key === key && room.name === name) room.fire("change"); }
  setOnline(online: boolean) { this.online = online; for (const room of this.open) { room.fire("status"); room.fire("change"); } }
  setScope(next: Partial<FakeScope>) {
    this.scopeNow = { ...this.scopeNow, ...next };
    for (const room of [...this.open]) if (room.scope.key !== this.scopeNow.key) room.close(); else room.fire("access");
    for (const cb of [...this.scopeSubs]) cb(this.scopeNow);
  }

  readonly collab = {
    scope: () => this.scopeNow,
    onScope: (cb: (s: FakeScope) => void) => { this.scopeSubs.add(cb); return () => { this.scopeSubs.delete(cb); }; },
    room: async (name: string, { validate }: { validate: Check }) => this.join(name, validate),
  };

  private join(name: string, validate: Check): Live {
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name)) throw new Error(`bad room name ${name}`);
    const { server, me } = this, client = this, key = this.scopeNow.key, scope = this.scopeNow;
    server.opened.push(name);
    const subs = new Map<string, Set<() => void>>();
    /** Offline writes: they show here and wait. */
    const waiting = new Map<string, unknown>();
    let closed = false, frozen: Map<string, Stored> | undefined;
    const store = () => {
      if (client.online) { frozen = undefined; return server.room(key, name); }
      frozen ??= new Map(server.room(key, name));
      return frozen;
    };
    const entries = () => {
      const out = new Map<string, { id: string; value: unknown; by: string; at: number; seq: number; pending?: true }>();
      for (const [id, e] of store()) if (validate(id, e.value) === null) out.set(id, { id, ...e });
      for (const [id, value] of waiting) if (value === undefined) out.delete(id); else out.set(id, { id, value, by: me.id, at: server.clock, seq: 0.5, pending: true });
      return [...out.values()];
    };
    const write = (op: { op: "set" | "del"; id: string; value?: unknown }): number | undefined => {
      if (closed) throw err("collab_closed");
      if (room.readOnly) throw err("collab_forbidden");
      if (op.op === "set" && validate(op.id, op.value) !== null) throw err("collab_invalid");
      if (!client.online) { waiting.set(op.id, op.op === "set" ? op.value : undefined); return undefined; }
      return op.op === "set" ? server.put(key, name, op.id, op.value, me.id) : server.drop(key, name, op.id);
    };
    const room = {
      name, scope,
      get status() { return closed ? "closed" : client.online ? "live" : "offline"; },
      get readOnly() { return !client.scopeNow.capabilities.canWrite; },
      entries, get: (id: string) => entries().find((e) => e.id === id), arrangement: () => ({}), presence: () => [],
      async update(id: string, value: unknown) { write({ op: "set", id, value }); room.fire("change"); },
      async remove(id: string) { write({ op: "del", id }); room.fire("change"); },
      async batch(ops: { op: "set" | "del"; id: string; value?: unknown }[], o?: { onApplied?: (i: number, seq: number) => void }) {
        if (ops.length > 50) throw err("collab_invalid");
        ops.forEach((op, i) => { const seq = write(op); if (seq !== undefined) o?.onApplied?.(i, seq); });
        room.fire("change");
      },
      async writeNow(op: { op: "set" | "del"; id: string; value?: unknown; ifSeq: number }) {
        if (!client.online) throw err("collab_offline");
        if (server.room(key, name).get(op.id)?.seq !== op.ifSeq) throw err("collab_conflict");
        return write(op) as number;
      },
      subscribe(type: string, cb: () => void) { const set = subs.get(type) ?? new Set(); subs.set(type, set); set.add(cb); return () => { set.delete(cb); }; },
      fire(type: string) { if (type === "status" && client.online && waiting.size) { for (const [id, value] of [...waiting]) { waiting.delete(id); write({ op: value === undefined ? "del" : "set", id, value }); } } for (const cb of [...(subs.get(type) ?? [])]) cb(); },
      close() { if (closed) return; closed = true; client.open.delete(room as unknown as Live); for (const cb of [...(subs.get("status") ?? [])]) cb(); },
    };
    this.open.add(room as unknown as Live);
    return room as unknown as Live;
  }
}
