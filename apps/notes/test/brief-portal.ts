// A stand-in for the portal's collab routes, for the project-brief tests. It keeps the rules the brief relies on, as
// `crates/mini-portal/src/service/collab.rs` implements them:
//   - every write is compare-and-set on `ifSeq` (0: "there is no live entry");
//   - a stale `set` that carries `base` is merged field by field, and a text field line by line, when the two sides
//     changed different lines; otherwise it is refused with code "conflict" and the current entry;
//   - a person whose role cannot write (or arrange) is refused with code "forbidden", checked when the write ARRIVES,
//     so a write queued offline by someone whose access was revoked meanwhile is refused on reconnect.
// Each person gets a `user(...)` with their own role and an on/offline switch. Offline sends wait in a queue and come
// back as a `flushed` event on reconnect, like the SDK's team driver.
import { createCollabRoom, type CollabDriver, type CollabDriverContext, type CollabDriverEvent, type CollabHost, type CollabSendResult } from "@mini/sdk";
import { capabilitiesFor, collabScopeKey, type CollabRole, type CollabScope, type WireOp, type WirePresence } from "@mini/types";
import type { BriefArrangement, BriefRoom, Section } from "../src/brief";
import { BRIEF_ROOM } from "../src/brief";

const copy = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
type Row = { value: unknown; seq: number; by: string; at: number; tomb: boolean };

/** One hunk per side: the changed line range of `base`, found by trimming the common prefix and suffix. */
function hunk(base: string[], next: string[]) {
  let start = 0;
  while (start < base.length && start < next.length && base[start] === next[start]) start++;
  let end = base.length, endN = next.length;
  while (end > start && endN > start && base[end - 1] === next[endN - 1]) { end--; endN--; }
  return { start, end, lines: next.slice(start, endN) };
}
export function mergeText(base: string, mine: string, theirs: string): string | null {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  const b = base.split("\n");
  const m = hunk(b, mine.split("\n")), t = hunk(b, theirs.split("\n"));
  // Overlapping or touching changes are a conflict: never merged by guesswork.
  if (!(m.end < t.start || t.end < m.start)) return null;
  const [first, second] = m.start < t.start ? [m, t] : [t, m];
  return [...b.slice(0, first.start), ...first.lines, ...b.slice(first.end, second.start), ...second.lines, ...b.slice(second.end)].join("\n");
}
function mergeValue(base: unknown, mine: unknown, theirs: unknown): unknown | null {
  const rec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  if (!rec(base) || !rec(mine) || !rec(theirs)) return null;
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    const [b, m, t] = [base[k], mine[k], theirs[k]];
    const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
    if (same(m, t) || same(t, b)) out[k] = m;
    else if (same(m, b)) out[k] = t;
    else if (typeof b === "string" && typeof m === "string" && typeof t === "string") {
      const text = mergeText(b, m, t);
      if (text === null) return null;
      out[k] = text;
    } else return null;
  }
  return out;
}

export const projectScope = (role: CollabRole, self: { id: string; name: string }): CollabScope => {
  const ids = { account: "acc_1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_brief" };
  return { kind: "project", key: collabScopeKey("project", ids), ...ids, label: { workspace: "Design", project: "Launch", org: "Acme" }, role, capabilities: capabilitiesFor(role, "project"), self };
};

export function briefPortal() {
  let head = 0;
  const entries = new Map<string, Row>();
  const arrangement = new Map<string, Row>();
  const log: WireOp[] = [];
  const members = new Set<{ session: string; online: () => boolean; deliver: (m: CollabDriverEvent) => void }>();
  const broadcast = (from: string, m: CollabDriverEvent) => { for (const x of members) if (x.session !== from && x.online()) x.deliver(copy(m)); };

  /** The portal's `POST …/ops`: decides each op against the role the person has NOW. */
  function apply(user: { id: string; role: () => CollabRole }, session: string, ops: WireOp[]): CollabSendResult {
    const caps = capabilitiesFor(user.role(), "project");
    const res: CollabSendResult = { head, applied: [], rejected: [] };
    const numbered: WireOp[] = [];
    ops.forEach((op, i) => {
      if (op.op === "arr" ? !caps.canArrange : !caps.canWrite) { res.rejected.push({ i, code: "forbidden" }); return; }
      const now = Date.now();
      if (op.op === "arr") {
        const seq = ++head;
        arrangement.set(op.key, { value: copy(op.value), seq, by: user.id, at: now, tomb: op.value === null });
        res.applied.push({ i, seq });
        numbered.push({ op: "arr", key: op.key, value: copy(op.value), seq, by: user.id });
        return;
      }
      const cur = entries.get(op.id);
      const live = cur && !cur.tomb ? cur.seq : 0;
      let value = op.op === "set" ? copy(op.value) : null;
      let merged = false;
      if (op.ifSeq !== undefined && op.ifSeq !== live) {
        const m = op.op === "set" && op.base !== undefined && cur && !cur.tomb ? mergeValue(op.base, op.value, cur.value) : null;
        if (m === null) {
          res.rejected.push({ i, code: "conflict", ...(cur ? { current: cur.tomb ? { tomb: true, seq: cur.seq, by: cur.by, at: cur.at } : { value: copy(cur.value), seq: cur.seq, by: cur.by, at: cur.at } } : {}) });
          return;
        }
        value = m;
        merged = JSON.stringify(m) !== JSON.stringify(op.op === "set" ? op.value : null);
      }
      const seq = ++head;
      entries.set(op.id, { value, seq, by: user.id, at: now, tomb: op.op === "del" });
      res.applied.push({ i, seq, ...(merged ? { value: copy(value) } : {}) });
      numbered.push(op.op === "del" ? { op: "del", id: op.id, seq, by: user.id, at: now } : { op: "set", id: op.id, value: copy(value), seq, by: user.id, at: now });
    });
    res.head = head;
    log.push(...numbered);
    if (numbered.length) broadcast(session, { k: "ops", head, session, ops: numbered, origin: "remote" });
    return res;
  }

  /** One person on one device: a role the test can change, a network the test can cut, and their own brief room. */
  function user(id: string, name: string, initialRole: CollabRole) {
    let role = initialRole;
    let online = true;
    let scope = projectScope(role, { id, name });
    const scopeSubs = new Set<(s: CollabScope) => void>();
    const kvStore = new Map<string, unknown>();
    const kv = {
      async get(k: string) { return copy(kvStore.get(k)); },
      async set(k: string, v: unknown) { kvStore.set(k, copy(v)); },
      async delete(k: string) { kvStore.delete(k); },
      async list(prefix = "") { return [...kvStore.keys()].filter((k) => k.startsWith(prefix)); },
    };
    let nextSend: Promise<void> | undefined;
    type FakeDriver = CollabDriver & { flush(): Promise<void>; cut(): void };
    let driver: FakeDriver | undefined;

    const makeDriver = (ctx: CollabDriverContext): FakeDriver => {
      const listeners = new Set<(m: CollabDriverEvent) => void>();
      const me = { session: ctx.session, online: () => online, deliver: (m: CollabDriverEvent) => [...listeners].forEach((cb) => cb(m)) };
      members.add(me);
      // Like the SDK's team driver: the queue holds the room's own op objects (that is how the room knows a flushed op
      // as its own), keeps order, and a later write to the same key replaces the earlier queued one.
      const queue: WireOp[] = [];
      const keyOf = (o: WireOp) => (o.op === "arr" ? `a:${o.key}` : `e:${o.id}`);
      return {
        async load() { return { ops: copy(log), head }; },
        async send(ops) {
          const gate = nextSend; nextSend = undefined;
          if (gate) await gate;
          if (!online || queue.length) {
            for (const op of ops) { const at = queue.findIndex((o) => keyOf(o) === keyOf(op)); if (at >= 0) queue.splice(at, 1); queue.push(op); }
            return { head, applied: [], rejected: [], queued: true };
          }
          return apply({ id, role: () => role }, ctx.session, ops);
        },
        presence(p: WirePresence) { if (online) broadcast(ctx.session, { k: "presence", peer: p }); },
        listen(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
        close() { members.delete(me); },
        cut() { me.deliver({ k: "status", status: "offline" }); },
        async flush() {
          while (queue.length) {
            const part = queue.splice(0, queue.length);
            const result = apply({ id, role: () => role }, ctx.session, part);
            me.deliver({ k: "flushed", ops: part, result });
          }
          me.deliver({ k: "status", status: "live" });
          me.deliver({ k: "resync" });
        },
      };
    };

    const host: CollabHost = {
      kv: kv as unknown as CollabHost["kv"],
      scope: () => scope,
      onScope(cb) { scopeSubs.add(cb); return () => { scopeSubs.delete(cb); }; },
      workspace: () => "ws_1",
      appId: () => "dev.mini.notes",
    };
    return {
      id, kv,
      holdNextSend(gate: Promise<void>) { nextSend = gate; },
      async open(): Promise<BriefRoom> {
        return createCollabRoom<Section, BriefArrangement>(host, BRIEF_ROOM, { driver: (ctx) => (driver = makeDriver(ctx)) }) as unknown as Promise<BriefRoom>;
      },
      offline() { online = false; driver?.cut(); },
      async online() { online = true; await driver?.flush(); },
      /** The org changes this person's role: the portal enforces it at once, the app hears it through the host. */
      setRole(next: CollabRole) { role = next; scope = projectScope(next, { id, name }); [...scopeSubs].forEach((cb) => cb(scope)); },
    };
  }

  return { user, log, entry: (id: string) => copy(entries.get(id)), arrangement: (key: string) => copy(arrangement.get(key)) };
}
