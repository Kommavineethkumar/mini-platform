import type { BridgeEnv } from "../src/bridge";
import { mergeFields } from "../src/collab";
import { createMini, type MiniEnv } from "../src/mini";
import { sameData } from "../src/protocol";

export const INIT = {
  hostUrl: "http://127.0.0.1:7410", token: "tok_0123456789abcdef", app: { id: "dev.test.app", version: "1.2.3" },
  view: { id: "main", instance: "i1", slot: "pane", params: { a: 1 } }, context: { workspace: "local:ws_1" }, theme: "dark", settings: { sort: "recent" },
};

/** A fake shell: the app's `window.parent` is one end of a MessageChannel. */
export function makeShell(opts: { autoInit?: boolean; init?: Record<string, unknown>; /** Ignore this many `hello` messages (a shell that is not listening yet). */ dropHellos?: number } = {}) {
  const ch = new MessageChannel();
  const fromApp: any[] = [];
  const listeners = new Set<(d: unknown, fromParent: boolean) => void>();
  const autoInit = opts.autoInit ?? true;
  let toDrop = opts.dropHellos ?? 0;
  ch.port2.onmessage = (e) => {
    fromApp.push(e.data);
    if (e.data?.type === "hello" && toDrop > 0) { toDrop--; return; }
    if (autoInit && e.data?.type === "hello") ch.port2.postMessage({ mini: 1, type: "init", ...INIT, ...opts.init });
  };
  ch.port1.onmessage = (e) => listeners.forEach((cb) => cb(e.data, true));
  const bridge: BridgeEnv = {
    parent: { postMessage: (m) => ch.port1.postMessage(m) },
    isTop: false,
    listen(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
  };
  return {
    bridge, fromApp,
    /** Shell → app. */
    send: (m: Record<string, unknown>) => ch.port2.postMessage({ mini: 1, ...m }),
    /** Something that is not the parent window talking to the app. */
    stranger: (m: unknown) => listeners.forEach((cb) => cb(m, false)),
    close: () => { ch.port1.close(); ch.port2.close(); },
  };
}

export type Call = { method: string; url: string; headers: Record<string, string>; body: any };
export function makeFetch(handler: (c: Call, init: RequestInit) => Response | Promise<Response> | { status?: number; json?: unknown }) {
  const calls: Call[] = [];
  const fetch = async (url: string, init: RequestInit = {}) => {
    const call: Call = { method: String(init.method ?? "GET"), url, headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const r = await handler(call, init);
    if (r instanceof Response) return r;
    return new Response(r.json === undefined ? null : JSON.stringify(r.json), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  };
  return { fetch, calls };
}

export const fakeRoot = () => { const classes = new Set<string>(); return { classes, dataset: {} as Record<string, string | undefined>, classList: { toggle: (c: string, on?: boolean) => { (on === undefined ? !classes.has(c) : on) ? classes.add(c) : classes.delete(c); } } }; };

export async function readyMini(fetchHandler: Parameters<typeof makeFetch>[0] = () => ({ json: {} }), extra: Partial<MiniEnv> = {}) {
  const shell = makeShell();
  const f = makeFetch(fetchHandler);
  const root = fakeRoot();
  const mini = createMini({ bridge: shell.bridge, fetch: f.fetch, root, ...extra });
  await mini.ready();
  return { mini, shell, ...f, root };
}

export const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

/** Minimal fake WebSocket for pty / events tests. */
export class FakeWS {
  static instances: FakeWS[] = [];
  binaryType = "blob"; readyState = 0; sent: unknown[] = [];
  onopen: (() => void) | null = null; onmessage: ((e: { data: unknown }) => void) | null = null; onclose: (() => void) | null = null; onerror: (() => void) | null = null;
  constructor(public url: string) { FakeWS.instances.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); }
  send(d: unknown) { this.sent.push(d); }
  close() { this.readyState = 3; this.onclose?.(); }
  serverSend(data: unknown) { this.onmessage?.({ data }); }
}

// ------------------------------------------------------------------ collab fakes (collab-*.test.ts)
import type { CollabScope, CollabRole, MiniEvent, WireOp, WirePresence } from "@mini/types";
import { capabilitiesFor, collabScopeKey, personalCollabScope } from "@mini/types";
import type { Kv } from "../src/caps";
import type { CollabDriver, CollabDriverContext, CollabDriverEvent, CollabHost, CollabSendResult } from "../src/collab";
import { MiniApiError } from "../src/errors";

const copy = <V>(v: V): V => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export const personalScope = (workspace = "local:ws_1"): CollabScope => personalCollabScope(workspace, { workspace: "My space" });
export function teamScope(role: CollabRole = "member", o: { project?: boolean; projectId?: string; self?: boolean } = {}): CollabScope {
  const kind = o.project === false ? "workspace" : "project";
  const ids = { account: "acc_1", orgId: "org_1", workspaceId: "ws_1", ...(kind === "project" ? { projectId: o.projectId ?? "prj_1" } : {}) };
  return {
    kind, key: collabScopeKey(kind, ids), ...ids, label: { workspace: "Design", ...(kind === "project" ? { project: "Design review" } : {}), org: "Acme" },
    role, capabilities: capabilitiesFor(role, kind), ...(o.self === false ? {} : { self: { id: "usr_me", name: "Me" } }),
  };
}

/** In-memory `mini.kv`. A guarded call whose `expectedWorkspace` is not `current` fails, as the host does. */
export function fakeKv(workspace = "local:ws_1") {
  const store = new Map<string, unknown>();
  const calls: { op: string; key: string; expectedWorkspace?: string }[] = [];
  const self = {
    store, calls, current: workspace,
    guard(op: string, key: string, expectedWorkspace?: string) {
      calls.push({ op, key, expectedWorkspace });
      if (expectedWorkspace !== undefined && expectedWorkspace !== self.current) throw new MiniApiError("conflict", `The workspace changed: expected ${expectedWorkspace}.`, 409);
    },
    async get(key: string, ws?: string) { self.guard("get", key, ws); return copy(store.get(key)) as any; },
    async set(key: string, value: unknown, ws?: string) { self.guard("set", key, ws); store.set(key, copy(value)); },
    async delete(key: string, ws?: string) { self.guard("delete", key, ws); store.delete(key); },
    async list(prefix = "", ws?: string) { self.guard("list", prefix, ws); return [...store.keys()].filter((k) => k.startsWith(prefix)); },
    async compareExchange(key: string, expected: unknown, replacement: unknown, ws?: string) {
      self.guard("compareExchange", key, ws);
      if (JSON.stringify(store.get(key)) !== JSON.stringify(expected)) return false;
      if (replacement === undefined) store.delete(key);
      else store.set(key, copy(replacement));
      return true;
    },
    keys: (prefix = "") => [...store.keys()].filter((k) => k.startsWith(prefix)).sort(),
  };
  return self as typeof self & Kv;
}

/** A `CollabHost` with every seam observable: bridge posts, host requests, the relay, host events, visibility. */
export function fakeCollabHost(scope: CollabScope, o: { kv?: ReturnType<typeof fakeKv>; request?: (method: string, path: string, body?: unknown) => Promise<unknown>; appId?: string } = {}) {
  let cur = scope;
  const kv = o.kv ?? fakeKv(scope.workspaceId);
  const scopeSubs = new Set<(s: CollabScope) => void>(), visSubs = new Set<(v: boolean) => void>();
  const localSubs = new Set<(m: { room: string; scopeKey: string; payload: unknown }) => void>();
  const hostSubs = new Map<string, Set<(e: MiniEvent) => void>>(), leaving = new Set<() => void>();
  const posts: { type: string; payload: any }[] = [];
  const requests: { method: string; path: string; body?: any }[] = [];
  const workspace = scope.workspaceId;
  const host: CollabHost = {
    kv, scope: () => cur, workspace: () => workspace, appId: () => o.appId ?? "dev.test.app",
    onScope(cb) { scopeSubs.add(cb); return () => { scopeSubs.delete(cb); }; },
    async request<R>(method: string, path: string, body?: unknown) {
      requests.push({ method, path, body });
      if (!o.request) throw new MiniApiError("not_found", "No collab routes on this host.", 404);
      return (await o.request(method, path, body)) as R;
    },
    post(type, payload) { posts.push({ type, payload: copy(payload) }); },
    onLocal(cb) { localSubs.add(cb); return () => { localSubs.delete(cb); }; },
    hostEvent(type, cb) { let s = hostSubs.get(type); if (!s) { s = new Set(); hostSubs.set(type, s); } s.add(cb); return () => { s!.delete(cb); }; },
    onVisibility(cb) { visSubs.add(cb); return () => { visSubs.delete(cb); }; },
    onLeaving(cb) { leaving.add(cb); return () => { leaving.delete(cb); }; },
  };
  return {
    host, kv, posts, requests,
    postsOf: (type: string) => posts.filter((p) => p.type === type),
    setScope(s: CollabScope) { cur = s; [...scopeSubs].forEach((cb) => cb(s)); },
    local(room: string, scopeKey: string, payload: unknown) { [...localSubs].forEach((cb) => cb({ room, scopeKey, payload })); },
    hostEmit(type: string, e: Record<string, unknown> = {}) { hostSubs.get(type)?.forEach((cb) => cb({ type, at: 1, ...e } as MiniEvent)); },
    setVisible(v: boolean) { [...visSubs].forEach((cb) => cb(v)); },
    /** The shell's "save now", about 300 ms before the page goes. */
    leave() { for (const cb of [...leaving]) cb(); },
  };
}

/** An in-memory driver that numbers ops like the portal. `push` delivers a driver event to the room. */
export function fakeCollabDriver(seed: Record<string, unknown> = {}) {
  const doc = { v: 1 as const, room: "", head: 0, entries: {} as Record<string, any>, arrangement: {} as Record<string, any> };
  for (const [id, value] of Object.entries(seed)) doc.entries[id] = { value, seq: ++doc.head, by: "usr_seed", at: 1 };
  const listeners = new Set<(m: CollabDriverEvent) => void>();
  const sends: WireOp[][] = [], presences: WirePresence[] = [];
  const state = { loads: 0, closed: false, gate: null as Promise<void> | null, fail: null as unknown, reject: null as null | ((op: WireOp) => { code: string; current?: unknown } | null), ctx: null as CollabDriverContext | null };
  const driver: CollabDriver = {
    async load() { state.loads++; return { doc: copy(doc), head: doc.head }; },
    async send(ops) {
      sends.push(copy(ops));
      if (state.gate) await state.gate;
      if (state.fail) throw state.fail;
      const res: CollabSendResult = { head: doc.head, applied: [], rejected: [] };
      ops.forEach((op, i) => {
        const rej = state.reject?.(op);
        if (rej) { res.rejected.push({ i, ...rej }); return; }
        const seq = ++doc.head;
        if (op.op === "arr") doc.arrangement[op.key] = op.value === null ? { tomb: true, seq, by: "srv" } : { value: copy(op.value), seq, by: "srv" };
        else doc.entries[op.id] = op.op === "set" ? { value: copy(op.value), seq, by: "srv", at: 1 } : { tomb: true, seq, by: "srv", at: 1 };
        res.applied.push({ i, seq });
      });
      res.head = doc.head;
      return res;
    },
    presence(p) { presences.push(copy(p)); },
    listen(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    close() { state.closed = true; },
  };
  return {
    driver, doc, sends, presences, state,
    factory: (ctx: CollabDriverContext) => { state.ctx = ctx; return driver; },
    get session() { return state.ctx!.session; },
    push(m: CollabDriverEvent) { [...listeners].forEach((cb) => cb(copy(m))); },
  };
}

/** One shared "server" for several rooms: numbers ops and broadcasts them to every other driver. */
export function fakeCollabRelay() {
  let head = 0;
  const members = new Set<{ session: string; deliver: (m: CollabDriverEvent) => void }>();
  const log: WireOp[] = [];
  return {
    log,
    driver: (ctx: CollabDriverContext): CollabDriver => {
      const listeners = new Set<(m: CollabDriverEvent) => void>();
      const me = { session: ctx.session, deliver: (m: CollabDriverEvent) => [...listeners].forEach((cb) => cb(copy(m))) };
      members.add(me);
      return {
        async load() { return { ops: copy(log), head }; },
        async send(ops) {
          const numbered = ops.map((op) => ({ ...copy(op), seq: ++head }) as WireOp);
          log.push(...numbered);
          for (const m of members) if (m !== me) m.deliver({ k: "ops", head, session: ctx.session, ops: numbered, origin: "remote" });
          return { head, applied: numbered.map((op, i) => ({ i, seq: op.seq! })), rejected: [] };
        },
        listen(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
        close() { members.delete(me); },
      };
    },
  };
}

/** The portal's collab routes behind `host.request`. `up = false` answers 404 (routes missing / portal unreachable). */
export function fakePortal() {
  let generation = 0;
  const p = {
    up: true, head: 0, clock: 1000, epoch: 1, roomGeneration: "initial", entries: {} as Record<string, any>, arrangement: {} as Record<string, any>,
    calls: [] as { method: string; path: string; body?: any }[],
    reject: null as null | ((op: any) => { code: string; current?: unknown } | null),
    /** Merge a change field by field with what is there, as the Portal does. Off, every change that says what it started from is taken. */
    merges: false,
    /** Who the next request comes from, as the portal knows it from their session. */
    who: "usr_me",
    /** A change made by somebody else, straight on the server. */
    set(id: string, value: unknown) { p.entries[id] = { value, seq: ++p.head, by: "usr_other", at: ++p.clock }; return p.entries[id]; },
    /** A backup of the room as it stands, and a cold restore of one (the clock keeps running, like a real one). */
    backup: () => copy({ head: p.head, roomGeneration: p.roomGeneration, entries: p.entries, arrangement: p.arrangement }),
    /** A cold restore also starts a new portal run: the host then hands rooms a new `restoreEpoch`. */
    restore(b: { head: number; roomGeneration?: string; entries: Record<string, any>; arrangement: Record<string, any> }) {
      const c = copy(b);
      p.head = c.head; p.roomGeneration = c.roomGeneration ?? "initial"; p.entries = c.entries; p.arrangement = c.arrangement; p.epoch++;
    },
    /** The room is deleted (DELETE on the portal): its rows and tombstones go, the portal run (and so the epoch) stays. */
    drop() { p.head = 0; p.roomGeneration = `room_${++generation}`; p.entries = {}; p.arrangement = {}; },
    opsPosted: () => p.calls.filter((c) => c.method === "POST" && c.path.includes("/ops")).flatMap((c) => c.body.ops as any[]),
    gets: () => p.calls.filter((c) => c.method === "GET").length,
    async request(method: string, path: string, body?: any): Promise<unknown> {
      p.calls.push({ method, path, body: copy(body) });
      if (!p.up) throw new MiniApiError("not_found", "No collab routes.", 404);
      // `restoreEpoch` is what the host adds to the portal's answer (crates/mini-host/src/api.rs `collab_forward`).
      if (method === "GET") return { doc: { v: 1, room: "", head: p.head, entries: copy(p.entries), arrangement: copy(p.arrangement) }, head: p.head, roomGeneration: p.roomGeneration, restoreEpoch: p.epoch };
      if (path.includes("/presence")) return {};
      const by = p.who;
      const res: CollabSendResult = { head: p.head, roomGeneration: p.roomGeneration, applied: [], rejected: [] };
      (body.ops as any[]).forEach((op, i) => {
        if ((op.op === "restore" || "roomGeneration" in op) && op.roomGeneration !== p.roomGeneration) {
          res.rejected.push({ i, code: p.reject?.(op)?.code ?? "room_changed" });
          return;
        }
        const replay = op.op === "restore";
        if (replay && (op.ifSeq == null || "base" in op)) { res.rejected.push({ i, code: "invalid" }); return; }
        if (replay) op = { ...op, op: op.restoreOp };
        const rej = p.reject?.(op);
        if (rej) { res.rejected.push({ i, ...rej }); return; }
        // A replay compares tombstones and arrangements too. Ordinary writes compare only live entries.
        const cur = op.op === "arr" ? p.arrangement[op.key] : p.entries[op.id];
        const seqAtRead = cur && (replay || !cur.tomb) ? cur.seq : 0;
        if ((replay || op.op !== "arr") && op.ifSeq !== undefined && !("base" in op) && op.ifSeq !== seqAtRead) { res.rejected.push({ i, code: "conflict", current: cur }); return; }
        // As the Portal does (crates/mini-portal/src/service/collab.rs): fields merge, and one that both changed refuses the whole change.
        if (p.merges && op.op === "set" && "base" in op && !(cur && !cur.tomb && sameData(cur.value, op.base))) {
          const merged = cur && !cur.tomb ? mergeFields(op.base, op.value, cur.value) : { ok: false as const };
          if (!merged.ok) { res.rejected.push({ i, code: "conflict", current: cur }); return; }
          const seq = ++p.head, at = ++p.clock;
          p.entries[op.id] = { value: merged.value, seq, by, at };
          res.applied.push({ i, seq, at, value: merged.value });
          return;
        }
        const seq = ++p.head, at = ++p.clock;
        if (op.op === "arr") p.arrangement[op.key] = op.value === null ? { tomb: true, seq, by, at } : { value: op.value, seq, by, at };
        else p.entries[op.id] = op.op === "set" ? { value: op.value, seq, by, at } : { tomb: true, seq, by, at };
        res.applied.push({ i, seq, at });
      });
      res.head = p.head;
      return res;
    },
  };
  return p;
}
