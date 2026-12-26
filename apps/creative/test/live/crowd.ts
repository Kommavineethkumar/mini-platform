// A pretend portal for several people at once: every person opens a *real* collab room (the SDK's own
// `createCollabRoom`, with its pending writes, offline queue, presence and expiry), and this relay passes writes and
// heartbeats between them the way the portal does. Tests use it to play out a live session with several people:
// joining late, writing at the same moment, dropping off the network and coming back, leaving for good.
//
// What it keeps, per room name: the ordered log of applied writes (each numbered like the portal's `seq`) and the last
// heartbeat of every connection, so someone who joins late sees who is already here at once, as they would in Mini.
//
// A connection can be cut (`drop`): from then on it hears nothing, its writes wait in its own queue, and its heartbeats
// stop reaching anyone, so the others see it leave only once its silence runs out (`peerSilenceMs`), as in real life.
// `restore` sends what waited, in order, then tells the room it is live again and has it read the room afresh.
import { createCollabRoom, type CollabDriver, type CollabDriverContext, type CollabDriverEvent, type CollabHost, type CollabRoom, type CollabSendResult, type CollabRoomOptions } from "@mini/sdk";
import { capabilitiesFor, collabScopeKey, type CollabScope, type WireOp, type WirePresence } from "@mini/types";

export interface Who { id: string; name: string }

const copy = <V>(v: V): V => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

/** The team project everyone in a crowd shares. Only `self` differs from person to person. */
export function crowdScope(self: Who): CollabScope {
  const ids = { account: "acc_1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1" };
  return {
    kind: "project", key: collabScopeKey("project", ids), ...ids,
    label: { workspace: "Design", project: "Offsite", org: "Acme" },
    role: "member", capabilities: capabilitiesFor("member", "project"), self,
  };
}

/** One window's connection to the relay. */
interface Line {
  session: string; who: Who; room: string;
  up: boolean;
  /** Writes made while cut off, with the exact op objects the room is holding as pending. */
  waiting: WireOp[];
  deliver(m: CollabDriverEvent): void;
}

interface Row { value?: unknown; seq: number; tomb?: true }
interface Served { head: number; log: WireOp[]; rows: Map<string, Row>; lines: Set<Line>; beats: Map<string, WirePresence> }

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Two edits of one line of text, unless they touch the same lines. As the portal does it (collab_merge.rs `text`). */
function mergeLines(base: string, mine: string, theirs: string): string | null {
  const lines = base.split("\n");
  const edit = (next: string): [number, number, string[]] => {
    const n = next.split("\n");
    let start = 0, end = lines.length, finish = n.length;
    while (start < end && start < finish && lines[start] === n[start]) start++;
    while (end > start && finish > start && lines[end - 1] === n[finish - 1]) { end--; finish--; }
    return [start, end, n.slice(start, finish)];
  };
  const a = edit(mine), b = edit(theirs);
  if ((a[1] > b[0] && b[1] > a[0]) || a[0] === b[0]) return null;
  const out = [...lines];
  for (const [start, end, next] of [a, b].sort((x, y) => y[0] - x[0])) out.splice(start, end - start, ...next);
  return out.join("\n");
}

/** The portal's three-way merge of an edit made from `base` onto what the row holds now (collab_merge.rs `merge`). */
export function portalMerge(base: unknown, mine: unknown, theirs: unknown): unknown | undefined {
  if (same(mine, theirs) || same(theirs, base)) return mine;
  if (same(mine, base)) return theirs;
  if (typeof base === "string" && typeof mine === "string" && typeof theirs === "string") return mergeLines(base, mine, theirs) ?? undefined;
  if (!isObject(base) || !isObject(mine) || !isObject(theirs)) return undefined;
  const out: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    const v = portalMerge(base[key] ?? null, mine[key] ?? null, theirs[key] ?? null);
    if (v === undefined) return undefined;
    out[key] = v;
  }
  return out;
}

export interface Crowd {
  /** Open the room `name` as `who`, one window. `options` are passed to the SDK room as they are (validate, presenceMs). */
  open<T, A = unknown>(who: Who, name: string, options?: CollabRoomOptions<T>): Promise<CollabRoom<T, A>>;
  /** A host for `mini.collab` mocks: rooms opened through it belong to `who`. */
  host(who: Who): CollabHost;
  /** The SDK driver for rooms opened through `host(who)`: pass as the room's `driver`. */
  driverFor(who: Who): (ctx: CollabDriverContext) => CollabDriver;
  /** Cut `who`'s network (every window of theirs). Nothing reaches them and nothing of theirs gets out. */
  drop(who: Who): void;
  /** Bring `who` back: what they wrote meanwhile goes out in order, then their rooms read the room afresh. */
  restore(who: Who): Promise<void>;
  /** Every write the relay applied to `room`, in order. */
  log(room: string): WireOp[];
  /** How many connections are open on `room`. */
  openLines(room: string): number;
}

export function crowd(): Crowd {
  const rooms = new Map<string, Served>();
  const served = (name: string): Served => {
    const known = rooms.get(name);
    if (known) return known;
    const s: Served = { head: 0, log: [], rows: new Map(), lines: new Set(), beats: new Map() };
    rooms.set(name, s);
    return s;
  };
  const linesOf = (who: Who) => [...rooms.values()].flatMap((s) => [...s.lines].filter((l) => l.who.id === who.id));

  /**
   * Apply the ops as the portal does: a write that names the row it read (`ifSeq`) or the value it started from (`base`)
   * is merged with what changed since, or refused as a conflict. The applied ones are numbered, kept and handed to
   * everyone else who is connected.
   */
  function apply(s: Served, from: Line, ops: WireOp[]): CollabSendResult {
    const result: CollabSendResult = { head: s.head, applied: [], rejected: [] };
    const out: WireOp[] = [];
    ops.forEach((op, i) => {
      if (op.op === "arr") {
        const done = { ...copy(op), seq: ++s.head, by: from.who.id } as WireOp;
        out.push(done);
        result.applied.push({ i, seq: done.seq as number });
        return;
      }
      const row = s.rows.get(op.id);
      const live = row && !row.tomb ? row : undefined;
      let value = op.op === "set" ? copy(op.value) : undefined;
      const base = op.op === "set" && "base" in op ? (op as { base?: unknown }).base : undefined;
      const seqChanged = op.ifSeq !== undefined && op.ifSeq !== (live?.seq ?? 0);
      const baseChanged = base !== undefined && !same(live?.value, base);
      let merged = false;
      if (seqChanged || baseChanged) {
        const m = base !== undefined && live ? portalMerge(base, value, live.value) : undefined;
        if (m === undefined) {
          result.rejected.push({ i, code: "conflict", ...(row ? { current: row.tomb ? { tomb: true, seq: row.seq } : { value: copy(row.value), seq: row.seq, by: "someone", at: Date.now() } } : {}) });
          return;
        }
        value = m;
        merged = true;
      }
      const seq = ++s.head;
      s.rows.set(op.id, op.op === "set" ? { value: copy(value), seq } : { tomb: true, seq });
      const stamp = { seq, by: from.who.id, at: Date.now() };
      const done = (op.op === "set" ? { op: "set", id: op.id, value: copy(value), ...stamp } : { op: "del", id: op.id, ...stamp }) as WireOp;
      out.push(done);
      result.applied.push({ i, seq, at: stamp.at, ...(merged ? { value: copy(value) } : {}) });
    });
    s.log.push(...out);
    result.head = s.head;
    if (out.length) for (const l of s.lines) if (l !== from && l.up) l.deliver({ k: "ops", head: s.head, session: from.session, ops: copy(out), origin: "remote" });
    return result;
  }

  const driverFor = (who: Who) => (ctx: CollabDriverContext): CollabDriver => {
    const s = served(ctx.room);
    const listeners = new Set<(m: CollabDriverEvent) => void>();
    const line: Line = {
      session: ctx.session, who, room: ctx.room, up: true, waiting: [],
      deliver: (m) => { for (const cb of [...listeners]) cb(m); },
    };
    s.lines.add(line);
    return {
      async load() {
        if (!line.up) return { head: 0, offline: true, queued: line.waiting };
        return { ops: copy(s.log), head: s.head };
      },
      async send(ops) {
        if (!line.up) {
          line.waiting.push(...ops);
          return { head: s.head, applied: [], rejected: [], queued: true };
        }
        return apply(s, line, ops);
      },
      presence(p) {
        if (!line.up) return;
        s.beats.set(line.session, copy(p));
        for (const l of s.lines) if (l !== line && l.up) l.deliver({ k: "presence", peer: copy(p) });
      },
      listen(cb) {
        listeners.add(cb);
        // Someone joining late sees at once who is already here, from their last heartbeats.
        if (line.up) for (const [session, beat] of s.beats) if (session !== line.session) cb({ k: "presence", peer: copy(beat) });
        return () => { listeners.delete(cb); };
      },
      close() {
        s.lines.delete(line);
        s.beats.delete(line.session);
        // Closing a window says goodbye, so the others see the person leave at once (a cut cable does not).
        if (line.up) for (const l of s.lines) if (l.up) l.deliver({ k: "bye", session: line.session });
      },
    };
  };

  const hosts = new Map<string, CollabHost>();
  function host(who: Who): CollabHost {
    const known = hosts.get(who.id);
    if (known) return known;
    const scope = crowdScope(who);
    const store = new Map<string, unknown>();
    const h: CollabHost = {
      kv: {
        async get(key) { return copy(store.get(key)) as never; },
        async set(key, value) { store.set(key, copy(value)); },
        async delete(key) { store.delete(key); },
        async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
      },
      scope: () => scope,
      workspace: () => scope.workspaceId,
      onScope: () => () => {},
    };
    hosts.set(who.id, h);
    return h;
  }

  return {
    async open<T, A = unknown>(who: Who, name: string, options: CollabRoomOptions<T> = {}) {
      return createCollabRoom<T, A>(host(who), name, { ...options, driver: driverFor(who) });
    },
    host,
    driverFor,
    drop(who) {
      for (const l of linesOf(who)) {
        if (!l.up) continue;
        l.up = false;
        l.deliver({ k: "status", status: "offline" });
      }
    },
    async restore(who) {
      for (const l of linesOf(who)) {
        if (l.up) continue;
        const s = served(l.room);
        l.up = true;
        const ops = l.waiting.splice(0);
        if (ops.length) l.deliver({ k: "flushed", ops, result: apply(s, l, ops) });
        l.deliver({ k: "status", status: "live" });
        l.deliver({ k: "resync" });
        // The heartbeats of everyone still here reach the window that came back.
        for (const [session, beat] of s.beats) if (session !== l.session) l.deliver({ k: "presence", peer: copy(beat) });
      }
      await Promise.resolve();
    },
    log: (room) => copy(served(room).log),
    openLines: (room) => served(room).lines.size,
  };
}
