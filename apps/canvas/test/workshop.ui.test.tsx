// @vitest-environment happy-dom
// A facilitated workshop between real SDK rooms over a relay with the portal's ifSeq and merge rules (copied from
// collab.ui.test.tsx): two teammates and a view-only member run it end to end in the list view, drafts stay on each
// device until the vote opens, and reconnects, late joins and a publication whose reply is lost all come out right.
// `mini.kv` and the Team board API are faked; the panel is the real one.
import { request as httpRequest } from "node:http";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { capabilitiesFor, collabScopeKey, type CollabDocArrangement, type CollabDocEntry, type CollabRole, type CollabScope, type WireOp, type WirePresence } from "@mini/types";
import { MiniApiError, createCollabRoom, isCollabPermissionError, type CollabDriver, type CollabDriverContext, type CollabDriverEvent, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { useCollabRoom } from "@mini/kit";
import { WorkshopPanel, type WorkshopRoom } from "../src/WorkshopPanel";
import { WORKSHOP_ROOM, ballotId, readSession, sessionId, validEntry, type Person, type Session, type WorkshopEntry } from "../src/workshop";
import { draftKey, type PortalRequest } from "../src/workshopIo";
const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function teamScope(role: CollabRole, self: Person, workspaceId = "ws_1"): CollabScope {
  const ids = { account: "acc_1", orgId: "org_1", workspaceId };
  return { kind: "workspace", key: collabScopeKey("workspace", ids), ...ids, label: { workspace: "Design", org: "Acme" }, role, capabilities: capabilitiesFor(role, "workspace"), self };
}

/** Top-level fields, as the SDK's mergeFields: each side's change kept, the same field changed twice is a conflict. */
function merge(base: any, mine: any, theirs: any): unknown | null {
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    if (same(mine[k], theirs[k]) || same(base[k], theirs[k])) out[k] = mine[k];
    else if (same(base[k], mine[k])) out[k] = theirs[k];
    else return null;
  }
  return out;
}

/** One portal for every team room: numbers ops with its ifSeq and merge rules, and passes ops and presence on. */
type Stored = { value?: unknown; seq: number; by: string; tomb?: true };
/** One room's relay; `room(name)` reaches another room in the same workspace, with its own entries, log and seq. */
interface Relay {
  log: WireOp[]; entries: Map<string, Stored>; arrangement: Map<string, Stored>;
  room(name: string): Relay;
  pause(): void; step(): void; resume(): void; readonly waiting: number;
  refuseAfter(n: number): void; hold(user: string): void; release(user: string): void; status(status: "live" | "offline" | "access-removed"): void; replace(): void;
  queueNext(): void; flushQueued(): Promise<void>;
  driver(ctx: CollabDriverContext): CollabDriver;
}
function relay(name = "canvas"): Relay {
  let head = 0, paused = false, allowed = Infinity, generation = 0;
  let queued = false, flush: (() => Promise<void>) | undefined;
  const rooms = new Map<string, Relay>();
  const other = (room: string): Relay => { let r = rooms.get(room); if (!r) rooms.set(room, (r = relay(room))); return r; };
  const entries = new Map<string, Stored>();
  const arrangement = new Map<string, Stored>();
  const members = new Set<{ user: string; deliver: (m: CollabDriverEvent) => void; held: CollabDriverEvent[] | null }>();
  const log: WireOp[] = [];
  const waiting: (() => void)[] = [];
  const net: Relay = {
    log, entries, arrangement,
    /** The relay for another room by name; this one serves only `name`. */
    room: other,
    /** Hold back what reaches `user` (a slow connection) until `release`. */
    hold(user: string) { for (const m of members) if (m.user === user) m.held = []; },
    release(user: string) { for (const m of members) if (m.user === user && m.held) { const q = m.held; m.held = null; q.forEach(m.deliver); } },
    status(status: "live" | "offline" | "access-removed") { for (const m of members) m.deliver({ k: "status", status }); },
    replace() { generation++; for (const m of members) m.deliver({ k: "resync" }); },
    /** Requests wait at the portal's door: `step` lets the oldest one in, `resume` all of them. */
    pause() { paused = true; },
    step() { waiting.shift()?.(); },
    resume() { paused = false; waiting.splice(0).forEach((go) => go()); },
    get waiting() { return waiting.length; },
    /** Let `n` more requests in, then refuse every later one whole, as the portal refuses invalid ops. */
    refuseAfter(n: number) { allowed = n; },
    queueNext() { queued = true; },
    async flushQueued() { const run = must(flush, "queued fixture write"); flush = undefined; await run(); },
    driver: (ctx: CollabDriverContext): CollabDriver => {
      if (ctx.room !== name) return other(ctx.room).driver(ctx);
      const listeners = new Set<(m: CollabDriverEvent) => void>();
      const me = { user: ctx.scope.self?.id ?? "", deliver: (m: CollabDriverEvent) => [...listeners].forEach((cb) => cb(copy(m))), held: null as CollabDriverEvent[] | null };
      members.add(me);
      const others = (m: CollabDriverEvent) => { for (const x of members) if (x !== me) (x.held ? x.held.push(m) : x.deliver(m)); };
      let seen = generation;
      const driver: CollabDriver = {
        async load() {
          const doc = Object.fromEntries([...entries].map(([id, e]): [string, CollabDocEntry<unknown>] => [id, e.tomb ? { tomb: true, seq: e.seq, by: e.by, at: 1 } : { value: copy(e.value), seq: e.seq, by: e.by, at: 1 }]));
          const arr = Object.fromEntries([...arrangement].map(([k, a]): [string, CollabDocArrangement<unknown>] => [k, a.tomb ? { tomb: true, seq: a.seq, by: a.by } : { value: copy(a.value), seq: a.seq, by: a.by }]));
          const replaced = seen !== generation;
          seen = generation;
          return { ...(replaced ? { generationChanged: true as const } : {}), doc: { v: 1, room: ctx.room, head, entries: doc, arrangement: arr }, head };
        },
        async send(ops) {
          if (queued) {
            queued = false;
            flush = async () => {
              const result = await driver.send(ops).catch(() => ({ head, applied: [], rejected: [{ i: 0, code: "conflict" }] }));
              for (const listener of listeners) listener({ k: "flushed", ops, result });
            };
            return { head, applied: [], rejected: [], queued: true };
          }
          if (paused) await new Promise<void>((go) => waiting.push(go));
          if (allowed-- <= 0) throw new MiniApiError("invalid_input", "The portal refused these ops.", 400);
          const applied: { i: number; seq: number; value?: unknown }[] = [], rejected: { i: number; code: string; current?: unknown }[] = [], numbered: WireOp[] = [];
          ops.forEach((op, i) => {
            if (op.op === "arr") {
              const seq = ++head, by = me.user;
              arrangement.set(op.key, op.value === null ? { tomb: true, seq, by } : { value: copy(op.value), seq, by });
              applied.push({ i, seq });
              numbered.push({ op: "arr", key: op.key, value: copy(op.value), seq, by });
              return;
            }
            const cur = entries.get(op.id), live = cur && !cur.tomb ? cur.seq : 0;
            let value = op.op === "set" ? op.value : undefined;
            if (op.ifSeq !== undefined && op.ifSeq !== live) {
              const merged = op.op === "set" && op.base !== undefined && cur && !cur.tomb ? merge(op.base, op.value, cur.value) : null;
              if (!merged) { rejected.push({ i, code: "conflict", ...(cur ? { current: { ...copy(cur), at: 1 } } : {}) }); return; }
              value = merged;
            }
            const seq = ++head, by = me.user;
            entries.set(op.id, op.op === "del" ? { tomb: true, seq, by } : { value: copy(value), seq, by });
            applied.push({ i, seq, ...(op.op === "set" && !same(value, op.value) ? { value: copy(value) } : {}) });
            numbered.push(op.op === "del" ? { op: "del", id: op.id, seq, by, at: 1 } : { op: "set", id: op.id, value: copy(value), seq, by, at: 1 });
          });
          log.push(...numbered);
          if (numbered.length) others({ k: "ops", head, session: ctx.session, ops: numbered, origin: "remote" });
          return { head, applied, rejected };
        },
        presence(p: WirePresence) { others({ k: "presence", peer: copy(p) }); },
        listen(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
        close() { members.delete(me); },
      };
      return driver;
    },
  };
  return net;
}

function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get<T = unknown>(key: string): Promise<T | undefined> { const v = store.get(key) as T | undefined; return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async compareExchange(key: string, expected: unknown, replacement: unknown) {
      if (JSON.stringify(store.get(key)) !== JSON.stringify(expected)) return false;
      if (replacement === undefined) store.delete(key); else store.set(key, copy(replacement));
      return true;
    },
    async delete(key: string) { store.delete(key); },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}

/** A `mini.collab` for one device: team rooms go through `net`, personal ones live in its own `mini.kv`. */
function fakeCollab(scope: CollabScope, net: Relay) {
  let cur = scope;
  const subs = new Set<(s: CollabScope) => void>();
  const kv = fakeKv();
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => cur, onScope(cb) { subs.add(cb); return () => { subs.delete(cb); }; }, workspace: () => cur.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = {
    scope: () => cur, onScope: host.onScope,
    room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, cur.kind === "personal" ? opts : { ...opts, driver: net.driver })) as MiniCollab["room"],
    setMode: vi.fn(),
  };
  return { collab, kv, setScope(s: CollabScope) { cur = s; [...subs].forEach((cb) => cb(s)); } };
}


// ---------------------------------------------------------------- the people and their devices

const asha: Person = { id: "usr_asha", name: "Asha" };
const ben: Person = { id: "usr_ben", name: "Ben" };
const vera: Person = { id: "usr_vera", name: "Vera" };
const carl: Person = { id: "usr_carl", name: "Carl" };
const PEOPLE = [asha, ben, vera, carl];

/** Stores a complete publication before returning, and can lose the first acknowledgment. */
function fakeBoard(loseFirstReply = false, actor = asha) {
  const tasks: { id: string; title: string; notes: string; labels: string[]; assignee: string | null; due: string | null }[] = [];
  let stored: { body: unknown; publication: unknown } | undefined;
  let writes = 0, checks = 0;
  const request: PortalRequest = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
    if (method === "GET" && path === "/me") return { user: actor, workshopPublication: 1, workshopPublicationReceipt: 1 } as T;
    if (method === "GET" && path.includes("/workshop-publication/")) {
      checks++;
      const u = new URL(path, "https://fixture.test");
      const digest = u.searchParams.get("digest");
      const key = u.pathname.split("/").at(-1);
      if (!stored) throw new MiniApiError("not_found", "No saved publication.", 404, { code: "workshop_publication_missing" });
      expect(digest).toEqual(createHash("sha256").update(JSON.stringify(stored.body)).digest("hex"));
      expect(key).toEqual((stored.body as { workshopKey: string }).workshopKey);
      return { workshopKey: key, digest, publication: stored.publication } as T;
    }
    if (method !== "POST" || !path.endsWith("/workshop-publication")) throw new Error("Unexpected Portal route.");
    writes++;
    if (stored) {
      if (!same(stored.body, body)) throw new Error("A different decision has already been published.");
      return { publication: stored.publication, repeated: true } as T;
    }
    const b = body as { title: string; notesBeforeTasks: string; notesAfterTasks: string; followUps: {
      title: string; notes: string; assignee: string; due: string | null;
    }[] };
    const followUps = b.followUps.map(t => {
      const assignee = must(PEOPLE.find(person => person.id === t.assignee), "match");
      const row = { ...t, id: `tsk_${tasks.length + 1}`, labels: ["Workshop"], assignee: `user:${assignee.id}` };
      tasks.push(row);
      return { id: row.id, title: t.title, assignee };
    });
    const bullets = followUps.map(t => `- ${t.title} - ${t.assignee.name} (task ${t.id})`);
    const decision = { id: `tsk_${tasks.length + 1}`, title: b.title, labels: ["Decision", "Workshop"],
      notes: [b.notesBeforeTasks, ...bullets, b.notesAfterTasks].join("\n"), assignee: `user:${actor.id}`, due: null };
    tasks.push(decision);
    const publication = { decisionTask: { id: decision.id, title: decision.title, assignee: actor }, tasks: followUps };
    stored = { body: copy(body), publication };
    if (loseFirstReply) throw new MiniApiError("upstream_error", "The portal did not answer.", 503);
    return { publication, repeated: false } as T;
  };
  return { tasks, request, writes: () => writes, checks: () => checks };
}

const hosts: HTMLElement[] = [];
const rooms: WorkshopRoom[] = [];
afterEach(() => {
  for (const h of hosts.splice(0)) { render(null, h); h.remove(); }
  for (const r of rooms.splice(0)) r.close();
  vi.restoreAllMocks();
});

const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

function Harness(p: { room: WorkshopRoom; me: Person; kv: Parameters<typeof WorkshopPanel>[0]["kv"]; request?: PortalRequest; roomRequest?: PortalRequest; people?: Person[]; storageWorkspace?: string; readScope?: () => CollabScope; onClose?: () => void }) {
  const state = useCollabRoom<WorkshopEntry, never>(p.room);
  return <WorkshopPanel room={p.room} state={state} error={null} me={p.me} people={p.people ?? PEOPLE} kv={p.kv} storageWorkspace={p.storageWorkspace ?? p.room.scope.workspaceId} request={p.request} roomRequest={p.roomRequest} readScope={p.readScope ?? (() => p.room.scope)} onClose={p.onClose ?? (() => {})} />;
}

/** One person's device: their own `mini.collab` and `mini.kv`, and the panel open on the workshop room. */
async function join(net: Relay, role: CollabRole, me: Person, request?: PortalRequest, deviceDrafts?: ReturnType<typeof fakeKv>, fixture?: { workspace: string; people: Person[] }) {
  const c = fakeCollab(teamScope(role, me, fixture?.workspace), net);
  const room = await c.collab.room<WorkshopEntry, never>(WORKSHOP_ROOM, { validate: validEntry, presenceMs: 0, notifySetConfirmation: true });
  rooms.push(room);
  return { ...await mountWorkshop(room, deviceDrafts ?? c.kv, me, request, fixture?.people, undefined, undefined, c.collab.scope), setScope: c.setScope };
}

async function mountWorkshop<K extends CollabHost["kv"]>(room: WorkshopRoom, kv: K, me: Person,
  request?: PortalRequest, people?: Person[], storageWorkspace?: string, roomRequest?: PortalRequest, readScope?: () => CollabScope) {
  const host = document.createElement("div");
  document.body.append(host);
  hosts.push(host);
  const onClose = vi.fn();
  await act(async () => { render(<Harness onClose={onClose} room={room} me={me} kv={kv} request={request} roomRequest={roomRequest} people={people} storageWorkspace={storageWorkspace} readScope={readScope} />, host); });
  await tick();
  const buttons = () => [...host.querySelectorAll("button")];
  const ui = {
    room, kv, host, onClose,
    text: () => host.textContent ?? "",
    button: (name: string) => buttons().find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name) ?? null,
    async click(name: string) {
      const b = ui.button(name);
      if (!b) throw new Error(`${me.name} has no "${name}" button. Panel: ${ui.text()}`);
      expect(b.disabled, `"${name}" is disabled`).toBe(false);
      await act(async () => { b.click(); });
      await tick();
    },
    async type(selector: string, value: string) {
      const el = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
      if (!el) throw new Error(`${me.name} has no ${selector}`);
      await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
    },
    async choose(selector: string, value: string) {
      const el = host.querySelector<HTMLSelectElement>(selector)!;
      await act(async () => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); });
    },
    async addIdea(text: string) {
      await ui.type('section[aria-labelledby="wk-drafts"] textarea', text);
      await ui.click("Add idea");
    },
    /** The ideas listed for voting, as their text. */
    ideas: () => [...host.querySelectorAll('ul[aria-label="Ideas to vote on"] .chat-body')].map((e) => e.textContent),
  };
  return ui;
}

const sessionIn = (net: Relay) => readSession([...net.room(WORKSHOP_ROOM).entries].filter(([, e]) => !e.tomb)
  .map(([id, e]) => ({ id, value: e.value, by: e.by, at: 0, seq: e.seq })));
const numberedIdea = (room: WorkshopRoom, text: string) =>
  room.entries().some(e => !e.pending && e.seq > 0 && e.value.kind === "idea" && e.value.text === text);
const ideasIn = (net: Relay) => [...net.room(WORKSHOP_ROOM).entries.entries()].filter(([id, e]) => id.startsWith("i:") && !e.tomb).map(([, e]) => (e.value as any).text).sort();

async function startWorkshop(net: Relay, board = fakeBoard()) {
  const a = await join(net, "admin", asha, board.request);
  const b = await join(net, "member", ben);
  await a.type(".wk-form input", "Which onboarding fix do we ship first?");
  await a.click("Start workshop");
  await tick();
  return { a, b, board };
}

async function publishedAndCurrent() {
  const net = relay();
  const firstBoard = fakeBoard(), secondBoard = fakeBoard(false, ben);
  const aRequest = vi.spyOn(firstBoard, "request"), bRequest = vi.spyOn(secondBoard, "request");
  const a = await join(net, "admin", asha, firstBoard.request);
  const b = await join(net, "member", ben, secondBoard.request);
  const title = "One question, two rounds";
  await a.type(".wk-form input", title);
  await a.click("Start workshop");
  await a.addIdea("Earlier confirmed decision");
  await a.click("Open review and vote");
  await vi.waitFor(() => expect(numberedIdea(a.room, "Earlier confirmed decision")).toBe(true));
  await a.click("Close voting");
  await a.type('input[aria-label="Follow-up 1 title"]', "Earlier published follow-up");
  await a.choose('select[aria-label="Follow-up 1 owner"]', ben.id);
  await a.click("Publish decision and tasks");
  await vi.waitFor(() => expect(sessionIn(net)?.stage).toBe("published"));
  const original = must(sessionIn(net), "Asha’s prior round");
  await vi.waitFor(() => expect(b.button("Start a new workshop")).not.toBeNull());
  await b.type(".wk-form input", title);
  await b.click("Start a new workshop");
  await vi.waitFor(() => expect(sessionIn(net)?.facilitator.id).toBe(ben.id));
  const active = must(sessionIn(net), "Ben’s current round");
  expect(active.id).not.toBe(original.id);
  expect(active.title).toBe(original.title);
  const idea = 'section[aria-labelledby="wk-drafts"] textarea';
  await vi.waitFor(() => expect(b.host.querySelector(idea)).not.toBeNull());
  await b.type(idea, "Ben’s unsent idea in the new round");
  return { net, a, b, aRequest, bRequest, original, active, idea };
}

const earlier = (host: HTMLElement) => host.querySelector('[aria-label="Earlier workshop outcomes"]');
const previousDecision = (host: HTMLElement) => host.querySelector('[aria-label="Published decision and follow-ups"]');

it.each([true, false])("reads the exact retained workshop outcome without mutations and preserves keyboard position (choice focused: %s)", async (choiceFocused) => {
  const { net, a, b, aRequest, bRequest, original, active, idea } = await publishedAndCurrent();
  const draft = must(b.host.querySelector<HTMLTextAreaElement>(idea), "current unsent idea");
  const ops = net.room(WORKSHOP_ROOM).log.length;
  const calls = [aRequest.mock.calls.length, bRequest.mock.calls.length];
  const reads = vi.spyOn(b.kv, "get"), lists = vi.spyOn(b.kv, "list"), kvWrites = vi.spyOn(b.kv, "compareExchange");
  const choice = `${original.title} · Asha`;
  await b.click("View earlier outcomes");
  expect(previousDecision(b.host)).toBeNull();
  await b.click(choice);
  expect(previousDecision(b.host)?.textContent).toContain("Earlier confirmed decision");
  expect(previousDecision(b.host)?.textContent).toContain("Earlier published follow-up");
  expect(previousDecision(b.host)?.textContent).not.toContain("Ben’s unsent idea");
  expect(b.host.querySelector(idea)).toBe(draft);
  expect(draft.value).toBe("Ben’s unsent idea in the new round");
  expect(sessionIn(net)?.id).toBe(active.id);
  expect(net.room(WORKSHOP_ROOM).log).toHaveLength(ops);
  expect([aRequest.mock.calls.length, bRequest.mock.calls.length]).toEqual(calls);
  expect(reads).not.toHaveBeenCalled();
  expect(lists).not.toHaveBeenCalled();
  expect(kvWrites).not.toHaveBeenCalled();

  await b.click("Add idea");
  await b.click("Open review and vote");
  await vi.waitFor(() => expect(numberedIdea(b.room, "Ben’s unsent idea in the new round")).toBe(true));
  await b.click("Close voting");
  await b.type('input[aria-label="Follow-up 1 title"]', "Second follow-up");
  await b.choose('select[aria-label="Follow-up 1 owner"]', asha.id);
  await b.click("Publish decision and tasks");
  await vi.waitFor(() => expect(sessionIn(net)?.stage).toBe("published"));
  expect(previousDecision(b.host)?.textContent).toContain("Earlier published follow-up");

  await a.click("View earlier outcomes");
  await a.click(choice);
  expect(previousDecision(a.host)?.textContent).toContain("Earlier published follow-up");
  const outcomeButton = must(b.button(choice), "Ben’s exact earlier outcome");
  const outside = must(b.button("Close workshop"), "Ben’s Workshop header control");
  const focused = choiceFocused ? outcomeButton : outside;
  focused.focus();
  expect(document.activeElement).toBe(focused);
  await a.type(".wk-form input", original.title);
  net.room(WORKSHOP_ROOM).queueNext();
  await a.click("Start a new workshop");
  await vi.waitFor(() => expect(a.room.get(sessionId(asha.id))?.pending).toBe(true));
  expect(previousDecision(a.host)).toBeNull();
  expect(previousDecision(b.host)?.textContent).toContain("Earlier published follow-up");
  await act(() => net.room(WORKSHOP_ROOM).flushQueued());
  await vi.waitFor(() => expect(previousDecision(b.host)).toBeNull());
  expect(b.text()).not.toContain("Earlier published follow-up");
  expect(outcomeButton.isConnected).toBe(false);
  const fallback = must(b.button("View earlier outcomes"), "the same disclosure’s fallback");
  expect(document.activeElement).toBe(choiceFocused ? fallback : outside);
  expect(fallback.getAttribute("aria-expanded")).not.toBe("true");
  expect(b.button(choice)).toBeNull();
});

it.each(["workshop room replacement", "offline", "access refusal", "changed scope", "changed role"] as const)(
  "retires a retained workshop disclosure after %s", async reason => {
    const { net, b, original, idea } = await publishedAndCurrent();
    const draft = must(b.host.querySelector<HTMLTextAreaElement>(idea), "current unsent idea");
    const room = net.room(WORKSHOP_ROOM), ops = room.log.length;
    await b.click("View earlier outcomes");
    const reviewed = must(b.button(`${original.title} · Asha`), "earlier outcome button");
    await b.click(`${original.title} · Asha`);
    expect(previousDecision(b.host)?.textContent).toContain("Earlier published follow-up");
    await act(() => {
      if (reason === "workshop room replacement") room.replace();
      else if (reason === "changed scope") b.setScope(teamScope("member", ben, "ws_other"));
      else if (reason === "changed role") b.setScope(teamScope("viewer", ben));
      else room.status(reason === "offline" ? "offline" : "access-removed");
    });
    await vi.waitFor(() => expect(previousDecision(b.host)).toBeNull());
    await act(() => reviewed.click());
    expect(previousDecision(b.host)).toBeNull();
    expect(room.log).toHaveLength(ops);
    if (reason === "workshop room replacement" || reason === "offline") {
      expect(b.host.querySelector(idea)).toBe(draft);
      expect(draft.value).toBe("Ben’s unsent idea in the new round");
    }
    if (reason === "workshop room replacement" || reason === "changed role") expect(earlier(b.host)?.textContent).toBe("View earlier outcomes");
    else expect(earlier(b.host)).toBeNull();
  },
);

it("sends one voting transition while review is opening", async () => {
  const net = relay();
  const { a, b } = await startWorkshop(net);
  await b.addIdea("A teammate's private idea");
  const original = a.room.update.bind(a.room);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const update = vi.spyOn(a.room, "update").mockImplementationOnce(async (...args) => {
    await held;
    return original(...args);
  });
  try {
    const open = must(a.button("Open review and vote"), "open review");
    await act(() => { open.click(); open.click(); });
    expect(update).toHaveBeenCalledTimes(1);
    expect(sessionIn(net)?.stage).toBe("collect");
    expect(b.ideas()).toEqual([]);
  } finally {
    release();
  }
  await vi.waitFor(() => expect(b.ideas()).toEqual(["A teammate's private idea"]));
  expect(sessionIn(net)?.stage).toBe("vote");
});

it.each(["confirmed", "refused"] as const)("keeps the facilitator's draft private until the queued vote opening is %s", async outcome => {
  const net = relay();
  const { a, b } = await startWorkshop(net);
  const title = "Facilitator idea, only on this device";
  const other = "Teammate idea, only on their device";
  await a.addIdea(title);
  await b.addIdea(other);
  const workshop = net.room(WORKSHOP_ROOM);
  const session = must(sessionIn(net), "confirmed collecting workshop");
  const local = draftKey(session.id, a.room.scope.key, asha.id);
  const update = vi.spyOn(a.room, "update");
  workshop.queueNext();
  await a.click("Open review and vote");
  await vi.waitFor(() => expect(a.room.get(sessionId(asha.id))?.pending).toBe(true));
  await tick();
  expect(sessionIn(net)?.stage).toBe("collect");
  expect(update.mock.calls.filter(([id]) => id.startsWith("i:")), "an optimistic stage cannot release a private facilitator draft").toHaveLength(0);
  expect(ideasIn(net)).toEqual([]);
  expect(b.ideas()).toEqual([]);
  expect(await a.kv.get(local)).toMatchObject([{ text: title }]);

  if (outcome === "refused") workshop.refuseAfter(0);
  await act(() => workshop.flushQueued());
  if (outcome === "refused") {
    await vi.waitFor(() => expect(a.button("Open review and vote")?.disabled).toBe(false));
    expect(sessionIn(net)?.stage).toBe("collect");
    expect(ideasIn(net)).toEqual([]);
    expect(await a.kv.get(local)).toMatchObject([{ text: title }]);
    workshop.refuseAfter(Infinity);
    await a.click("Open review and vote");
  }
  await vi.waitFor(() => expect(ideasIn(net)).toEqual([title, other].sort()));
  await vi.waitFor(() => expect(b.ideas().sort()).toEqual([title, other].sort()));
  expect(sessionIn(net)?.stage).toBe("vote");
  expect(update.mock.calls.filter(([id]) => id.startsWith("i:"))).toHaveLength(1);
});

it.each(["same", "new"] as const)("keeps a delayed ballot refusal on the workshop it belongs to (%s round)", async round => {
  const net = relay();
  const { a, b, board } = await startWorkshop(net);
  await a.addIdea("First workshop option");
  await a.click("Open review and vote");
  await vi.waitFor(() => expect(b.ideas()).toEqual(["First workshop option"]));
  const first = must(sessionIn(net), "first workshop").id;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const update = vi.spyOn(b.room, "update").mockImplementationOnce(async () => {
    await held;
    throw new Error("The first workshop refused this ballot.");
  });

  try {
    await b.click("Vote for: First workshop option");
    expect(update).toHaveBeenCalledTimes(1);
    let current = first;
    let option = "First workshop option";
    if (round === "new") {
      await a.click("Close voting");
      await a.type('input[aria-label="Follow-up 1 title"]', "Confirm the checklist");
      await a.choose('select[aria-label="Follow-up 1 owner"]', asha.id);
      await a.click("Publish decision and tasks");
      await vi.waitFor(() => expect(sessionIn(net)?.stage).toBe("published"));
      await a.type(".wk-form input", "The next workshop");
      await a.click("Start a new workshop");
      await vi.waitFor(() => expect(b.text()).toContain("The next workshop"));
      current = must(sessionIn(net), "new workshop").id;
      expect(current).not.toBe(first);
      option = "New workshop option";
      await a.addIdea(option);
      await a.click("Open review and vote");
      await vi.waitFor(() => expect(b.ideas()).toEqual([option]));
      update.mockRejectedValueOnce(new Error("The current workshop refused this ballot."));
      await b.click(`Vote for: ${option}`);
      expect(b.text()).toContain("The current workshop refused this ballot.");
    }
    const writes = net.room(WORKSHOP_ROOM).log.length;
    const boardWrites = board.writes;
    await act(async () => {
      release();
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    });
    if (round === "new") {
      expect(b.text(), "an old refusal must not replace the current workshop's error").not.toContain("The first workshop refused this ballot.");
      expect(b.text()).toContain("The current workshop refused this ballot.");
    } else {
      expect(b.text()).toContain("The first workshop refused this ballot.");
    }
    expect(net.room(WORKSHOP_ROOM).log).toHaveLength(writes);
    expect(board.writes).toBe(boardWrites);
    expect(b.room.get(ballotId(first, ben.id))).toBeUndefined();

    await b.click(`Vote for: ${option}`);
    await vi.waitFor(() => expect(a.room.get(ballotId(current, ben.id))?.value.kind).toBe("ballot"));
    expect(net.room(WORKSHOP_ROOM).log).toHaveLength(writes + 1);
    expect(b.text()).not.toContain("refused this ballot");
  } finally { release(); }
});

it("does not close voting after closing the workshop during the review read", async () => {
  const net = relay();
  const { a, b } = await startWorkshop(net);
  await a.addIdea("An idea teammates can vote on");
  await a.click("Open review and vote");
  await vi.waitFor(() => expect(b.ideas()).toHaveLength(1));
  const id = sessionId(asha.id);
  const entry = must(a.room.get(id), "saved workshop");
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const request = vi.fn(async (method: string) => {
    if (method === "GET") {
      await held;
      return { v: 1, room: WORKSHOP_ROOM, head: entry.seq, canvasWorkshopCloseEpoch: 1,
        entries: { [id]: { ...entry, by: asha.id } } };
    }
    return {};
  });
  const pane = await mountWorkshop(a.room, a.kv, asha, undefined, undefined, undefined, request as PortalRequest);
  await pane.click("Close voting");
  expect(request.mock.calls.map(([method]) => method)).toEqual(["GET"]);
  await act(async () => {
    must(pane.button("Close workshop"), "close workshop").click();
    release();
    await held;
  });
  await tick();
  expect(pane.text()).not.toMatch(/Could not verify|workshop changed|confirm pending/);
  expect(request.mock.calls.map(([method]) => method)).toEqual(["GET"]);
  expect(sessionIn(net)?.stage).toBe("vote");
  await b.click("Vote for: An idea teammates can vote on");
  expect(b.button("Remove your vote for: An idea teammates can vote on")).not.toBeNull();
});

it("does not queue opening the vote while Canvas is offline", async () => {
  const net = relay();
  const { a, b } = await startWorkshop(net);
  await b.addIdea("Keep the draft private until voting opens");
  const open = must(a.button("Open review and vote"), "open review");
  const update = vi.spyOn(a.room, "update");
  const workshop = net.room(WORKSHOP_ROOM);
  await act(() => { workshop.status("offline"); open.click(); });
  expect(update).not.toHaveBeenCalled();
  expect(a.button("Open review and vote")?.disabled).toBe(true);
  expect(a.text()).toContain("Reconnect to open voting.");
  await act(() => workshop.status("live"));
  await tick();
  expect(sessionIn(net)?.stage).toBe("collect");
  expect(b.ideas()).toEqual([]);
  await a.click("Open review and vote");
  await vi.waitFor(() => expect(b.ideas()).toEqual(["Keep the draft private until voting opens"]));
  expect(update).toHaveBeenCalledTimes(1);
});

it("recovers only the author's private drafts after the facilitator starts another workshop", async () => {
  const net = relay();
  const { a, b, board } = await startWorkshop(net);
  await b.addIdea("Ben's private earlier draft");
  const old = must(sessionIn(net));
  const oldKey = draftKey(old.id, b.room.scope.key, ben.id);
  const otherKey = draftKey(old.id, b.room.scope.key, asha.id);
  const wrongScope = draftKey(old.id, teamScope("member", ben, "ws_other").key, ben.id);
  await b.kv.set(otherKey, [{ id: "other", text: "Another person's private idea", at: 1 }]);
  await b.kv.set(wrongScope, [{ id: "elsewhere", text: "Different workspace private idea", at: 1 }]);
  await act(async () => render(null, b.host));
  b.room.close();
  await a.addIdea("Facilitator's shared option");
  await a.click("Open review and vote");
  await vi.waitFor(() => expect(a.ideas()).toEqual(["Facilitator's shared option"]));
  await vi.waitFor(() => expect(numberedIdea(a.room, "Facilitator's shared option")).toBe(true));
  await a.click("Close voting");
  await a.type('input[aria-label="Follow-up 1 title"]', "Write the shared checklist");
  await a.choose('select[aria-label="Follow-up 1 owner"]', asha.id);
  await a.click("Publish decision and tasks");
  await vi.waitFor(() => expect(sessionIn(net)?.stage).toBe("published"));
  await a.type(".wk-form input", "Next workshop");
  await a.click("Start a new workshop");
  await vi.waitFor(() => expect(sessionIn(net)?.title).toBe("Next workshop"));

  const reopened = await join(net, "member", ben, undefined, b.kv);
  const facilitatorOnSameDevice = await join(net, "admin", asha, undefined, b.kv);
  expect(await b.kv.get(oldKey)).toMatchObject([{ text: "Ben's private earlier draft" }]);
  expect(reopened.text()).not.toContain("Ben's private earlier draft");
  const get = vi.spyOn(b.kv, "get");
  const ops = net.room(WORKSHOP_ROOM).log.length;
  const tasks = copy(board.tasks);
  await reopened.click("View earlier drafts");
  await vi.waitFor(() => expect(reopened.host.querySelector<HTMLTextAreaElement>('[aria-label="Earlier workshop drafts"] textarea')?.value)
    .toBe("Ben's private earlier draft"));
  expect(reopened.text()).not.toContain("Another person's private idea");
  expect(reopened.text()).not.toContain("Different workspace private idea");
  expect(get.mock.calls.map(([key]) => key)).not.toContain(otherKey);
  expect(get.mock.calls.map(([key]) => key)).not.toContain(wrongScope);
  await facilitatorOnSameDevice.click("View earlier drafts");
  expect([...facilitatorOnSameDevice.host.querySelectorAll<HTMLTextAreaElement>("textarea")].map(x => x.value)).not.toContain("Ben's private earlier draft");
  expect(net.room(WORKSHOP_ROOM).log).toHaveLength(ops);
  expect(board.tasks).toEqual(tasks);

  // Switch the same view away while an earlier-draft lookup is in flight.
  await reopened.click("Hide earlier drafts");
  const list = b.kv.list.bind(b.kv);
  let release!: () => void;
  const hold = new Promise<void>(r => { release = r; });
  vi.spyOn(b.kv, "list").mockImplementation(async prefix => { await hold; return list(prefix); });
  await reopened.click("View earlier drafts");
  await act(async () => { render(<Harness room={reopened.room} me={carl} kv={b.kv} />, reopened.host); });
  await act(async () => { release(); });
  await tick();
  expect(reopened.host.querySelector('[aria-label="Earlier workshop drafts"]')).toBeNull();
});

it.each(["Next page", "Previous page", "outside"] as const)(
  "pages earlier drafts and preserves keyboard position (%s)", async focus => {
  const net = relay();
  const { b } = await startWorkshop(net);
  const current = must(sessionIn(net)).id, scope = b.room.scope.key;
  for (let i = 0; i < 13; i++) {
    await b.kv.set(draftKey(i.toString().padStart(12, "0"), scope, ben.id), [{ id: `idea-${i}`, text: `Earlier draft ${i}`, at: 1 }]);
  }
  const currentKey = draftKey(current, scope, ben.id);
  const otherKey = draftKey("000000000000", scope, asha.id);
  await b.kv.set(otherKey, [{ id: "other", text: "Other person's idea", at: 1 }]);
  const read = vi.spyOn(b.kv, "get");
  await b.click("View earlier drafts");
  const texts = () => [...b.host.querySelectorAll<HTMLTextAreaElement>('[aria-label="Earlier workshop drafts"] textarea')].map(el => el.value);
  expect(texts()).toHaveLength(12);
  expect(texts()).not.toContain("Earlier draft 12");
  expect(read.mock.calls.map(([key]) => key)).not.toContain(currentKey);
  expect(read.mock.calls.map(([key]) => key)).not.toContain(otherKey);
  const heading = must(b.host.querySelector<HTMLHeadingElement>('[aria-label="Earlier workshop drafts"] h3'));
  const outside = must(b.button("Close workshop"));
  const list = b.kv.list.bind(b.kv);
  const sharedWrites = net.room(WORKSHOP_ROOM).log.length;
  const writes = vi.spyOn(b.kv, "compareExchange");
  const lists = vi.spyOn(b.kv, "list");
  for (const label of ["Next page", "Previous page"] as const) {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    lists.mockImplementationOnce(async prefix => { await held; return list(prefix); });
    const control = must(b.button(label));
    const focused = label === focus ? control : outside;
    focused.focus();
    expect(document.activeElement).toBe(focused);
    try {
      await act(() => control.click());
      expect(b.text()).toContain("Reading your earlier drafts");
      expect(document.activeElement).toBe(label === focus ? heading : outside);
      outside.focus();
    } finally {
      await act(() => { release(); });
    }
    await vi.waitFor(() => expect(texts()).toHaveLength(label === "Next page" ? 1 : 12));
    if (label === "Next page") expect(texts()).toEqual(["Earlier draft 12"]);
    expect(document.activeElement).toBe(outside);
  }
  expect(lists).toHaveBeenCalledTimes(2);
  expect(writes).not.toHaveBeenCalled();
  expect(net.room(WORKSHOP_ROOM).log).toHaveLength(sharedWrites);
});

it.each(["focused Retry", "outside focus"] as const)("can retry an unavailable earlier workshop draft page with %s, without writing or exposing a teammate's draft", async focus => {
  const net = relay();
  const { a, b } = await startWorkshop(net);
  const scope = b.room.scope.key;
  const key = draftKey("000000000000", scope, ben.id);
  const other = draftKey("000000000000", scope, asha.id);
  await b.kv.set(key, [{ id: "mine", text: "Ben's earlier idea", at: 1 }]);
  await b.kv.set(other, [{ id: "theirs", text: "Asha's private idea", at: 1 }]);
  const list = vi.spyOn(b.kv, "list").mockRejectedValueOnce(new Error("Fixture read temporarily unavailable"));
  const read = vi.spyOn(b.kv, "get");
  const swap = vi.spyOn(b.kv, "compareExchange");
  const ops = net.room(WORKSHOP_ROOM).log.length;
  await b.click("View earlier drafts");
  expect(b.text()).toContain("Mini could not read your earlier drafts on this device.");
  expect(b.text()).not.toContain("No earlier drafts on this page.");
  const retry = must(b.button("Retry earlier drafts"));
  const outside = must(b.host.querySelector<HTMLTextAreaElement>('section[aria-labelledby="wk-drafts"] textarea'));
  const heading = must(b.host.querySelector('[aria-label="Earlier workshop drafts"] h3'));
  if (focus === "focused Retry") retry.focus();
  else outside.focus();
  await b.click("Retry earlier drafts");
  expect(document.activeElement).toBe(focus === "focused Retry" ? heading : outside);
  const texts = [...b.host.querySelectorAll<HTMLTextAreaElement>('[aria-label="Earlier workshop drafts"] textarea')].map(el => el.value);
  expect(texts).toEqual(["Ben's earlier idea"]);
  expect(b.text()).not.toContain("could not read");
  expect(list).toHaveBeenCalledTimes(2);
  expect(read.mock.calls.map(([id]) => id)).not.toContain(other);
  expect(swap).not.toHaveBeenCalled();
  expect(net.room(WORKSHOP_ROOM).log).toHaveLength(ops);
  expect(a.text()).not.toContain("Ben's earlier idea");
});

it("discards only the confirmed earlier local idea and leaves the shared workshop intact", async () => {
  const net = relay();
  const { a, b } = await startWorkshop(net);
  const scope = b.room.scope.key;
  const key = draftKey("000000000000", scope, ben.id);
  const first = { id: "first", text: "Idea already copied", at: 1 };
  const sibling = { id: "sibling", text: "Keep this other idea", at: 2 };
  const waiting = { id: "waiting", text: "Unconfirmed idea", at: 3, waiting: true };
  const other = draftKey("000000000000", scope, asha.id);
  await b.kv.set(key, [first, sibling, waiting]);
  await b.kv.set(other, [first]);
  const ops = net.room(WORKSHOP_ROOM).log.length;
  await b.click("View earlier drafts");
  expect(b.button("Discard saved idea 3")).toBeNull();
  await b.click("Discard saved idea 1");
  const swap = vi.spyOn(b.kv, "compareExchange");
  const cancel = must(b.button("Cancel discard"), "cancel discard");
  const stale = must(b.button("Discard local copy"), "stale discard confirmation");
  await act(() => { cancel.click(); stale.click(); });
  expect(await b.kv.get(key)).toEqual([first, sibling, waiting]);
  expect(swap).not.toHaveBeenCalled();
  await b.click("Discard saved idea 1");
  const confirm = must(b.button("Discard local copy"), "discard confirmation");
  await act(async () => { confirm.click(); confirm.click(); });
  await vi.waitFor(() => expect([...b.host.querySelectorAll<HTMLTextAreaElement>('[aria-label="Earlier workshop drafts"] textarea')].map(el => el.value)).toEqual([sibling.text, waiting.text]));
  expect(swap).toHaveBeenCalledTimes(1);
  expect(b.text()).not.toContain("The saved idea changed");
  expect(await b.kv.get(key)).toEqual([sibling, waiting]);
  await b.click("Hide earlier drafts");
  await b.click("View earlier drafts");
  const texts = (root: HTMLElement) => [...root.querySelectorAll<HTMLTextAreaElement>('[aria-label="Earlier workshop drafts"] textarea')].map(el => el.value);
  expect(texts(b.host)).toEqual([sibling.text, waiting.text]);
  await a.click("View earlier drafts");
  expect(texts(a.host)).not.toContain(sibling.text);
  expect(await b.kv.get(other)).toEqual([first]);
  expect(net.room(WORKSHOP_ROOM).log).toHaveLength(ops);
});

it("keeps current workshop ideas private and intact when the panel closes before an edit", async () => {
  const net = relay();
  const { a, b } = await startWorkshop(net);
  const idea = "Keep this private idea";
  await b.addIdea(idea);
  await b.type('section[aria-labelledby="wk-drafts"] textarea', "Do not save from a closed form");
  const key = draftKey(must(sessionIn(net), "session").id, b.room.scope.key, ben.id);
  const original = await b.kv.get(key);
  const swap = vi.spyOn(b.kv, "compareExchange");
  const remove = must(b.button(`Remove draft: ${idea}`), "old Remove");
  const add = must(b.button("Add idea"), "old Add");
  await b.click("Close workshop");
  const confirm = must(b.button("Discard idea and close"), "confirm close");
  await act(async () => { confirm.click(); remove.click(); add.click(); });
  await tick();
  expect(await b.kv.get(key)).toEqual(original);
  expect(swap).not.toHaveBeenCalled();

  await act(() => render(null, b.host));
  const reopened = await mountWorkshop(b.room, b.kv, ben);
  await reopened.click(`Remove draft: ${idea}`);
  expect((await b.kv.get(key)) ?? []).toEqual([]);
  expect(swap).toHaveBeenCalledTimes(1);
  expect(ideasIn(net)).toEqual([]);
  expect(a.text()).not.toContain(idea);
});

it("keeps an earlier private idea when the workshop closes before discard", async () => {
  const net = relay();
  const { b } = await startWorkshop(net);
  const key = draftKey("000000000000", b.room.scope.key, ben.id);
  const idea = { id: "first", text: "Keep my private workshop idea", at: 1 };
  await b.kv.set(key, [idea]);
  const ops = net.room(WORKSHOP_ROOM).log.length;
  await b.click("View earlier drafts");
  await b.click("Discard saved idea 1");
  const swap = vi.spyOn(b.kv, "compareExchange");
  const confirm = must(b.button("Discard local copy"), "old discard confirmation");
  await act(async () => { must(b.button("Close workshop"), "close").click(); confirm.click(); });
  await tick();
  expect(await b.kv.get(key)).toEqual([idea]);
  expect(swap).not.toHaveBeenCalled();

  await act(() => render(null, b.host));
  const reopened = await mountWorkshop(b.room, b.kv, ben);
  await reopened.click("View earlier drafts");
  await reopened.click("Discard saved idea 1");
  await reopened.click("Discard local copy");
  expect((await b.kv.get(key)) ?? []).toEqual([]);
  expect(swap).toHaveBeenCalledTimes(1);
  expect(net.room(WORKSHOP_ROOM).log).toHaveLength(ops);
});

it("does not discard a newer copy saved by another pane after review", async () => {
  const net = relay();
  const { b } = await startWorkshop(net);
  const key = draftKey("000000000000", b.room.scope.key, ben.id);
  const first = { id: "first", text: "Earlier saved copy", at: 1 };
  const newer = { ...first, text: "Newer private edit" };
  await b.kv.set(key, [first]);
  await b.click("View earlier drafts");
  await b.click("Discard saved idea 1");
  const swap = b.kv.compareExchange.bind(b.kv);
  vi.spyOn(b.kv, "compareExchange").mockImplementationOnce(async (key, before, after) => {
    await b.kv.set(key, [newer]);
    return swap(key, before, after);
  });
  await b.click("Discard local copy");
  await vi.waitFor(() => {
    expect(b.text()).toContain("The saved idea changed. Review the current copy before discarding.");
    expect(b.host.querySelector<HTMLTextAreaElement>('[aria-label="Earlier workshop drafts"] textarea')?.value).toBe(newer.text);
  });
  expect(await b.kv.get(key)).toEqual([newer]);
});

const packagedWorkshop = !!process.env.MINI_P44_PACKAGED_PORTAL;
describe.skipIf(!packagedWorkshop)("workshops on installed Canvas", () => {
  it.each(["open", "closed", "in transit", "replaced", "publication"])("recovers a workshop after a host restart: %s", async (voting) => {
    const { MINI_P44_PACKAGED_PORTAL: portal, MINI_P44_HOST: binary, MINI_P44_HOST_SHA256: hash, MINI_P44_APP_SHA256: appHash,
      MINI_P44_ORG: orgId, MINI_P44_WORKSPACE: workspaceId, MINI_P44_AUTHOR: authorId, MINI_P44_FACILITATOR: facilitatorId } = process.env;
    const url = new URL(portal ?? "");
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || !binary || !orgId || !workspaceId ||
      !authorId || !facilitatorId || !/^[0-9a-f]{64}$/.test(appHash ?? "") ||
      createHash("sha256").update(readFileSync(binary)).digest("hex") !== hash) throw new Error("Expected pinned disposable Canvas fixtures.");
    const app = "dev.mini.canvas";
    const make = () => guardedHostFixture(binary, app, (code, message, status, detail) =>
      new MiniApiError(code as MiniApiError["code"], message, status, detail));
    const authorFixture = await make(), leadFixture = await make();
    type Runtime = Awaited<ReturnType<typeof authorFixture.open>>;
    const verify = async (runtime: Runtime) => expect(await runtime.shell("GET", `/apps/${app}`))
      .toMatchObject({ id: app, firstParty: true, enabled: true, sha256: appHash });
    const connect = async (fixture: typeof authorFixture, email: string, self: Person, role: CollabRole) => {
      const runtime = await fixture.open();
      const { id: account } = await runtime.shell("POST", "/accounts", { portalUrl: url.origin, email, password: "correct horse" });
      const active = { account, org: orgId, workspace: `${account}/${workspaceId}` };
      await runtime.shell("PUT", "/contexts/active", active);
      const installed = await runtime.shell("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: app }, trustFirstParty: true });
      if (installed.status === "review") await runtime.shell("POST", "/apps/install/confirm", { reviewId: installed.review.id,
        grants: installed.review.capabilities.filter((x: { id: string; autoGranted: boolean }) => !x.autoGranted && ["storage.kv", "portal.api"].includes(x.id)).map((x: { id: string }) => x.id) });
      await verify(runtime);
      const ids = { account, orgId, workspaceId };
      const scope: CollabScope = { ...ids, kind: "workspace", key: collabScopeKey("workspace", ids), label: { workspace: "Fixture canvas" },
        role, capabilities: capabilitiesFor(role, "workspace"), self };
      return { runtime, scope, active, self };
    };
    const pending = new Set<Promise<unknown>>();
    const track = <T,>(work: Promise<T>) => {
      pending.add(work);
      void work.then(() => pending.delete(work), () => pending.delete(work));
      return work;
    };
    const drain = async () => { while (pending.size) await Promise.allSettled([...pending]); };
    let revealPosts = 0;
    let pauseBallot: Promise<void> | undefined;
    let ballotReached = false;
    let leadBallotPosts = 0;
    let pauseAuthorBallot: Promise<void> | undefined;
    let authorBallotPosts = 0;
    const blockAuthorIdea = voting === "in transit";
    const attemptedIdeaIds = new Set<string>();
    const device = async (profile: Awaited<ReturnType<typeof connect>>, count = false) => {
      const { runtime, scope, active } = profile;
      const cap = <T,>(operation: string, args: unknown) => track(runtime.appRequest<T>("POST", `/cap/storage.kv/${operation}`, args));
      const guarded = await runtime.appKv();
      const kv: CollabHost["kv"] = {
        get: (key, scope) => track(guarded.get(key, scope)),
        compareExchange: (key, before, after, scope) => track(guarded.compareExchange(key, before, after, scope)),
        set: async (key, value, expectedWorkspace) => { await cap("setGuarded", { key, value, expectedWorkspace }); },
        delete: async (key, expectedWorkspace) => { await cap("deleteGuarded", { key, expectedWorkspace }); },
        list: async (prefix, expectedWorkspace) => (await cap<{ keys: string[] }>("listGuarded", { prefix, expectedWorkspace })).keys,
      };
      const resync = new Set<Parameters<NonNullable<CollabHost["hostEvent"]>>[1]>();
      const bridge: CollabHost = { kv, appId: () => app, workspace: () => active.workspace, scope: () => scope,
        onScope: () => () => {},
        hostEvent: (name, fn) => {
          if (name === "portal.resync") resync.add(fn);
          return () => { resync.delete(fn); };
        },
        request: async (method, route, body) => {
          const ops = (body as { ops?: WireOp[] } | undefined)?.ops;
          if (!count && method === "POST" && route.split("?")[0].endsWith("/ops") &&
            ops?.some(op => op.op === "set" && op.id.startsWith("v:"))) {
            leadBallotPosts++;
            if (pauseBallot) {
              ballotReached = true;
              await pauseBallot;
            }
          }
          if (count && method === "POST" && route.split("?")[0].endsWith("/ops")) {
            if (ops?.some(op => op.op === "set" && op.id.startsWith("v:"))) {
              authorBallotPosts++;
              if (pauseAuthorBallot) await pauseAuthorBallot;
            }
            revealPosts++;
            if (blockAuthorIdea) {
              const ideas = ops?.filter(op => op.op === "set" && op.id.startsWith("i:")) ?? [];
              for (const idea of ideas) if (idea.op === "set") attemptedIdeaIds.add(idea.id);
              if (ideas.length) throw new MiniApiError("network_error", "Workshop fixture held the author's idea offline.");
            }
          }
          if (!route.startsWith("/api/v1/collab/")) throw new Error("Expected exact local collaboration path.");
          return track(runtime.appRequest(method, route.slice("/api/v1".length), body));
        },
      };
      const room = await createCollabRoom<WorkshopEntry, never>(bridge, WORKSHOP_ROOM, { validate: validEntry, presenceMs: 0, notifySetConfirmation: true });
      rooms.push(room);
      // A test-triggered reconnect notice makes the SDK reload the real Portal snapshot.
      return { kv, room, resync: () => { for (const fn of resync) fn({ type: "portal.resync", at: Date.now(), data: { orgId } }); } };
    };
    let closePosts = 0;
    let dropConfirmationRead = false;
    let wrongReceipt = false;
    const ballotReceipts: { actor: string; value: unknown }[] = [];
    const open = async (profile: Awaited<ReturnType<typeof connect>>, count = false, wrap?: (request: PortalRequest) => PortalRequest) => {
      const port = await device(profile, count);
      const portalRequest: PortalRequest = (method, route, body) =>
        track(profile.runtime.appRequest(method, `/portal/${profile.active.account}${route}`, body));
      const roomRequest: PortalRequest | undefined = (voting === "open" || voting === "closed") ? async <T,>(method: string, route: string, body?: unknown) => {
        if (!route.startsWith("/api/v1/collab/")) throw new Error("Expected a Canvas Host request.");
        if (dropConfirmationRead && method === "GET") {
          dropConfirmationRead = false;
          throw new MiniApiError("network_error", "Fixture lost the immediate confirmation read.");
        }
        const result = await track(profile.runtime.appRequest<T>(method, route.slice("/api/v1".length), body));
        if (voting === "closed" && method === "GET" && !route.includes("/workshop-ballot-receipt?")) {
          // Compatibility rehearsal: a pre-receipt Portal lacks this snapshot field.
          const { canvasWorkshopCloseEpoch: _unsupported, ...legacy } = result as Record<string, unknown>;
          return legacy as T;
        }
        if (method === "GET" && route.includes("/workshop-ballot-receipt?")) {
          ballotReceipts.push({ actor: profile.self.id, value: result });
        }
        if (wrongReceipt && method === "GET" && route.includes("/workshop-ballot-receipt?")) {
          wrongReceipt = false;
          return { ...(result as object), workshopId: "xxxxxxxxxxxx" } as T;
        }
        if (method === "POST" && route.includes("/workshop-close?")) {
          closePosts++;
          dropConfirmationRead = true;
          throw new MiniApiError("network_error", "Fixture lost the successful close response.");
        }
        return result;
      } : undefined;
      return { ...await mountWorkshop(port.room, port.kv, profile.self, wrap?.(portalRequest) ?? portalRequest,
        [profile.self], profile.active.workspace, roomRequest), resync: port.resync };
    };
    const label = "Author's local idea";
    try {
      const author = await connect(authorFixture, "rahul@acme.test", { id: authorId, name: "Author" }, "member");
      const lead = await connect(leadFixture, "priya@acme.test", { id: facilitatorId, name: "Facilitator" }, "admin");
      const a = await open(lead);
      const openVoting = async (pane: typeof a, idea: string) => {
        await pane.addIdea(idea);
        await pane.click("Open review and vote");
        // Both the stage and the revealed idea render optimistically, before Portal confirms them.
        await vi.waitFor(() => {
          expect(pane.ideas()).toEqual([idea]);
          expect(pane.room.entries().some(entry => entry.pending)).toBe(false);
          expect(pane.button("Close voting")?.disabled).toBe(false);
        });
      };
      const closeVoting = async (pane: typeof a) => {
        await pane.click("Close voting");
        await vi.waitFor(() => {
          expect(readSession(pane.room.entries())?.stage).toBe("decide");
          expect(pane.room.get(sessionId(facilitatorId))?.pending).not.toBe(true);
        });
      };
      await vi.waitFor(() => expect(a.host.querySelector(".wk-form input")).not.toBeNull());
      await a.type(".wk-form input", "What should the team build?");
      await a.click("Start workshop");
      const b = await open(author, true);
      await vi.waitFor(() => expect(b.text()).toContain("Your ideas"));
      if (voting === "publication") {
        // Render from current source with two installed Canvas profiles and real Host relays.
        const writes: unknown[] = [], reads: string[] = [];
        const memberBoard = () => author.runtime.appRequest<{ tasks: { id: string; title: string }[] }>(
          "GET", `/portal/${author.active.account}/workspaces/${workspaceId}/board`);
        let release!: () => void;
        const delayedReply = new Promise<void>(resolve => { release = resolve; });
        let held = false, returned = false;
        const fixture = (hold = false): ((next: PortalRequest) => PortalRequest) => next =>
          async <T,>(method: string, route: string, body?: unknown): Promise<T> => {
            if (method === "POST" && route.endsWith("/workshop-publication")) {
              writes.push(copy(body));
              await next(method, route, body);
              throw new MiniApiError("network_error", "Fixture lost the committed publication response.");
            }
            if (method === "GET" && route.includes("/workshop-publication/")) {
              expect(body).toBeUndefined();
              reads.push(route);
              const receipt = await next<T>(method, route);
              if (hold) {
                held = true;
                await delayedReply;
                returned = true;
              }
              return receipt;
            }
            return next<T>(method, route, body);
          };

        await act(async () => render(null, a.host));
        a.room.close();
        const publishing = await open(lead, false, fixture());
        await openVoting(publishing, "Preserve the exact workshop decision");
        await closeVoting(publishing);
        await publishing.type('input[aria-label="Follow-up 1 title"]', "Review the recorded decision");
        await publishing.choose('select[aria-label="Follow-up 1 owner"]', lead.self.id);
        await publishing.click("Publish decision and tasks");
        await vi.waitFor(() => expect(publishing.text()).toContain("Fixture lost the committed publication response."));
        const recorded = await memberBoard();
        expect(recorded.tasks.map(task => task.title).sort()).toEqual([
          "Preserve the exact workshop decision", "Review the recorded decision",
        ]);
        expect(writes).toHaveLength(1);
        const original = must(readSession(publishing.room.entries()), "pending workshop");
        expect(original.publication?.state).toBe("publishing");
        await act(async () => render(null, publishing.host));
        publishing.room.close();
        await drain();

        const previousPid = lead.runtime.pid;
        lead.runtime = await leadFixture.restart();
        expect(lead.runtime.pid).not.toBe(previousPid);
        await verify(lead.runtime);
        expect((await lead.runtime.shell("GET", "/contexts")).active).toEqual(lead.active);

        const resumed = await open(lead, false, fixture(true));
        const live = await open(lead, false, fixture());
        await vi.waitFor(() => expect(resumed.button("Check publication")?.disabled).toBe(false));
        expect(readSession(resumed.room.entries())?.id).toBe(original.id);
        expect(reads).toEqual([]);
        expect(writes).toHaveLength(1);
        try {
          await resumed.click("Check publication");
          await vi.waitFor(() => expect(held).toBe(true));
          await live.click("Check publication");
          await vi.waitFor(() => expect(live.text()).toContain("Published to Teamboard"));
          b.resync();
          await vi.waitFor(() => expect(b.text()).toContain("Published to Teamboard"));
          const shown = must(readSession(live.room.entries())?.publication, "published receipt");
          expect(shown.state).toBe("published");
          expect([shown.decisionTask?.id, ...(shown.tasks ?? []).map(task => task.id)].sort()).toEqual(recorded.tasks.map(task => task.id).sort());
          await live.type(".wk-form input", "A later workshop");
          await live.click("Start a new workshop");
          await vi.waitFor(() => expect(live.room.get(sessionId(facilitatorId))?.pending).not.toBe(true));
          resumed.resync();
          await vi.waitFor(() => expect(readSession(resumed.room.entries())?.title).toBe("A later workshop"));
        } finally {
          await act(async () => release());
        }
        await vi.waitFor(() => expect(returned).toBe(true));
        const later = must(readSession(resumed.room.entries()), "later workshop");
        expect(later.id).not.toBe(original.id);
        expect(later.stage).toBe("collect");
        expect(later.publication).toBeUndefined();
        expect(resumed.text()).not.toContain("Publication not confirmed");
        expect(reads).toHaveLength(2);
        expect(reads[0]).toBe(reads[1]);
        expect(await memberBoard()).toEqual(recorded);
        expect(writes).toHaveLength(1);
        return;
      }
      await b.addIdea(label);
      await vi.waitFor(() => expect(b.text()).toContain(label));
      const session = must(readSession(a.room.entries()), "workshop");
      const key = draftKey(session.id, author.scope.key, authorId);
      expect(await b.kv.get(key, author.active.workspace)).toMatchObject([{ text: label }]);
      expect(a.text()).not.toContain(label);
      expect(revealPosts).toBe(0);
      await act(async () => render(null, b.host));
      b.room.close();
      await drain();

      await openVoting(a, "Facilitator's baseline idea");
      if (voting === "closed" || voting === "replaced") await closeVoting(a);

      if (voting === "replaced") {
        await a.type('input[aria-label="Follow-up 1 title"]', "Review the baseline option");
        await a.choose('select[aria-label="Follow-up 1 owner"]', lead.self.id);
        await a.click("Publish decision and tasks");
        await vi.waitFor(() => expect(readSession(a.room.entries())?.stage).toBe("published"));
        await a.type(".wk-form input", "After the original workshop");
        await a.click("Start a new workshop");
        await vi.waitFor(() => expect(readSession(a.room.entries())?.title).toBe("After the original workshop"));
      }

      const pid = author.runtime.pid;
      author.runtime = await authorFixture.restart();
      expect(author.runtime.pid).not.toBe(pid);
      await verify(author.runtime);
      expect((await author.runtime.shell("GET", "/contexts")).active).toEqual(author.active);
      const resumed = await open(author, true);
      if (voting === "replaced") {
        await vi.waitFor(() => expect(resumed.text()).toContain("After the original workshop"));
        await resumed.click("View earlier drafts");
        const earlier = () => resumed.host.querySelector<HTMLTextAreaElement>('[aria-label="Earlier workshop drafts"] textarea');
        await vi.waitFor(() => expect(earlier()?.value).toBe(label));
        expect(earlier()?.readOnly).toBe(true);
        expect(await resumed.kv.get(key, author.active.workspace)).toMatchObject([{ text: label }]);
        await a.click("View earlier drafts");
        expect([...a.host.querySelectorAll<HTMLTextAreaElement>("textarea")].map(el => el.value)).not.toContain(label);
        const observer = await device(lead);
        expect(observer.room.entries().flatMap(e => e.value.kind === "idea" ? [e.value.text] : [])).toEqual(["Facilitator's baseline idea"]);
        expect(revealPosts).toBe(0);
        await resumed.click("Discard saved idea 1");
        await resumed.click("Discard local copy");
        await vi.waitFor(async () => expect(await resumed.kv.get(key, author.active.workspace)).toBeUndefined());
        expect(revealPosts).toBe(0);
        await act(async () => render(null, resumed.host));
        resumed.room.close();
        await drain();
        author.runtime = await authorFixture.restart();
        await verify(author.runtime);
        const afterDiscard = await open(author, true);
        await afterDiscard.click("View earlier drafts");
        await vi.waitFor(() => expect(afterDiscard.text()).toContain("No earlier drafts on this page."));
        const afterDiscardObserver = await device(lead);
        await vi.waitFor(() => expect(readSession(afterDiscardObserver.room.entries())?.title).toBe("After the original workshop"));
        expect(afterDiscardObserver.room.entries().flatMap(e => e.value.kind === "idea" ? [e.value.text] : [])).toEqual(["Facilitator's baseline idea"]);
        expect(revealPosts).toBe(0);
      } else if (voting === "in transit") {
        // The real SDK stores a queued write and returns an optimistic entry.
        await vi.waitFor(() => expect(resumed.room.entries().some(e => e.value.kind === "idea" &&
          e.value.text === label && e.pending === true)).toBe(true));
        await vi.waitFor(() => expect(resumed.text()).not.toContain("Sharing 1 draft"));
        expect(await resumed.kv.get(key, author.active.workspace)).toMatchObject([{ text: label }]);
        const observer = await device(lead);
        expect(observer.room.entries().filter(e => e.value.kind === "idea")).toHaveLength(1);
        expect(revealPosts).toBe(1);
        await a.click("Close voting");
        await vi.waitFor(() => expect(readSession(a.room.entries())?.stage).toBe("decide"));
        await act(async () => render(null, resumed.host));
        resumed.room.close();
        await drain();
        const check = await open(author, true);
        await vi.waitFor(() => {
          expect(check.text()).toContain("Mini could not confirm whether they reached the workshop.");
          expect(check.host.querySelector<HTMLTextAreaElement>('[aria-label="Your unshared ideas"] textarea')?.value).toBe(label);
        });
        expect(readSession(check.room.entries())?.results?.map(r => r.text)).toEqual(["Facilitator's baseline idea"]);
        expect(await check.kv.get(key, author.active.workspace)).toMatchObject([{ text: label }]);
        expect(attemptedIdeaIds.size).toBe(1);
      } else if (voting === "open") {
        await vi.waitFor(() => expect(resumed.ideas()).toContain(label));
        const observer = await device(lead);
        expect(observer.room.entries().map(e => e.value)).toContainEqual({
          kind: "idea", session: session.id, author: author.self, text: label,
        });
        expect(observer.room.entries().filter(e => e.value.kind === "idea")).toHaveLength(2);
        await vi.waitFor(async () => expect(await resumed.kv.get(key, author.active.workspace)).toBeUndefined());
        expect(revealPosts).toBe(1);

        let releaseBallot!: () => void;
        pauseBallot = new Promise(resolve => { releaseBallot = resolve; });
        const baseline = "Facilitator's baseline idea";
        try {
          await a.click(`Vote for: ${baseline}`);
          await vi.waitFor(() => expect(ballotReached).toBe(true));
          expect(a.room.entries().find(e => e.value.kind === "ballot")?.pending).toBe(true);
          expect(a.text()).toContain("Waiting for Portal to confirm your ballot.");
          expect(a.text()).not.toContain("teammate voted so far");
          expect(a.button(`Remove your vote for: ${baseline}`)?.getAttribute("aria-pressed")).toBe("true");
          await a.click("Close voting");
          expect(a.text()).toContain("Wait for Mini to confirm pending ideas or votes before closing.");
          const remote = await device(author);
          expect(readSession(remote.room.entries())?.stage).toBe("vote");
          expect(remote.room.entries().some(e => e.value.kind === "ballot")).toBe(false);
        } finally {
          releaseBallot();
          pauseBallot = undefined;
        }
        const leadBallot = ballotId(session.id, facilitatorId);
        await vi.waitFor(() => {
          expect(a.room.get(leadBallot)?.pending).not.toBe(true);
          expect(a.text()).toContain("1 teammate voted so far");
        });
        resumed.resync();
        await vi.waitFor(() => expect(resumed.text()).toContain("1 teammate voted so far"));
        expect(leadBallotPosts).toBe(1);
        expect(authorBallotPosts).toBe(0);
        const original = must(a.room.get(leadBallot), "original counted ballot");
        const revisionPane = await device(lead);
        const changedChoice = must(revisionPane.room.entries().find(e => e.value.kind === "idea" && e.value.text === label), "later choice");
        expect(revisionPane.room.get(leadBallot)?.seq).toBe(original.seq);
        let releaseRevision!: () => void;
        ballotReached = false;
        pauseBallot = new Promise(resolve => { releaseRevision = resolve; });
        const revise = revisionPane.room.update(leadBallot, { kind: "ballot", session:session.id, ideas:[changedChoice.id] });
        let releaseAuthorBallot!: () => void;
        pauseAuthorBallot = new Promise(resolve => { releaseAuthorBallot = resolve; });
        try {
          await resumed.click(`Vote for: ${label}`);
          await vi.waitFor(() => {
            expect(authorBallotPosts).toBe(1);
            expect(ballotReached).toBe(true);
            expect(leadBallotPosts).toBe(2);
            expect(resumed.text()).toContain("Waiting for Portal to confirm your ballot.");
            expect(resumed.text()).not.toContain("teammate voted so far");
          });
          await a.click("Close voting");
          await vi.waitFor(() => expect(a.text()).toContain("Mini could not confirm this voting close."));
          expect(closePosts).toBe(1);
          await a.click("Check voting close");
          await vi.waitFor(() => expect(a.text()).toContain("Portal has closed this vote."));
          expect(closePosts).toBe(1);
          a.resync();
          await vi.waitFor(() => {
            expect(readSession(a.room.entries())?.stage).toBe("decide");
            expect(a.room.get(sessionId(facilitatorId))?.pending).not.toBe(true);
          });
          await a.click("Check counted ballot");
          await vi.waitFor(() => expect(a.text()).toContain("Portal counted this saved ballot in the frozen results."));
        } finally {
          releaseAuthorBallot();
          pauseAuthorBallot = undefined;
          releaseRevision();
          pauseBallot = undefined;
        }
        await revise;
        await vi.waitFor(() => {
          const revised = revisionPane.room.get(leadBallot);
          expect(revised?.seq).toBeGreaterThan(original.seq);
          expect(revised?.pending).not.toBe(true);
        });
        await vi.waitFor(() => {
          const saved = resumed.room.get(ballotId(session.id, authorId));
          expect(saved?.value).toMatchObject({ kind: "ballot" });
          expect(saved?.pending).not.toBe(true);
        });
        await act(async () => render(null, resumed.host));
        resumed.room.close();
        await drain();
        const votingPid = author.runtime.pid;
        author.runtime = await authorFixture.restart();
        expect(author.runtime.pid).not.toBe(votingPid);
        await verify(author.runtime);
        expect((await author.runtime.shell("GET", "/contexts")).active).toEqual(author.active);
        const final = await open(author, true);
        await vi.waitFor(() => {
          expect(final.host.querySelector('[aria-label="Your saved ballot"] li')?.textContent).toBe(label);
          expect(final.text()).toContain("The latest saved ballot can differ");
        });
        expect(readSession(final.room.entries())?.results?.map(r => [r.text, r.votes])).toEqual([[baseline, 1], [label, 0]]);
        expect(final.button(`Vote for: ${label}`)).toBeNull();
        wrongReceipt = true;
        await final.click("Check counted ballot");
        await vi.waitFor(() => expect(final.text()).toContain("Mini could not verify your ballot receipt."));
        await final.click("Check counted ballot");
        await vi.waitFor(() => expect(final.text()).toContain("Portal did not count a ballot from you"));
        expect(authorBallotPosts).toBe(1);
        expect(closePosts).toBe(1);
        expect(ballotReceipts.filter(r => r.actor === authorId).map(r =>
          (r.value as {countedBallotSeq: number | null}).countedBallotSeq)).toEqual([null, null]);

        await act(async () => render(null, a.host));
        a.room.close();
        revisionPane.room.close();
        observer.room.close();
        await drain();
        const leadPid = lead.runtime.pid;
        lead.runtime = await leadFixture.restart();
        expect(lead.runtime.pid).not.toBe(leadPid);
        await verify(lead.runtime);
        expect((await lead.runtime.shell("GET", "/contexts")).active).toEqual(lead.active);
        const reopenedLead = await open(lead);
        await vi.waitFor(() => expect(reopenedLead.host.querySelector('[aria-label="Your saved ballot"] li')?.textContent).toBe(label));
        expect(readSession(reopenedLead.room.entries())?.results?.map(r => [r.text, r.votes])).toEqual([[baseline, 1], [label, 0]]);
        await reopenedLead.click("Check counted ballot");
        await vi.waitFor(() => expect(reopenedLead.text()).toContain("Portal counted an earlier version of your ballot. The latest version shown here did not count."));
        expect(ballotReceipts.at(-1)).toMatchObject({ actor: facilitatorId, value: { countedBallotSeq: original.seq } });
        expect(leadBallotPosts).toBe(2);
        expect(closePosts).toBe(1);
      } else {
        await vi.waitFor(() => expect(resumed.text()).toContain("was not shared before voting closed"));
        const recovered = resumed.host.querySelector<HTMLTextAreaElement>('[aria-label="Your unshared ideas"] textarea');
        expect(recovered?.readOnly).toBe(true);
        expect(recovered?.value).toBe(label);
        expect(await resumed.kv.get(key, author.active.workspace)).toMatchObject([{ text: label }]);
        const observer = await open(lead);
        await vi.waitFor(() => expect(observer.text()).toContain("Frozen when voting closed."));
        expect(observer.host.querySelector('[aria-label="Your unshared ideas"]')).toBeNull();
        expect(observer.room.entries().filter(e => e.value.kind === "idea")).toHaveLength(1);
        expect(readSession(observer.room.entries())?.results?.map(row => row.text)).toEqual(["Facilitator's baseline idea"]);
        expect(revealPosts).toBe(0);
        expect(closePosts).toBe(0);
        expect(observer.button("Check counted ballot")).toBeNull();
      }
    } finally {
      await act(async () => { for (const h of hosts.splice(0)) { render(null, h); h.remove(); } });
      for (const room of rooms.splice(0)) room.close();
      await drain();
      await Promise.all([authorFixture.close(), leadFixture.close()]);
    }
  }, 22000);
});

describe("a facilitated workshop", () => {
  it("a second teammate on the same device cannot see or share the first teammate's unfinished ideas", async () => {
    const net = relay();
    const { a, b } = await startWorkshop(net);
    await b.addIdea("Ben's unfinished idea");
    expect(ideasIn(net)).toEqual([]);
    await act(async () => { render(null, b.host); b.room.close(); });

    const c = await join(net, "member", carl, undefined, b.kv);
    expect(c.text()).toContain("Your ideas");
    expect(c.text()).not.toContain("Ben's unfinished idea");
    await c.addIdea("Carl's own idea");
    await a.click("Open review and vote");
    await tick(50);
    expect(ideasIn(net)).toEqual(["Carl's own idea"]);

    await act(async () => { render(null, c.host); c.room.close(); });
    const returned = await join(net, "member", ben, undefined, b.kv);
    await tick(50);
    expect(returned.ideas()).toEqual(expect.arrayContaining(["Ben's unfinished idea", "Carl's own idea"]));
    const entries = [...net.room(WORKSHOP_ROOM).entries].filter(([id, e]) => id.startsWith("i:") && !e.tomb).map(([, e]) => e.value);
    expect(entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ text: "Ben's unfinished idea", author: ben }),
      expect.objectContaining({ text: "Carl's own idea", author: carl }),
    ]));
    expect(entries).toHaveLength(2);
  });

  it.each(["collecting", "voting"] as const)("protects an unfinished idea on an explicit Workshop Close while %s", async (stage) => {
    const net = relay();
    const { a, b } = await startWorkshop(net);
    const text = "  Keep this unfinished idea\n  exactly  ";
    const selector = stage === "collecting" ? "textarea[name=idea]" : 'textarea[aria-label="Unsaved idea text"]';
    await b.type("textarea[name=idea]", text);
    if (stage === "voting") await a.click("Open review and vote");
    const field = () => b.host.querySelector<HTMLTextAreaElement>(selector);
    await vi.waitFor(() => expect(field()?.value).toBe(text));
    const update = vi.spyOn(b.room, "update");
    const exchange = vi.spyOn(b.kv, "compareExchange");
    const before = net.room(WORKSHOP_ROOM).log.length;
    await b.click("Close workshop");
    expect(b.onClose).not.toHaveBeenCalled();
    expect(field()?.value).toBe(text);
    expect(b.host.querySelector('[role="alertdialog"]')).not.toBeNull();
    const stale = must(b.button("Discard idea and close"), "discard review");
    await b.click("Keep workshop open");
    await act(() => { stale.click(); });
    expect(b.onClose).not.toHaveBeenCalled();
    expect(field()?.value).toBe(text);
    await b.click("Close workshop");
    await b.click("Discard idea and close");
    expect(b.onClose).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
    expect(exchange).not.toHaveBeenCalled();
    expect(net.room(WORKSHOP_ROOM).log).toHaveLength(before);
    expect(a.text()).not.toContain("Keep this unfinished idea");
  });

  it("keeps a last-painted Add idea private after the facilitator's vote is confirmed", async () => {
    const net = relay();
    const { a, b } = await startWorkshop(net);
    const baseline = "Already saved before voting";
    const unsaved = "  Keep my later idea\n private, with exact spacing  ";
    await a.addIdea(baseline);
    await b.type('textarea[name="idea"]', unsaved);
    const add = must(b.button("Add idea"), "participant's collecting Add idea");
    expect(add.disabled).toBe(false);
    const authorKey = draftKey(must(sessionIn(net)).id, b.room.scope.key, ben.id);
    const exchange = vi.spyOn(b.kv, "compareExchange");
    const update = vi.spyOn(b.room, "update");
    let arrivedWhilePainted = false;
    const off = b.room.subscribe("change", () => {
      const vote = readSession(b.room.entries().filter(row => !row.pending && row.seq > 0));
      if (vote?.stage !== "vote" || arrivedWhilePainted || !add.isConnected || b.button("Add idea") !== add || add.disabled) return;
      // A click already arriving on this still-visible form shares the turn with the facilitator's room event.
      arrivedWhilePainted = true;
      add.click();
    });
    try {
      await a.click("Open review and vote");
      await vi.waitFor(() => expect(numberedIdea(a.room, baseline)).toBe(true));
      expect(arrivedWhilePainted).toBe(true);
      expect(b.button("Add idea")).toBeNull();
      expect(exchange).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      expect(b.host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Unsaved idea text"]')?.value).toBe(unsaved);
      expect(await b.kv.get(authorKey)).toBeUndefined();
      expect(ideasIn(net)).toEqual([baseline]);
    } finally { off(); }
  });

  it("keeps exact unfinished idea text private and copyable while the teammate moves the workshop on", async () => {
    const net = relay();
    const { a, b } = await startWorkshop(net);
    const shared = "A shorter guide";
    const unsaved = "  My unfinished idea\n  with its exact spacing  ";
    await a.addIdea(shared);
    await vi.waitFor(() => expect(b.button("Add idea")).not.toBeNull());
    const localSet = vi.spyOn(b.kv, "set");
    const localExchange = vi.spyOn(b.kv, "compareExchange");
    const localDelete = vi.spyOn(b.kv, "delete");
    const sharedUpdate = vi.spyOn(b.room, "update");
    const copyField = () => b.host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Unsaved idea text"]');
    const authorKey = draftKey(must(sessionIn(net), "collecting workshop").id, b.room.scope.key, ben.id);
    await b.type('textarea[name="idea"]', unsaved);
    expect(copyField()).toBeNull();
    expect(await b.kv.get(authorKey)).toBeUndefined();

    await a.click("Open review and vote");
    await vi.waitFor(() => expect(b.ideas()).toEqual([shared]));
    expect(b.button("Add idea")).toBeNull();
    expect(copyField()?.value, "Opening voting should not make unfinished text inaccessible").toBe(unsaved);
    expect(copyField()?.readOnly).toBe(true);
    expect(b.text()).toContain("not saved or shared");
    expect(a.host.querySelector('[aria-label="Unsaved idea text"]')).toBeNull();
    expect(ideasIn(net)).toEqual([shared]);
    await vi.waitFor(() => expect(numberedIdea(a.room, shared)).toBe(true));
    await a.click("Close voting");
    await vi.waitFor(() => expect(sessionIn(net)?.stage).toBe("decide"));
    expect(copyField()?.value).toBe(unsaved);
    expect(b.ideas()).toEqual([]);
    expect(ideasIn(net)).toEqual([shared]);
    expect(await b.kv.get(authorKey)).toBeUndefined();
    expect(localSet).not.toHaveBeenCalled();
    expect(localExchange).not.toHaveBeenCalled();
    expect(localDelete).not.toHaveBeenCalled();
    expect(sharedUpdate).not.toHaveBeenCalled();
  });

  it("does not show optimistic selections as shared voting totals", async () => {
    const net = relay();
    const { a, b } = await startWorkshop(net);
    await a.addIdea("Write a shorter guide");
    await a.click("Open review and vote");
    await vi.waitFor(() => expect(b.ideas()).toEqual(["Write a shorter guide"]));
    const workshop = net.room(WORKSHOP_ROOM);
    const session = must(sessionIn(net), "voting session");
    const totals = (member: typeof a) => member.host.querySelector('section[aria-labelledby="wk-ideas"]')?.textContent ?? "";
    workshop.pause();
    try {
      await b.click("Vote for: Write a shorter guide");
      await vi.waitFor(() => expect(workshop.waiting).toBe(1));
      expect(b.room.get(ballotId(session.id, ben.id))?.pending).toBe(true);
      expect(b.button("Remove your vote for: Write a shorter guide")?.getAttribute("aria-pressed")).toBe("true");
      expect(totals(b)).toContain("Waiting for Portal to confirm your ballot.");
      expect(totals(b)).not.toContain("voted so far");
      expect(totals(b)).not.toContain("Asha · 1 vote");
      expect(totals(a)).toContain("0 teammates voted so far");
      expect(workshop.entries.has(ballotId(session.id, ben.id))).toBe(false);
      await act(() => workshop.status("offline"));
      expect(b.button("Remove your vote for: Write a shorter guide")?.disabled).toBe(true);
      expect(b.room.get(ballotId(session.id, ben.id))?.pending).toBe(true);
      expect(totals(b)).toContain("Waiting for Portal to confirm your ballot.");
      await act(() => workshop.status("live"));

    } finally {
      await act(() => { workshop.resume(); });
    }
    await vi.waitFor(() => expect(totals(b)).toContain("1 teammate voted so far"));
    expect(totals(b)).not.toContain("Waiting for Portal");
    expect(totals(a)).toContain("1 teammate voted so far");
    expect(workshop.log.filter(op => op.op === "set" && op.id === ballotId(session.id, ben.id))).toHaveLength(1);
    workshop.refuseAfter(0);
    await b.click("Remove your vote for: Write a shorter guide");
    expect(b.text()).toContain("Your vote was not saved");
    expect(totals(b)).toContain("1 teammate voted so far");
    expect(totals(a)).toContain("1 teammate voted so far");

  });

  it.each(["add", "remove"] as const)("does not queue an offline attempt to %s a workshop vote", async action => {
    const net = relay();
    const { a, b } = await startWorkshop(net);
    const idea = "Keep workshop decisions reviewable";
    await a.addIdea(idea);
    await a.click("Open review and vote");
    const add = `Vote for: ${idea}`, remove = `Remove your vote for: ${idea}`;
    await vi.waitFor(() => expect(b.button(add)).not.toBeNull());
    const workshop = net.room(WORKSHOP_ROOM);
    const id = ballotId(must(sessionIn(net)).id, ben.id);
    if (action === "remove") {
      await b.click(add);
      await vi.waitFor(() => expect(a.room.get(id)?.value.kind).toBe("ballot"));
      await vi.waitFor(() => expect(b.button(remove)).not.toBeNull());
    }
    const label = action === "add" ? add : remove;
    const retained = must(b.button(label), "live ballot control");
    const writes = workshop.log.length;
    const update = vi.spyOn(b.room, "update");
    await act(() => {
      workshop.status("offline");
      expect(b.room.status).toBe("offline");
      retained.click(); // The network message can arrive just before the browser dispatches a click.
    });
    await vi.waitFor(() => expect(b.text()).toContain("Reconnect"));
    const disconnected = b.button(label);
    const disabled = disconnected?.disabled;
    if (disconnected) await act(() => { disconnected.click(); });
    await act(() => workshop.status("live"));
    await vi.waitFor(() => expect(b.room.status).toBe("live"));
    await vi.waitFor(() => expect(b.text()).not.toContain("Reconnect"));
    expect(workshop.log).toHaveLength(writes);
    expect(update).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(b.button(label)?.disabled).toBe(false));
    expect(disabled).toBe(true);
    await b.click(label);
    await vi.waitFor(() => expect(workshop.log).toHaveLength(writes + 1));
    expect(update).toHaveBeenCalledExactlyOnceWith(id, expect.objectContaining({
      kind: "ballot", ideas: action === "remove" ? [] : [expect.any(String)],
    }));
    await vi.waitFor(() => expect(a.text()).toContain(action === "remove" ? "0 teammates voted so far" : "1 teammate voted so far"));
  });

  it("cannot vote from a retained control after closing the workshop", async () => {
    const net = relay();
    const { a, b } = await startWorkshop(net);
    await a.addIdea("Keep release notes short");
    await a.click("Open review and vote");
    const label = "Vote for: Keep release notes short";
    await vi.waitFor(() => expect(b.button(label)).not.toBeNull());
    const retained = must(b.button(label), "vote button");
    const workshop = net.room(WORKSHOP_ROOM);
    const id = ballotId(must(sessionIn(net)).id, ben.id);

    await act(() => { must(b.button("Close workshop")).click(); retained.click(); });
    expect(workshop.log.filter(op => op.op === "set" && op.id === id)).toHaveLength(0);
    expect(a.text()).toContain("0 teammates voted so far");

    await act(() => render(null, b.host));
    const reopened = await mountWorkshop(b.room, b.kv, ben);
    await reopened.click(label);
    await vi.waitFor(() => expect(a.text()).toContain("1 teammate voted so far"));
    expect(workshop.log.filter(op => op.op === "set" && op.id === id)).toHaveLength(1);
  });

  it("keeps two rapid votes and does not toggle off a repeated Add vote click", async () => {
    const net = relay();
    const { a, b } = await startWorkshop(net);
    await a.addIdea("First rapid vote");
    await a.addIdea("Second rapid vote");
    await a.click("Open review and vote");
    await vi.waitFor(() => expect(b.ideas()).toEqual(["First rapid vote", "Second rapid vote"]));
    const voteA = must(b.button("Vote for: First rapid vote"), "first vote button");
    const voteB = must(b.button("Vote for: Second rapid vote"), "second vote button");
    const workshop = net.room(WORKSHOP_ROOM);
    const s = must(sessionIn(net), "active workshop");
    const id = ballotId(s.id, ben.id);
    workshop.pause();
    try {
      await act(() => { voteA.click(); voteA.click(); voteB.click(); });
      expect(workshop.waiting).toBe(1);
    } finally { workshop.resume(); }
    await vi.waitFor(() => expect(b.button("Remove your vote for: Second rapid vote")).not.toBeNull());
    await vi.waitFor(() => expect(a.text()).toContain("1 teammate voted so far"));
    expect(b.button("Remove your vote for: First rapid vote")).not.toBeNull();
    const writes = workshop.log.filter(op => op.op === "set" && op.id === id);
    expect(writes).toHaveLength(2);
    expect((workshop.entries.get(id)?.value as { ideas: string[] }).ideas).toHaveLength(2);
  });

  it.each(["restore editor", "remove access", "change account", "stay editor"] as const)(
    "keeps an unfinished workshop idea copyable only for its original readable author (%s)", async next => {
      const net = relay();
      const { a, b } = await startWorkshop(net);
      const text = "  Keep this private idea\n  with exact spacing  ";
      const editor = 'textarea[name="idea"]';
      const copy = () => b.host.querySelector<HTMLTextAreaElement>('[aria-label="Unsaved idea text"]');
      const workshop = net.room(WORKSHOP_ROOM);
      const round = must(sessionIn(net), "collecting workshop");
      const updates = vi.spyOn(b.room, "update");
      const saves = vi.spyOn(b.kv, "set");
      const exchanges = vi.spyOn(b.kv, "compareExchange");
      const writes = workshop.log.length;
      await b.type(editor, text);
      if (next === "stay editor") {
        expect(copy()).toBeNull();
      } else {
        await act(() => { b.setScope(teamScope("viewer", ben)); });
        await vi.waitFor(() => expect(b.text()).toContain("your role here is view-only"));
        expect(copy()?.value, "copy exact unsent text after view-only transition").toBe(text);
        expect(copy()?.readOnly).toBe(true);
        expect(b.host.querySelector(editor)).toBeNull();
        expect(b.button("Add idea")).toBeNull();
        expect(a.host.querySelector('[aria-label="Unsaved idea text"]')).toBeNull();
        expect(a.text()).not.toContain("Keep this private idea");
        await b.click("Close workshop");
        expect(b.button("Discard idea and close")).not.toBeNull();
        expect(b.onClose).not.toHaveBeenCalled();
        await b.click("Keep workshop open");
        expect(copy()?.value).toBe(text);
        if (next === "remove access") {
          await act(() => { workshop.status("access-removed"); });
          await vi.waitFor(() => expect(b.text()).toContain("Workshop is no longer available here."));
        } else if (next === "change account") {
          const accountScope = { ...teamScope("viewer", ben), account: "another-account" };
          await act(() => { b.setScope({ ...accountScope, key: collabScopeKey("workspace", accountScope) }); });
          await vi.waitFor(() => expect(copy()).toBeNull());
        } else {
          await act(() => { b.setScope(teamScope("member", ben)); });
          await vi.waitFor(() => expect(b.host.querySelector<HTMLTextAreaElement>(editor)?.value).toBe(text));
        }
      }
      if (next === "remove access" || next === "change account") {
        expect(copy()).toBeNull();
        expect(b.host.querySelector(editor)).toBeNull();
      } else {
        const restored = b.host.querySelector<HTMLTextAreaElement>(editor);
        expect(restored?.value).toBe(text);
        expect(restored?.readOnly).toBe(false);
      }
      expect(await b.kv.get(draftKey(round.id, b.room.scope.key, ben.id))).toBeUndefined();
      expect(workshop.log).toHaveLength(writes);
      expect(ideasIn(net)).toEqual([]);
      expect(updates).not.toHaveBeenCalled();
      expect(saves).not.toHaveBeenCalled();
      expect(exchanges).not.toHaveBeenCalled();
    },
  );

  it.each(["still voting", "voting closed"] as const)("scopes a late vote failure to the voting stage (%s)", async stage => {
    const net = relay();
    const { a, b } = await startWorkshop(net);
    const idea = "Keep the final vote readable";
    await a.addIdea(idea);
    await a.click("Open review and vote");
    await vi.waitFor(() => expect(b.button("Vote for: " + idea)?.disabled).toBe(false));
    const workshop = net.room(WORKSHOP_ROOM);
    const round = must(sessionIn(net));
    const id = ballotId(round.id, ben.id);
    let refuse!: (error: Error) => void;
    const held = new Promise<Awaited<ReturnType<typeof b.room.update>>>((_, reject) => { refuse = reject; });
    const update = vi.spyOn(b.room, "update").mockReturnValueOnce(held);
    try {
      await b.click("Vote for: " + idea);
      expect(update).toHaveBeenCalledExactlyOnceWith(id, expect.objectContaining({ kind: "ballot", session: round.id }));
      if (stage === "voting closed") {
        await a.click("Close voting");
        await vi.waitFor(() => expect(b.host.querySelector('[aria-label="Results"]')).not.toBeNull());
        expect(sessionIn(net)).toMatchObject({ id: round.id, stage: "decide" });
      }
      const result = b.host.querySelector('[aria-label="Results"]')?.textContent;
      const writes = workshop.log.length;
      await act(async () => {
        refuse(new Error("Synthetic ballot refusal"));
        await held.catch(() => undefined);
      });

      if (stage === "voting closed") {
        expect(b.text()).not.toContain("Your vote was not saved");
        expect(b.host.querySelector('[aria-label="Results"]')?.textContent).toBe(result);
        expect(b.button("Vote for: " + idea)).toBeNull();
        expect(workshop.log).toHaveLength(writes);
        expect(workshop.entries.has(id)).toBe(false);
        expect(update).toHaveBeenCalledTimes(1);
      } else {
        expect(b.text()).toContain("Your vote was not saved: Synthetic ballot refusal");
        expect(workshop.log).toHaveLength(writes);
        expect(workshop.entries.has(id)).toBe(false);
        await b.click("Vote for: " + idea);
        await vi.waitFor(() => expect(workshop.entries.get(id)?.value).toMatchObject({ kind: "ballot", session: round.id }));
        expect(workshop.log).toHaveLength(writes + 1);
        expect(update).toHaveBeenCalledTimes(2);
      }
    } finally { refuse(new Error("Fixture finished")); }
  });

  it("does not cast a Canvas Workshop vote for an optimistic idea awaiting sharing confirmation", async () => {
    const net = relay();
    const workshop = net.room(WORKSHOP_ROOM), open = workshop.driver;
    let reached = 0;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(workshop, "driver").mockImplementation(ctx => {
      const driver = open(ctx);
      return { ...driver, send: async ops => {
        if (ctx.scope.self?.id === ben.id && ops.some(op => op.op === "set" && op.id.startsWith("i:"))) {
          reached++;
          await held;
        }
        return driver.send(ops);
      } };
    });
    const { a, b } = await startWorkshop(net);
    const ready = "A confirmed idea from the facilitator", pending = "Still waiting to share";
    await a.addIdea(ready);
    await b.addIdea(pending);
    try {
      await a.click("Open review and vote");
      await vi.waitFor(() => expect(reached).toBe(1));
      await vi.waitFor(() => expect(numberedIdea(b.room, ready)).toBe(true));
      const local = b.room.entries().find(row => row.value.kind === "idea" && row.value.text === pending);
      expect(local?.pending).toBe(true);
      expect(a.ideas()).not.toContain(pending);
      const confirmed = must(b.room.entries().find(row => row.value.kind === "idea" && row.value.text === ready));
      const update = vi.spyOn(b.room, "update");
      const ballots = () => update.mock.calls.filter(([id]) => id.startsWith("v:"));
      const target = must(b.button("Vote for: " + pending));
      // An ordinary button activation must not create an entry for the unconfirmed idea.
      await act(() => { target.click(); });
      expect(ballots(), "the local optimistic idea is not yet eligible for a shared vote").toHaveLength(0);
      expect(target.disabled).toBe(true);
      expect(b.button("Vote for: " + ready)?.disabled).toBe(false);
      await b.click("Vote for: " + ready);
      expect(ballots()).toHaveLength(1);
      expect(ballots()[0]?.[1]).toMatchObject({ kind: "ballot", ideas: [confirmed.id] });

      await act(() => release());
      await vi.waitFor(() => expect(numberedIdea(b.room, pending)).toBe(true));
      await b.click("Vote for: " + pending);
      expect(ballots()).toHaveLength(2);
      expect(ballots()[1]?.[1]).toMatchObject({ kind: "ballot", ideas: [confirmed.id, local?.id] });
      const ballot = ballotId(must(sessionIn(net)).id, ben.id);
      await vi.waitFor(() => expect(workshop.entries.get(ballot)?.value).toMatchObject({ ideas: [confirmed.id, local?.id] }));
      expect(reached).toBe(1);
    } finally { release(); }
  });

  it("can check the frozen counted ballot while a newer private ballot awaits confirmation", async () => {
    const net = relay();
    const workshop = net.room(WORKSHOP_ROOM);
    const open = workshop.driver;
    let holdLater = false, held = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(workshop, "driver").mockImplementation(ctx => {
      const driver = open(ctx);
      return { ...driver, send: async ops => {
        if (holdLater && ctx.scope.self?.id === ben.id && ops.some(op => op.op === "set" && op.id.startsWith("v:"))) {
          held++;
          await gate;
        }
        return driver.send(ops);
      } };
    });
    const { a, b } = await startWorkshop(net);
    await a.addIdea("Earlier choice");
    await a.addIdea("Late choice");
    await a.click("Open review and vote");
    await vi.waitFor(() => expect(b.ideas()).toEqual(["Earlier choice", "Late choice"]));
    await b.click("Vote for: Earlier choice");
    const session = must(sessionIn(net)), ballot = ballotId(session.id, ben.id);
    const counted = must(workshop.entries.get(ballot)).seq;
    holdLater = true;
    try {
      await b.click("Vote for: Late choice");
      await vi.waitFor(() => expect(held).toBe(1));
      await a.click("Close voting");
      const frozen = must(sessionIn(net));
      const seal = `voteclose_${"b".repeat(32)}`;
      await act(async () => {
        await a.room.update(sessionId(asha.id), { ...frozen, voteCloseSeal: seal } satisfies Session);
      });
      const route = vi.fn();
      const request: PortalRequest = async <T,>(method: string, path: string) => {
        route(method, path);
        return { workshopId: session.id, seal, countedBallotSeq: counted } as T;
      };
      const view = await mountWorkshop(b.room, b.kv, ben, undefined, undefined, undefined, request);
      const own = () => view.host.querySelector('[aria-label="Your saved ballot"]');
      await vi.waitFor(() => expect(own()?.textContent).toContain("Waiting for Portal to confirm your latest saved ballot."));
      expect(own()?.textContent).not.toContain("Reconnect");
      expect(own()?.querySelector("li")).toBeNull();
      const writes = workshop.log.length;
      await view.click("Check counted ballot");
      await vi.waitFor(() => expect(own()?.textContent).toContain("Portal counted a ballot from you. That version is not shown here."));
      expect(route).toHaveBeenCalledExactlyOnceWith("GET", expect.stringContaining("/workshop-ballot-receipt?"));
      expect(workshop.log).toHaveLength(writes);
      expect(sessionIn(net)?.results).toEqual(frozen.results);
      await act(() => release());
      await vi.waitFor(() => expect([...own()!.querySelectorAll("li")].map(el => el.textContent)).toEqual(["Earlier choice", "Late choice"]));
      expect(sessionIn(net)?.results).toEqual(frozen.results);
      expect(workshop.log).toHaveLength(writes + 1);
      expect(held).toBe(1);
    } finally { release(); }
  });

  it("distinguishes my saved ballot from the frozen totals after a late change and reconnect", async () => {
    const net = relay();
    const { a, b, board } = await startWorkshop(net);
    await a.addIdea("Earlier choice");
    await a.addIdea("Late choice");
    await a.click("Open review and vote");
    await vi.waitFor(() => expect(b.ideas()).toEqual(["Earlier choice", "Late choice"]));
    await b.click("Vote for: Earlier choice");
    const workshop = net.room(WORKSHOP_ROOM);
    workshop.hold(ben.id);
    await a.click("Close voting");
    const frozen = must(sessionIn(net), "frozen session");
    expect(frozen.results?.map(r => [r.text, r.votes])).toEqual([["Earlier choice", 1], ["Late choice", 0]]);
    // Ben has not heard that the facilitator closed voting. A later save must not imply inclusion.
    await b.click("Vote for: Late choice");
    expect(workshop.entries.get(ballotId(frozen.id, ben.id))?.value).toMatchObject({ ideas: frozen.results?.map(r => r.idea) });
    expect(sessionIn(net)).toEqual(frozen);
    const writes = workshop.log.length;
    await act(async () => { render(null, b.host); b.room.close(); });

    const reopened = await join(net, "member", ben, undefined, b.kv);
    const neighbor = await join(net, "member", carl, undefined, b.kv);
    const personal = (root: HTMLElement) => root.querySelector('section[aria-label="Your saved ballot"]');
    expect(personal(reopened.host)?.textContent).toContain("Mini can’t tell whether this version was counted");
    expect([...personal(reopened.host)!.querySelectorAll("li")].map(el => el.textContent)).toEqual(["Earlier choice", "Late choice"]);
    expect(personal(neighbor.host)).toBeNull();
    expect(reopened.button("Vote for: Late choice")).toBeNull();
    expect(workshop.log).toHaveLength(writes);
    expect(board.tasks).toEqual([]);

    await act(async () => { workshop.status("offline"); });
    expect(personal(reopened.host)?.textContent).toContain("Reconnect to check your latest saved ballot");
    expect(personal(reopened.host)?.querySelector("li")).toBeNull();
    expect(workshop.log).toHaveLength(writes);
  });

  it("reviews closing an unpublished Workshop decision form without losing or sharing its edits", async () => {
    const net = relay();
    const { a, b, board } = await startWorkshop(net);
    const idea = "An onboarding checklist";
    await b.addIdea(idea);
    await a.click("Open review and vote");
    await vi.waitFor(() => expect(b.ideas()).toEqual([idea]));
    await b.click(`Vote for: ${idea}`);
    await a.click("Close voting");
    const title = () => a.host.querySelector<HTMLInputElement>('input[aria-label="Follow-up 1 title"]');
    const owner = () => a.host.querySelector<HTMLSelectElement>('select[aria-label="Follow-up 1 owner"]');
    await a.type('input[aria-label="Follow-up 1 title"]', "Keep this private follow-up");
    await a.choose('select[aria-label="Follow-up 1 owner"]', ben.id);
    const writes = net.room(WORKSHOP_ROOM).log.length;
    await a.click("Close workshop");
    expect(a.onClose).not.toHaveBeenCalled();
    expect(a.text()).toContain("Close without keeping your decision draft?");
    const stale = must(a.button("Discard decision draft and close"));
    await a.click("Keep workshop open");
    await act(() => stale.click());
    expect(a.onClose).not.toHaveBeenCalled();
    expect(title()?.value).toBe("Keep this private follow-up");
    expect(owner()?.value).toBe(ben.id);
    await a.click("Close workshop");
    await a.click("Discard decision draft and close");
    expect(a.onClose).toHaveBeenCalledTimes(1);
    expect(net.room(WORKSHOP_ROOM).log).toHaveLength(writes);
    expect(board.tasks).toEqual([]);
  });

  it("takes two teammates from private ideas to a published decision with assigned tasks, in the list view", async () => {
    const net = relay();
    const { a, b, board } = await startWorkshop(net);
    const v = await join(net, "viewer", vera);
    expect(sessionIn(net)).toMatchObject({ title: "Which onboarding fix do we ship first?", stage: "collect", facilitator: asha });
    expect(b.text()).toContain("Facilitated by Asha");

    // Ideas: drafts stay on each device; the room, and so every other client, has none of them.
    await b.addIdea("An onboarding checklist");
    await b.addIdea("Shorter signup form");
    await a.addIdea("Sample project on first run");
    expect(ideasIn(net)).toEqual([]);
    expect(b.kv.store.get(draftKey(must(sessionIn(net), "session").id, b.room.scope.key, ben.id))).toHaveLength(2);
    expect(a.text()).not.toContain("An onboarding checklist");
    expect(v.text()).not.toContain("Sample project");
    expect(v.text()).toContain("your role here is view-only");
    expect(v.host.querySelector('section[aria-labelledby="wk-drafts"]')).toBeNull();

    // Only the facilitator moves the workshop on. Ben is offered no control, and going round the panel does not help:
    // the portal lets any member write the room, so what it accepts from him must not count as Asha's workshop.
    expect(b.button("Open review and vote")).toBeNull();
    const before = sessionIn(net)!;
    const early = { ...before, stage: "vote", opened: { ...before.opened, vote: Date.now() }, results: [], voters: 0 } satisfies Session;
    await act(async () => { await b.room.arrange({ session: early } as never); });   // where the draft kept the session
    await act(async () => { await b.room.update(sessionId(ben.id), { ...early, facilitator: asha }).catch(() => {}); });
    await tick();
    for (const who of [a, b, v]) expect(who.host.querySelector('[aria-current="step"]')?.textContent).toBe("Ideas");
    expect(sessionIn(net)).toEqual(before);
    expect(net.room(WORKSHOP_ROOM).entries.has(sessionId(ben.id))).toBe(false);   // the validator refused it on his device

    // Review and vote: every draft is shared once, by its author, and each device forgets its drafts.
    await a.click("Open review and vote");
    await tick(40);
    expect(ideasIn(net)).toEqual(["An onboarding checklist", "Sample project on first run", "Shorter signup form"]);
    expect(b.kv.store.size).toBe(0);
    expect(a.kv.store.size).toBe(0);
    // Oldest first, in the order the room took them (which device reveals first is a matter of timing).
    const bySeq = [...net.room(WORKSHOP_ROOM).entries].filter(([id]) => id.startsWith("i:")).sort(([, x], [, y]) => x.seq - y.seq)
      .map(([, e]) => (e.value as { text: string }).text);
    expect(bySeq.slice().sort()).toEqual(["An onboarding checklist", "Sample project on first run", "Shorter signup form"]);
    expect(v.ideas()).toEqual(bySeq);
    expect(v.button("Vote for: An onboarding checklist")).toBeNull();

    await b.click("Vote for: An onboarding checklist");
    await a.click("Vote for: An onboarding checklist");
    await a.click("Vote for: Sample project on first run");
    expect(v.text()).toContain("2 teammates voted so far");
    await expect(v.room.update(`v:${sessionIn(net)!.id}:${vera.id}`, { kind: "ballot", session: sessionIn(net)!.id, ideas: [] })).rejects.toSatisfy(isCollabPermissionError);

    // Decide: the results freeze; only the facilitator can publish.
    await a.click("Close voting");
    const frozen = sessionIn(net)!;
    expect(frozen.stage).toBe("decide");
    expect(frozen.results!.map((r) => [r.text, r.votes])).toEqual([["An onboarding checklist", 2], ["Sample project on first run", 1], ["Shorter signup form", 0]]);
    expect(b.text()).toContain("Waiting for Asha to publish the decision");
    expect(b.button("Publish decision and tasks")).toBeNull();

    await a.type('input[aria-label="Follow-up 1 title"]', "Write the checklist copy");
    await a.choose('select[aria-label="Follow-up 1 owner"]', ben.id);
    await a.click("Add follow-up");
    await a.type('input[aria-label="Follow-up 2 title"]', "Put the checklist in the first-run flow");
    await a.choose('select[aria-label="Follow-up 2 owner"]', asha.id);
    await a.click("Publish decision and tasks");
    await tick(40);

    // Published: one decision record and its follow-ups on the board, assigned, with no card copied by hand.
    expect(board.tasks.map((t) => [t.title, t.assignee, t.labels])).toEqual([
      ["Write the checklist copy", "user:usr_ben", ["Workshop"]],
      ["Put the checklist in the first-run flow", "user:usr_asha", ["Workshop"]],
      ["An onboarding checklist", "user:usr_asha", ["Decision", "Workshop"]],
    ]);
    expect(board.tasks[2].notes).toContain("- An onboarding checklist (Ben; 2 votes) - chosen");
    expect(board.tasks[2].notes).toContain("- Write the checklist copy - Ben (task tsk_1)");
    const done = sessionIn(net)!;
    expect(done.stage).toBe("published");
    expect(done.publication).toMatchObject({ state: "published", by: asha, decisionTask: { id: "tsk_3" } });
    for (const who of [a, b, v]) {
      expect(who.text()).toContain('Decision "An onboarding checklist" is task tsk_3');
      expect(who.text()).toContain("Write the checklist copy");
      expect(who.text()).toContain("Ben · task tsk_1");
    }
  });

  it("keeps two private ideas written in separate panes of the same device and reveals each once", async () => {
    const net = relay();
    const { a, b } = await startWorkshop(net);
    const second = await join(net, "member", ben, undefined, b.kv);
    await b.addIdea("First pane idea");
    // The second pane opened before the first save and still has the old empty list.
    await second.addIdea("Second pane idea");
    const key = draftKey(must(sessionIn(net), "session").id, b.room.scope.key, ben.id);
    expect(b.kv.store.get(key)).toMatchObject([{ text: "First pane idea" }, { text: "Second pane idea" }]);
    await act(async () => { render(null, second.host); });
    second.room.close();
    expect(ideasIn(net)).toEqual([]);
    expect(a.text()).not.toContain("First pane idea");
    expect(a.text()).not.toContain("Second pane idea");
    await a.click("Open review and vote");
    await tick(40);
    expect(ideasIn(net)).toEqual(["First pane idea", "Second pane idea"]);
    expect(b.kv.store.has(draftKey(must(sessionIn(net), "session").id, b.room.scope.key, ben.id))).toBe(false);
  });

  it("keeps only the current workshop idea privately when Add is clicked twice before repaint", async () => {
    const net = relay();
    const { a, b } = await startWorkshop(net);
    const box = must(b.host.querySelector<HTMLTextAreaElement>('section[aria-labelledby="wk-drafts"] textarea'), "idea field");
    await b.type('section[aria-labelledby="wk-drafts"] textarea', "Earlier wording");
    const button = must(b.button("Add idea"), "Add idea");
    await act(() => {
      box.value = "Final private idea";
      box.dispatchEvent(new Event("input", { bubbles: true }));
      button.click();
      button.click();
    });
    const session = must(sessionIn(net), "workshop session");
    const key = draftKey(session.id, b.room.scope.key, ben.id);
    await vi.waitFor(() => expect(b.kv.store.get(key)).toMatchObject([{ text: "Final private idea" }]));
    expect(ideasIn(net)).toEqual([]);
    expect(a.text()).not.toContain("Final private idea");
  });

  it("keeps unfinished workshop idea text off the device's saved list and out of the team's vote", async () => {
    const net = relay();
    const { a, b } = await startWorkshop(net);
    const selector = 'section[aria-labelledby="wk-drafts"] textarea';
    await b.type(selector, "おんぼ");
    const box = must(b.host.querySelector<HTMLTextAreaElement>(selector), "idea field");
    const add = must(b.button("Add idea"), "Add idea");
    const key = draftKey(must(sessionIn(net), "session").id, b.room.scope.key, ben.id);
    await act(() => {
      box.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      add.click();
    });
    await tick();
    expect(b.kv.store.get(key)).toBeUndefined();
    expect(box.value).toBe("おんぼ");
    expect(ideasIn(net)).toEqual([]);

    const finished = "オンボーディングを改善する";
    await act(() => {
      box.value = finished;
      box.dispatchEvent(new Event("compositionend", { bubbles: true }));
      add.click();
    });
    await vi.waitFor(() => expect(b.kv.store.get(key)).toMatchObject([{ text: finished }]));
    expect(ideasIn(net)).toEqual([]);
    expect(a.text()).not.toContain(finished);
    await a.click("Open review and vote");
    await vi.waitFor(() => expect(a.ideas()).toEqual([finished]));
    expect(ideasIn(net)).toEqual([finished]);
  });

  it.each(["saved", "refused"] as const)("waits for the local Workshop idea save before offering Close (%s)", async outcome => {
    const net = relay();
    const { a, b } = await startWorkshop(net);
    const field = 'textarea[name="idea"]';
    const draft = "  An idea still saving locally\nwith exact spacing  ";
    const round = must(sessionIn(net), "active workshop");
    const key = draftKey(round.id, b.room.scope.key, ben.id);
    const writes = net.room(WORKSHOP_ROOM).log.length;
    const original = b.kv.compareExchange.bind(b.kv);
    let release!: () => void, entered!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const started = new Promise<void>(resolve => { entered = resolve; });
    const save = vi.spyOn(b.kv, "compareExchange").mockImplementationOnce(async (...args) => {
      entered();
      await hold;
      if (outcome === "refused") throw new Error("Fixture local save refused");
      return original(...args);
    });
    await b.type(field, draft);
    await b.click("Add idea");
    await started;
    try {
      await b.click("Close workshop");
      expect(b.text(), "must not offer to discard while the exact local save is held")
        .toContain("Wait for this idea to finish saving on this device before closing Workshop.");
      expect(b.button("Discard idea and close")).toBeNull();
      expect(b.onClose).not.toHaveBeenCalled();
      expect(await b.kv.get(key)).toBeUndefined();
      expect(net.room(WORKSHOP_ROOM).log).toHaveLength(writes);
    } finally { await act(async () => { release(); await hold; }); }

    await vi.waitFor(() => expect(b.text()).not.toContain("Wait for this idea to finish saving"));
    expect(save).toHaveBeenCalledTimes(1);
    if (outcome === "saved") {
      await vi.waitFor(() => expect(b.host.querySelector<HTMLTextAreaElement>(field)?.value).toBe(""));
      expect(await b.kv.get(key)).toMatchObject([{ text: draft.trim() }]);
      await b.click("Close workshop");
      expect(b.onClose).toHaveBeenCalledOnce();
    } else {
      expect(b.host.querySelector<HTMLTextAreaElement>(field)?.value).toBe(draft);
      expect(await b.kv.get(key)).toBeUndefined();
      await b.click("Close workshop");
      expect(b.button("Discard idea and close")).not.toBeNull();
      expect(b.onClose).not.toHaveBeenCalled();
      await b.click("Discard idea and close");
      expect(b.onClose).toHaveBeenCalledOnce();
    }
    expect(net.room(WORKSHOP_ROOM).log).toHaveLength(writes);
    expect(ideasIn(net)).toEqual([]);
    expect(a.text()).not.toContain("An idea still saving locally");
  });

  it.each(["open", "closed"])("keeps both ballots consistent when a held draft save finishes with voting %s", async (voting) => {
    const net = relay();
    const { a, b, board } = await startWorkshop(net);
    const early = "Already saved idea";
    const held = "Idea with a delayed device save";
    const key = draftKey(must(sessionIn(net), "session").id, b.room.scope.key, ben.id);
    await b.addIdea(early);

    let release!: () => void;
    let started!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const saving = new Promise<void>(resolve => { started = resolve; });
    const save = b.kv.compareExchange.bind(b.kv);
    let delayed = false;
    vi.spyOn(b.kv, "compareExchange").mockImplementation(async (k, expected, replacement) => {
      if (!delayed && k === key && Array.isArray(replacement) && replacement.some(d => d.text === held)) {
        delayed = true;
        started();
        await waiting;
      }
      return save(k, expected, replacement);
    });
    await b.type('section[aria-labelledby="wk-drafts"] textarea', held);
    await b.click("Add idea");
    await saving;
    try {
      expect(ideasIn(net)).toEqual([]);
      expect(a.text()).not.toContain(held);
      expect(b.kv.store.get(key)).toMatchObject([{ text: early }]);

      await a.click("Open review and vote");
      await vi.waitFor(() => {
        expect(ideasIn(net)).toEqual([early]);
        expect(a.ideas()).toEqual([early]);
        expect(b.ideas()).toEqual([early]);
      });
      if (voting === "closed") {
        await a.click("Close voting");
        expect(sessionIn(net)?.results?.map(row => row.text)).toEqual([early]);
      }
    } finally {
      await act(async () => { release(); });
    }

    if (voting === "open") {
      await vi.waitFor(() => {
        expect(a.ideas()).toEqual([early, held]);
        expect(b.ideas()).toEqual([early, held]);
        expect(b.kv.store.has(key)).toBe(false);
      });
      expect(ideasIn(net)).toEqual([early, held]);
    } else {
      await vi.waitFor(() => expect(b.text()).toContain("was not shared before voting closed"));
      expect(ideasIn(net)).toEqual([early]);
      expect(a.text()).not.toContain(held);
      expect(b.kv.store.get(key)).toMatchObject([{ text: held }]);
      expect(sessionIn(net)?.results?.map(row => row.text)).toEqual([early]);
    }
    expect(board.tasks).toEqual([]);
  });

  it.each(["open", "closed"] as const)("checks that voting is %s again after the already-started private idea read", async (voting) => {
    const net = relay();
    const { a, b, board } = await startWorkshop(net);
    const early = "Already shared voting option";
    const privateIdea = "Another teammate's draft still on their device";
    const session = must(sessionIn(net), "session");
    const key = draftKey(session.id, b.room.scope.key, ben.id);
    await a.addIdea(early);
    await b.addIdea(privateIdea);
    await vi.waitFor(() => expect(b.kv.store.get(key)).toMatchObject([{ text: privateIdea }]));

    const get = b.kv.get.bind(b.kv);
    let read = false;
    let release = () => {};
    const blocked = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(b.kv, "get").mockImplementation(async name => {
      if (name === key && !read) { read = true; await blocked; }
      return get(name);
    });
    const updates = vi.spyOn(b.room, "update");
    await a.click("Open review and vote");
    await vi.waitFor(() => {
      expect(read).toBe(true);
      expect(a.ideas()).toEqual([early]);
    });
    expect(updates).not.toHaveBeenCalled();

    if (voting === "closed") {
      await vi.waitFor(() => expect(numberedIdea(a.room, early)).toBe(true));
      await a.click("Close voting");
      await vi.waitFor(() => expect(readSession(b.room.entries())?.stage).toBe("decide"));
      expect(sessionIn(net)?.results?.map(row => row.text)).toEqual([early]);
    }
    const writes = net.room(WORKSHOP_ROOM).log.length;
    await act(() => { release(); });
    await tick();
    if (voting === "closed") {
      expect(updates, "no private idea should be dispatched after the facilitator closes the vote").not.toHaveBeenCalled();
      expect(net.room(WORKSHOP_ROOM).log).toHaveLength(writes);
      expect(ideasIn(net)).toEqual([early]);
      expect(a.text()).not.toContain(privateIdea);
      expect(b.kv.store.get(key)).toMatchObject([{ text: privateIdea }]);
      expect(b.host.querySelector<HTMLTextAreaElement>('[aria-label="Your unshared ideas"] textarea')?.value).toBe(privateIdea);
    } else {
      await vi.waitFor(() => expect(ideasIn(net)).toEqual([early, privateIdea]));
      expect(updates).toHaveBeenCalledTimes(1);
      expect(net.room(WORKSHOP_ROOM).log).toHaveLength(writes + 1);
      await vi.waitFor(() => expect(b.kv.store.has(key)).toBe(false));
    }
    expect(board.tasks).toEqual([]);
  });

  it.each([false, true])("reports an empty Workshop vote only from a live settled room (cached idea: %s)", async withIdea => {
    const net = relay();
    const { a, b } = await startWorkshop(net);
    const idea = "A previously confirmed workshop idea";
    if (withIdea) await a.addIdea(idea);
    await a.click("Open review and vote");
    const workshop = net.room(WORKSHOP_ROOM);
    const empty = "No ideas have been shared yet.";
    await vi.waitFor(() => {
      if (withIdea) expect(b.ideas()).toEqual([idea]);
      else expect(b.text()).toContain(empty);
    });
    const writes = workshop.log.length;
    await act(() => { workshop.status("offline"); });
    await vi.waitFor(() => expect(b.text()).toContain("Reconnect to see the current voting totals."));
    expect(b.text()).not.toContain(empty);
    expect(b.ideas()).toEqual(withIdea ? [idea] : []);
    await act(() => { workshop.status("live"); });
    await vi.waitFor(() => expect(b.text()).not.toContain("Reconnect to see the current voting totals."));
    expect(b.text().includes(empty)).toBe(!withIdea);
    expect(workshop.log).toHaveLength(writes);
  });

  it("shares a teammate's drafts once after a reconnect across the stage change, and lets a late joiner vote", async () => {
    const net = relay();
    const { a, b } = await startWorkshop(net);
    await b.addIdea("An onboarding checklist");

    // Ben's connection stalls while the vote opens: he still sees ideas, and nothing of his reaches the room.
    net.room(WORKSHOP_ROOM).hold(ben.id);
    await a.click("Open review and vote");
    expect(sessionIn(net)!.stage).toBe("vote");
    expect(b.text()).toContain("Your ideas");
    expect(ideasIn(net)).toEqual([]);

    // Back online: Ben catches up with the stage and his draft is shared, once, however often it is retried.
    await act(async () => { net.room(WORKSHOP_ROOM).release(ben.id); });
    await tick(40);
    expect(ideasIn(net)).toEqual(["An onboarding checklist"]);
    expect(b.kv.store.size).toBe(0);
    const sid = sessionIn(net)!.id;
    const draftId = [...net.room(WORKSHOP_ROOM).entries.keys()].find((k) => k.startsWith("i:"))!.split(":")[2];
    await b.kv.set(draftKey(sid, b.room.scope.key, ben.id), [{ id: draftId, text: "An onboarding checklist", at: 1 }]);
    await act(async () => { net.room(WORKSHOP_ROOM).status("offline"); });
    await act(async () => { net.room(WORKSHOP_ROOM).status("live"); });
    await tick(40);
    expect(ideasIn(net)).toEqual(["An onboarding checklist"]);

    // Carl joins after the vote opened: he sees the stage and the ideas, and can vote.
    const c = await join(net, "member", carl);
    expect(c.text()).toContain("Review and vote");
    expect(c.ideas()).toEqual(["An onboarding checklist"]);
    await c.click("Vote for: An onboarding checklist");
    expect(a.text()).toContain("1 vote");
  });

  it("keeps a draft the portal refused, says so, and shares it after a reconnect without trying in a loop", async () => {
    const net = relay();
    const { a, b } = await startWorkshop(net);
    await b.addIdea("An onboarding checklist");
    net.room(WORKSHOP_ROOM).hold(ben.id);
    await a.click("Open review and vote");
    net.room(WORKSHOP_ROOM).refuseAfter(0);
    await act(async () => { net.room(WORKSHOP_ROOM).release(ben.id); });
    await tick(60);
    expect(ideasIn(net)).toEqual([]);
    expect(b.text()).toContain("1 draft waiting to be shared");
    expect(b.text()).toContain("could not be shared yet");
    expect(b.button("Retry")).not.toBeNull();
    const attempts = net.room(WORKSHOP_ROOM).log.length;
    await tick(100);
    expect(net.room(WORKSHOP_ROOM).log.length).toBe(attempts);

    net.room(WORKSHOP_ROOM).refuseAfter(Infinity);
    await b.click("Retry");
    await tick(40);
    expect(ideasIn(net)).toEqual(["An onboarding checklist"]);
    expect(b.kv.store.size).toBe(0);
  });

  it.each([false, true])("labels a draft kept after voting according to whether sharing is unconfirmed (%s)", async waiting => {
    const net = relay();
    const { a, b } = await startWorkshop(net);
    await a.addIdea("Sample project on first run");
    await b.addIdea("An onboarding checklist");
    net.room(WORKSHOP_ROOM).hold(ben.id);
    await a.click("Open review and vote");
    await tick(40);
    await a.click("Close voting");
    await act(async () => { net.room(WORKSHOP_ROOM).release(ben.id); });
    await tick(40);
    expect(sessionIn(net)!.results!.map((r) => r.text)).toEqual(["Sample project on first run"]);
    expect(ideasIn(net)).toEqual(["Sample project on first run"]);
    let recovered = b;
    if (waiting) {
      await act(() => { render(null, b.host); b.room.close(); });
      const key = draftKey(must(sessionIn(net)).id, b.room.scope.key, ben.id);
      const saved = await b.kv.get(key) as { id: string; text: string; at: number }[];
      await b.kv.set(key, saved.map(d => ({ ...d, waiting: true })));
      recovered = await join(net, "member", ben, undefined, b.kv);
    }
    if (waiting) {
      expect(recovered.text()).toContain("Mini could not confirm whether they reached the workshop");
      expect(recovered.host.querySelector('[aria-label="Your unshared ideas"]')).toBeNull();
      const list = must(recovered.host.querySelector('[aria-label="Ideas with copies on this device"]'));
      expect(list.querySelector("label")?.textContent).toBe("Idea 1 (sharing unconfirmed)");
      expect(list.querySelector("textarea")?.value).toBe("An onboarding checklist");
    } else {
      expect(recovered.text()).toContain("1 draft of yours was not shared before voting closed");
      expect(recovered.host.querySelector<HTMLTextAreaElement>('[aria-label="Ideas saved only on this device"] textarea')?.value).toBe("An onboarding checklist");
    }
    await recovered.click("Discard");
    expect(b.kv.store.size).toBe(0);
  });

  it.each(["wording", "sharing status"] as const)("keeps the newer collecting Workshop draft after a stale Remove (%s)", async change => {
    const net = relay();
    const { a, b } = await startWorkshop(net);
    const first = "Original copy I saw", other = "An unrelated idea";
    await b.addIdea(first);
    await b.addIdea(other);
    expect(a.text()).not.toContain(first);
    const key = draftKey(must(sessionIn(net)).id, b.room.scope.key, ben.id);
    const saved = must(await b.kv.get<{ id: string; text: string; at: number; waiting?: boolean }[]>(key));
    const original = must(saved.find(d => d.text === first));
    const updated = change === "wording" ? { ...original, text: "My later private wording" } : { ...original, waiting: true };
    const next = saved.map(d => d.id === original.id ? updated : d);
    // A second pane of this same participant updated the existing private draft on this device.
    await b.kv.set(key, next);
    const exchange = vi.spyOn(b.kv, "compareExchange");
    const writes = net.room(WORKSHOP_ROOM).log.length;
    await b.click("Remove draft: " + first);
    expect(await b.kv.get(key)).toEqual(next);
    expect(exchange).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(b.text()).toContain("The saved ideas changed. Review the current copies before discarding."));
    expect(b.text()).toContain(updated.text);
    if (change === "sharing status") {
      expect(b.text()).toContain("Sharing not confirmed");
      expect(b.button("Remove draft: " + updated.text)?.disabled).toBe(true);
      await b.click("Remove draft: " + other);
      expect(await b.kv.get(key)).toEqual([updated]);
    } else {
      await b.click("Remove draft: " + updated.text);
      expect(await b.kv.get(key)).toEqual(next.filter(d => d.id !== original.id));
    }
    expect(exchange).toHaveBeenCalledTimes(1);
    expect(net.room(WORKSHOP_ROOM).log).toHaveLength(writes);
    expect(a.text()).not.toContain(updated.text);
  });

  it("keeps the exact post-vote Workshop copy when another pane updates its sharing status before discard", async () => {
    const net = relay();
    const { a, b } = await startWorkshop(net);
    await a.addIdea("A shared baseline idea");
    await b.addIdea("A private idea I might need");
    net.room(WORKSHOP_ROOM).hold(ben.id);
    await a.click("Open review and vote");
    await tick(40);
    await a.click("Close voting");
    await act(async () => { net.room(WORKSHOP_ROOM).release(ben.id); });
    await vi.waitFor(() => expect(b.text()).toContain("1 draft of yours was not shared before voting closed"));

    const key = draftKey(must(sessionIn(net)).id, b.room.scope.key, ben.id);
    const old = await b.kv.get(key) as { id: string; text: string; at: number }[];
    const fresh = [{ ...must(old[0]), waiting: true }];
    const writes = net.room(WORKSHOP_ROOM).log.length;
    // A different same-author pane's local completion changes the original idea's known outcome.
    await b.kv.set(key, fresh);
    await b.click("Discard");
    expect(await b.kv.get(key), "discard reviewed before a sharing-status change must not erase the copy").toEqual(fresh);
    await vi.waitFor(() => expect(b.text()).toContain("The saved ideas changed. Review the current copies before discarding."));
    expect(b.text()).toContain("Mini could not confirm whether they reached the workshop");
    const copy = b.host.querySelector<HTMLTextAreaElement>('[aria-label="Ideas with copies on this device"] textarea');
    expect(copy?.value).toBe("A private idea I might need");

    await b.click("Discard"); // Fresh confirmation targets the now-visible exact local copy.
    expect(await b.kv.get(key)).toBeUndefined();
    expect(net.room(WORKSHOP_ROOM).log).toHaveLength(writes);
    expect(ideasIn(net)).toEqual(["A shared baseline idea"]);
  });

  it("leaves the reviewed draft editable when the connected Portal cannot publish atomically", async () => {
    const net = relay();
    const board = fakeBoard();
    let supports = false;
    let actor = asha;
    const calls: [string, string][] = [];
    const request: PortalRequest = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
      calls.push([method, path]);
      if (method === "GET" && path === "/me") return { user: actor, ...(supports ? { workshopPublication: 1 } : {}) } as T;
      if (!supports) throw new Error("Unknown route");
      return board.request<T>(method, path, body);
    };
    const { a, b } = await startWorkshop(net, { ...board, request });
    await b.addIdea("Choose the checklist");
    await a.click("Open review and vote");
    await vi.waitFor(() => expect(a.ideas()).toEqual(["Choose the checklist"]));
    await a.click("Close voting");
    await a.type('input[aria-label="Follow-up 1 title"]', "Protect this draft");
    await a.choose('select[aria-label="Follow-up 1 owner"]', ben.id);
    await a.click("Publish decision and tasks");

    expect(calls).toEqual([["GET", "/me"]]);
    expect(sessionIn(net)?.publication).toBeUndefined();
    expect(a.text()).toContain("Update this Portal");
    expect(a.host.querySelector<HTMLInputElement>('input[aria-label="Follow-up 1 title"]')?.value).toBe("Protect this draft");
    expect(board.tasks).toEqual([]);

    supports = true;
    actor = ben;
    await a.click("Publish decision and tasks");
    expect(a.text()).toContain("Reconnect the Portal account that owns this workshop");
    expect(calls).toEqual([["GET", "/me"], ["GET", "/me"]]);
    expect(sessionIn(net)?.publication).toBeUndefined();

    actor = asha;
    await a.click("Publish decision and tasks");
    await vi.waitFor(() => expect(b.text()).toContain("Published to Teamboard"));
    expect(board.tasks.map(task => task.title)).toEqual(["Protect this draft", "Choose the checklist"]);
  });

  it("does not publish an older draft when the facilitator edits during the Portal check", async () => {
    const net = relay();
    const board = fakeBoard();
    let confirm!: () => void;
    const held = new Promise<void>((resolve) => { confirm = resolve; });
    let checks = 0;
    const request: PortalRequest = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
      if (method === "GET" && path === "/me") {
        if (++checks === 1) await held;
        return { user: asha, workshopPublication: 1 } as T;
      }
      return board.request<T>(method, path, body);
    };
    const { a, b } = await startWorkshop(net, { ...board, request });
    await b.addIdea("An onboarding checklist");
    await a.click("Open review and vote");
    await vi.waitFor(() => expect(a.ideas()).toEqual(["An onboarding checklist"]));
    await a.click("Close voting");
    const follow = 'input[aria-label="Follow-up 1 title"]';
    await a.type(follow, "Earlier follow-up");
    await a.choose('select[aria-label="Follow-up 1 owner"]', ben.id);
    await a.click("Publish decision and tasks");
    expect(checks).toBe(1);
    await a.type(follow, "Revised follow-up");
    confirm();
    await tick(40);
    expect(board.tasks).toEqual([]);
    expect(sessionIn(net)?.publication).toBeUndefined();
    expect(a.text()).toContain("The decision draft changed");
    expect(a.host.querySelector<HTMLInputElement>(follow)?.value).toBe("Revised follow-up");

    await a.click("Publish decision and tasks");
    await vi.waitFor(() => expect(b.text()).toContain("Published to Teamboard"));
    expect(board.tasks.map(task => task.title)).toEqual(["Revised follow-up", "An onboarding checklist"]);
  });

  it.each(["selected owner leaves", "roster unchanged", "idea author stays listed", "frozen retry"] as const)("rechecks exact Workshop follow-up owner before the first freeze (%s)", async change => {
    const net = relay(), board = fakeBoard();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let checks = 0, attemptedPost = 0;
    const request: PortalRequest = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
      if (method === "GET" && path === "/me" && ++checks === 1) await held;
      if (method === "POST" && path.endsWith("/workshop-publication") && ++attemptedPost === 1 && change === "frozen retry") {
        throw new MiniApiError("upstream_error", "The fixture held publication back.", 503);
      }
      return board.request<T>(method, path, body);
    };
    const { a, b } = await startWorkshop(net, { ...board, request });
    await b.addIdea("An onboarding checklist");
    await a.click("Open review and vote");
    await vi.waitFor(() => expect(a.ideas()).toEqual(["An onboarding checklist"]));
    await a.click("Close voting");
    const title = 'input[aria-label="Follow-up 1 title"]', owner = 'select[aria-label="Follow-up 1 owner"]';
    const due = 'input[aria-label="Follow-up 1 due date"]';
    const draft = "Write the onboarding checklist";
    const assignee = change === "idea author stays listed" ? ben : carl;
    const changedRoster = [asha, ben, { id: "usr_same_name", name: carl.name }];
    const useRoster = async () => {
      await act(() => render(<Harness room={a.room} me={asha} kv={a.kv} request={request} people={changedRoster} />, a.host));
      const field = must(a.host.querySelector<HTMLSelectElement>(owner), "owner picker");
      expect([...field.options].some(option => option.value === carl.id)).toBe(false);
      expect([...field.options].some(option => option.value === "usr_same_name")).toBe(true);
    };
    await a.type(title, draft);
    await a.type(due, "2030-05-12");
    await a.choose(owner, assignee.id);
    const workshop = net.room(WORKSHOP_ROOM), before = workshop.log.length;
    try {
      await a.click("Publish decision and tasks");
      expect(checks).toBe(1);
      expect(workshop.log).toHaveLength(before);
      if (change === "selected owner leaves" || change === "idea author stays listed") await useRoster();
    } finally { await act(async () => { release(); await held; }); }

    if (change === "selected owner leaves") {
      await vi.waitFor(() => {
        expect(board.writes(), "a disappeared exact owner must not reach Portal after preflight").toBe(0);
        expect(a.text()).toContain("Follow-up 1’s selected owner is no longer listed.");
      });
      expect(workshop.log).toHaveLength(before);
      expect(sessionIn(net)?.publication).toBeUndefined();
      expect(a.host.querySelector<HTMLInputElement>(title)?.value).toBe(draft);
      expect(a.host.querySelector<HTMLInputElement>(due)?.value).toBe("2030-05-12");
      expect(a.button("Publish decision and tasks")?.disabled).toBe(true);
      await a.choose(owner, ben.id);
      await a.click("Publish decision and tasks");
    }
    if (change === "frozen retry") {
      await vi.waitFor(() => expect(a.text()).toContain("started publishing"));
      expect(board.writes()).toBe(0);
      expect(sessionIn(net)?.decision?.followUps[0]?.assignee.id).toBe(carl.id);
      await act(() => render(<Harness room={a.room} me={asha} kv={a.kv} request={request} people={changedRoster} />, a.host));
      await a.click("Check publication");
      expect(board.writes()).toBe(0);
      await a.click("Review retry");
      expect(a.text()).toContain(carl.name);
      await a.click("Confirm retry");
    }
    await vi.waitFor(() => expect(b.text()).toContain("Published to Teamboard"));
    expect(board.writes()).toBe(1);
    expect(board.tasks.find(task => task.title === draft)).toMatchObject({
      assignee: `user:${change === "selected owner leaves" ? ben.id : assignee.id}`, due: "2030-05-12",
    });
  });

  it("does not publish when the facilitator closes the workshop during the preflight read", async () => {
    const net = relay();
    const board = fakeBoard();
    let confirm!: () => void;
    const held = new Promise<void>((resolve) => { confirm = resolve; });
    let checks = 0;
    const request: PortalRequest = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
      if (method === "GET" && path === "/me") {
        if (++checks === 1) await held;
        return { user: asha, workshopPublication: 1 } as T;
      }
      return board.request<T>(method, path, body);
    };
    const { a, b } = await startWorkshop(net, { ...board, request });
    const follow = 'input[aria-label="Follow-up 1 title"]';
    const owner = 'select[aria-label="Follow-up 1 owner"]';
    await b.addIdea("Make onboarding shorter");
    await a.click("Open review and vote");
    await vi.waitFor(() => expect(a.ideas()).toEqual(["Make onboarding shorter"]));
    await a.click("Close voting");
    await a.type(follow, "Write the checklist");
    await a.choose(owner, ben.id);
    const workshop = net.room(WORKSHOP_ROOM);
    const writes = workshop.log.length;
    try {
      await a.click("Publish decision and tasks");
      expect(checks).toBe(1);
      await a.click("Close workshop");
      await a.click("Discard decision draft and close");
      await act(async () => { confirm(); await held; });
      await tick(40);
      expect(board.tasks).toEqual([]);
      expect(workshop.log).toHaveLength(writes);
      expect(sessionIn(net)?.publication).toBeUndefined();
      expect(b.text()).toContain("Waiting for Asha to publish the decision.");

      await act(() => render(null, a.host));
      const reopened = await mountWorkshop(a.room, a.kv, asha, request);
      await reopened.type(follow, "Write the checklist");
      await reopened.choose(owner, ben.id);
      await reopened.click("Publish decision and tasks");
      await vi.waitFor(() => expect(b.text()).toContain("Published to Teamboard"));
      expect(board.tasks.map(task => task.title)).toEqual(["Write the checklist", "Make onboarding shorter"]);
    } finally { confirm(); }
  });

  it("does not publish a Canvas decision while the input method is composing a follow-up", async () => {
    const net = relay();
    const board = fakeBoard();
    const { a, b } = await startWorkshop(net, board);
    await b.addIdea("An onboarding checklist");
    await a.click("Open review and vote");
    await vi.waitFor(() => expect(a.ideas()).toEqual(["An onboarding checklist"]));
    await a.click("Close voting");
    const selector = 'input[aria-label="Follow-up 1 title"]';
    await a.type(selector, "Incomplete follow-up");
    await a.choose('select[aria-label="Follow-up 1 owner"]', ben.id);
    const field = must(a.host.querySelector<HTMLInputElement>(selector), "follow-up title");
    const form = must(field.form, "publication form");
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => { field.dispatchEvent(new Event("compositionstart", { bubbles: true })); submit(); });
    await tick(40);
    expect(board.tasks).toEqual([]);
    expect(sessionIn(net)?.publication).toBeUndefined();
    expect(field.value).toBe("Incomplete follow-up");

    await a.type(selector, "Completed follow-up");
    await act(() => { field.dispatchEvent(new Event("compositionend", { bubbles: true })); });
    await a.click("Publish decision and tasks");
    await vi.waitFor(() => expect(b.text()).toContain("Published to Teamboard"));
    expect(board.tasks.map(task => task.title)).toEqual(["Completed follow-up", "An onboarding checklist"]);
  });

  it("does not retry a workshop publication after cancelling the review", async () => {
    const net = relay();
    const board = fakeBoard();
    let tries = 0;
    const request: PortalRequest = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
      if (method === "POST" && path.endsWith("/workshop-publication") && ++tries === 1) throw new Error("Fixture was never delivered");
      return board.request<T>(method, path, body);
    };
    const { a, b } = await startWorkshop(net, { ...board, request });
    await b.addIdea("An onboarding checklist");
    await a.click("Open review and vote");
    await vi.waitFor(() => expect(a.ideas()).toEqual(["An onboarding checklist"]));
    await a.click("Close voting");
    await a.type('input[aria-label="Follow-up 1 title"]', "Write the checklist");
    await a.choose('select[aria-label="Follow-up 1 owner"]', ben.id);
    await a.click("Publish decision and tasks");
    await vi.waitFor(() => expect(a.text()).toContain("Fixture was never delivered"));
    await a.click("Check publication");
    // The receipt lookup hashes the decision and asks Portal twice; Review retry appears when it answers, not on a clock.
    await vi.waitFor(() => expect(a.button("Review retry")).toBeTruthy());
    await a.click("Review retry");
    const obsolete = must(a.button("Confirm retry"), "review confirm");
    await act(() => { must(a.button("Cancel retry"), "review cancel").click(); obsolete.click(); });
    await tick(40);
    expect(tries).toBe(1);
    expect(board.tasks).toEqual([]);
    await a.click("Review retry");
    await a.click("Confirm retry");
    await vi.waitFor(() => expect(b.text()).toContain("Published to Teamboard"));
    expect(tries).toBe(2);
    expect(board.tasks.map(task => task.title)).toEqual(["Write the checklist", "An onboarding checklist"]);
  });

  it("can stop a slow receipt check and ignores its late result after checking again", async () => {
    const net = relay();
    const board = fakeBoard();
    let writes = 0, checks = 0;
    let failOld!: (reason: Error) => void;
    const old = new Promise<never>((_, reject) => { failOld = reject; });
    const request: PortalRequest = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
      if (method === "POST" && path.endsWith("/workshop-publication")) { writes++; throw new Error("Fixture was never delivered"); }
      if (method === "GET" && path.includes("/workshop-publication/") && ++checks === 1) return old;
      return board.request<T>(method, path, body);
    };
    const { a, b } = await startWorkshop(net, { ...board, request });
    await b.addIdea("An onboarding checklist");
    await a.click("Open review and vote");
    await vi.waitFor(() => expect(a.ideas()).toEqual(["An onboarding checklist"]));
    await a.click("Close voting");
    await a.type('input[aria-label="Follow-up 1 title"]', "Write the checklist");
    await a.choose('select[aria-label="Follow-up 1 owner"]', ben.id);
    await a.click("Publish decision and tasks");
    await vi.waitFor(() => expect(a.text()).toContain("Fixture was never delivered"));

    await a.click("Check publication");
    await vi.waitFor(() => expect(checks).toBe(1));
    must(a.button("Stop checking"), "stop checking").focus();
    await a.click("Stop checking");
    expect(document.activeElement).toBe(a.button("Check publication"));
    await a.click("Check publication");
    await vi.waitFor(() => expect(a.button("Review retry")).toBeTruthy());
    await act(async () => { failOld(new Error("Old receipt reply")); await old.catch(() => {}); });
    expect(a.text()).not.toContain("Old receipt reply");
    expect(a.button("Review retry")).toBeTruthy();
    expect(writes).toBe(1);
    expect(board.tasks).toEqual([]);
  });

  it.each(["stops", "leaves the workshop"] as const)("skips the receipt lookup if the facilitator %s while checking their Portal account", async (mode) => {
    const net = relay();
    const board = fakeBoard();
    let holdAccount = false, started = false, receipts = 0, writes = 0;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const request: PortalRequest = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
      if (method === "POST" && path.endsWith("/workshop-publication")) { writes++; throw new Error("Fixture was never delivered"); }
      if (method === "GET" && path === "/me" && holdAccount) {
        holdAccount = false; started = true; await held;
      }
      if (method === "GET" && path.includes("/workshop-publication/")) receipts++;
      return board.request<T>(method, path, body);
    };
    const { a, b } = await startWorkshop(net, { ...board, request });
    await b.addIdea("An onboarding checklist");
    await a.click("Open review and vote");
    await vi.waitFor(() => expect(a.ideas()).toEqual(["An onboarding checklist"]));
    await a.click("Close voting");
    await a.type('input[aria-label="Follow-up 1 title"]', "Write the checklist");
    await a.choose('select[aria-label="Follow-up 1 owner"]', ben.id);
    await a.click("Publish decision and tasks");
    await vi.waitFor(() => expect(a.text()).toContain("Fixture was never delivered"));
    holdAccount = true;
    await a.click("Check publication");
    await vi.waitFor(() => expect(started).toBe(true));
    if (mode === "stops") await a.click("Stop checking");
    else await act(() => render(null, a.host));
    release();
    await tick(50);
    expect(receipts).toBe(0);
    const current = mode === "stops" ? a : await join(net, "admin", asha, request);
    await current.click("Check publication");
    await vi.waitFor(() => expect(current.button("Review retry")).toBeTruthy());
    expect(receipts).toBe(1);
    expect(writes).toBe(1);
    expect(board.tasks).toEqual([]);
  });

  it("does not start a new workshop until the published handoff has reached teammates", async () => {
    const net = relay();
    const room = net.room(WORKSHOP_ROOM);
    const open = room.driver;
    let held = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(room, "driver").mockImplementation(ctx => {
      const driver = open(ctx);
      return { ...driver, send: async ops => {
        if (ops.some(op => op.op === "set" && (op.value as Session).stage === "published")) {
          held++;
          await gate;
        }
        return driver.send(ops);
      } };
    });
    const board = fakeBoard();
    const { a, b } = await startWorkshop(net, board);
    await b.addIdea("Onboarding checklist");
    await a.click("Open review and vote");
    await tick(40);
    await b.click("Vote for: Onboarding checklist");
    await a.click("Close voting");
    await a.type('input[aria-label="Follow-up 1 title"]', "Write the checklist");
    await a.choose('select[aria-label="Follow-up 1 owner"]', ben.id);
    try {
      await a.click("Publish decision and tasks");
      await vi.waitFor(() => expect(held).toBe(1));
      expect(board.tasks).toHaveLength(2);
      expect(sessionIn(net)?.publication?.state).toBe("publishing");
      expect(a.text()).not.toContain("Published to Teamboard");
      expect(a.text()).toContain("Waiting for Portal to confirm this workshop’s publication.");
      expect(a.button("Start a new workshop")).toBeNull();
      expect(b.text()).not.toContain("Published to Teamboard");
      await act(() => release());
      await vi.waitFor(() => expect(b.text()).toContain('Decision "Onboarding checklist" is task tsk_2'));
      expect(a.text()).toContain("Published to Teamboard");
      expect(a.button("Start a new workshop")).not.toBeNull();
      expect(board.tasks).toHaveLength(2);
      expect(held).toBe(1);
    } finally { release(); }
  });

  it("keeps an alternate private Workshop decision through publication in another pane", async () => {
    const net = relay(), room = net.room(WORKSHOP_ROOM), driver = room.driver;
    let release!: () => void, held = 0;
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(room, "driver").mockImplementation(ctx => {
      const connection = driver(ctx);
      return { ...connection, send: async ops => {
        if (ops.some(op => op.op === "set" && (op.value as Session).stage === "published")) {
          held++;
          await gate;
        }
        return connection.send(ops);
      } };
    });
    const { a, b, board } = await startWorkshop(net);
    const idea = "Review onboarding";
    await b.addIdea(idea);
    await a.click("Open review and vote");
    await vi.waitFor(() => expect(b.ideas()).toEqual([idea]));
    await b.click(`Vote for: ${idea}`);
    await a.click("Close voting");

    const other = await join(net, "admin", asha, board.request);
    const rationale = "  Private reasoning\nwith exact spacing  ", task = "  An alternate follow-up  ";
    const publishedTask = "Write the reviewed onboarding copy";
    await a.type('section[aria-labelledby="wk-decide"] textarea', rationale);
    await a.type('input[aria-label="Follow-up 1 title"]', task);
    await a.choose('select[aria-label="Follow-up 1 owner"]', ben.id);
    await other.type('input[aria-label="Follow-up 1 title"]', publishedTask);
    await other.choose('select[aria-label="Follow-up 1 owner"]', ben.id);

    const privateCopy = (pane: typeof a) => pane.host.querySelector('[aria-label="Your unpublished decision draft"]');
    const exactCopy = () => {
      const copy = must(privateCopy(a), "private decision recovery");
      expect(copy.querySelector<HTMLTextAreaElement>('textarea[aria-label="Private decision rationale"]')?.value).toBe(rationale);
      expect(copy.querySelector<HTMLTextAreaElement>('textarea[aria-label="Private follow-up 1 title"]')?.value).toBe(task);
      expect([...copy.querySelectorAll("textarea")].every(el => el.readOnly)).toBe(true);
      expect(copy.querySelector("button")).toBeNull();
    };
    try {
      await other.click("Publish decision and tasks");
      await vi.waitFor(() => expect(held).toBe(1));
      await vi.waitFor(() => expect(a.text()).toContain('started publishing "Review onboarding"'));
      exactCopy();
      expect(privateCopy(other)).toBeNull();
      expect(privateCopy(b)).toBeNull();
      await act(() => release());
      await vi.waitFor(() => expect(a.text()).toContain("Published to Teamboard"));
      exactCopy();
      expect(privateCopy(other)).toBeNull();
      expect(privateCopy(b)).toBeNull();

      const writes = room.log.length;
      await a.click("Close workshop");
      expect(a.onClose).not.toHaveBeenCalled();
      expect(a.text()).toContain("Close without keeping your decision draft?");
      await a.click("Keep workshop open");
      exactCopy();
      expect(room.log).toHaveLength(writes);
      expect(board.writes()).toBe(1);
      expect(board.checks()).toBe(0);
      expect(board.tasks.map(item => item.title)).toEqual([publishedTask, idea]);
      await other.type('input[placeholder="Which onboarding fix do we ship first?"]', "Next workshop");
      await other.click("Start a new workshop");
      await vi.waitFor(() => expect(a.text()).toContain("Next workshop"));
      expect(privateCopy(a)).toBeNull();
    } finally { release(); }
  });

  it("recovers the complete publication after a lost reply, without adding tasks", async () => {
    const net = relay();
    const board = fakeBoard(true);
    const { a, b } = await startWorkshop(net, board);
    await b.addIdea("An onboarding checklist");
    await a.click("Open review and vote");
    await tick(40);
    await b.click("Vote for: An onboarding checklist");
    await a.click("Close voting");
    await a.type('input[aria-label="Follow-up 1 title"]', "Write the checklist copy");
    await a.choose('select[aria-label="Follow-up 1 owner"]', ben.id);
    await a.click("Add follow-up");
    await a.type('input[aria-label="Follow-up 2 title"]', "Put it in the first-run flow");
    await a.choose('select[aria-label="Follow-up 2 owner"]', asha.id);
    await a.click("Publish decision and tasks");
    await tick(40);

    // Portal stored everything, but Canvas hasn’t seen the receipt.
    expect(board.tasks).toHaveLength(3);
    expect(sessionIn(net)!.publication?.state).toBe("publishing");
    expect(a.text()).toContain("Publication not confirmed");
    expect(a.text()).toContain('You started publishing "An onboarding checklist" with 2 follow-up tasks');

    // A fresh device for the same facilitator checks what the room recorded without re-publishing.
    const again = await join(net, "admin", asha, board.request);
    expect(board.checks()).toBe(0);
    await again.click("Check publication");
    await vi.waitFor(() => expect(b.text()).toContain('Decision "An onboarding checklist" is task tsk_3'));
    expect(board.tasks.map((t) => t.title)).toEqual(["Write the checklist copy", "Put it in the first-run flow", "An onboarding checklist"]);
    expect(sessionIn(net)!.publication).toMatchObject({ state: "published", decisionTask: { id: "tsk_3" }, tasks: [{ id: "tsk_1" }, { id: "tsk_2" }] });
    expect(b.text()).toContain('Decision "An onboarding checklist" is task tsk_3');
    expect(again.button("Check publication")).toBeNull();
    expect(board.checks()).toBe(1);
    expect(board.writes()).toBe(1);
  });
});

const portalUrl = process.env.MINI_P44_PORTAL;
if (portalUrl) it("recovers one committed Canvas workshop through two sessions on a real Portal", async () => {
  const loopback = (base: string) => {
    const url = new URL(base);
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port) throw new Error("Expected disposable loopback Portal.");
    return url;
  };
  const url = loopback(portalUrl);
  const transition = process.env.MINI_P89_OLDER_PORTAL ? loopback(process.env.MINI_P89_OLDER_PORTAL) : undefined;
  let upstream = url;
  const editDuringCheck = process.env.MINI_P375_EDIT_DURING_CHECK === "1";
  const cancelRetry = process.env.MINI_P499_CANCEL_RETRY === "1";
  const stopReceiptCheck = process.env.MINI_P712_STOP_RECEIPT_CHECK === "1";
  const checkComposition = process.env.MINI_P717_COMPOSITION === "1";
  const boardPickup = process.env.MINI_WORKSHOP_BOARD_PICKUP === "1";
  if (boardPickup && (transition || editDuringCheck || cancelRetry || stopReceiptCheck || checkComposition ||
      process.env.MINI_P89_EXPECT_OLD === "1")) throw new Error("Use the standalone positive workshop pickup scenario.");
  let receiptHeld = false, resumeReceipt!: () => void;
  const heldReceipt = new Promise<void>((resolve) => { resumeReceipt = resolve; });
  let reached = false;
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const followTitle = editDuringCheck ? "Write the revised checklist" : "Write the checklist";
  const { MINI_P44_FACILITATOR: facilitator, MINI_P44_REVIEWER: reviewer, MINI_P44_WORKSPACE: workspace } = process.env;
  if (!facilitator || !reviewer || !workspace) throw new Error("Missing workshop fixture identity.");
  async function call<T>(token: string, method: string, path: string, body?: unknown, endpoint = url): Promise<T> {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const req = httpRequest(endpoint.origin + endpoint.pathname.replace(/\/$/, "") + path, {
        method, headers: { authorization: `Bearer ${token}`,
          ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}) },
      }, res => {
        let bytes = "";
        res.setEncoding("utf8");
        res.on("data", piece => { bytes += piece; });
        res.on("end", () => {
          try {
            const value = JSON.parse(bytes);
            (res.statusCode ?? 500) < 400 ? resolve(value) : reject(new MiniApiError(value?.error?.code ?? "internal",
              value?.error?.message ?? "Portal request refused.", res.statusCode ?? 500, value?.error?.detail));
          } catch (e) { reject(e); }
        });
      });
      req.setTimeout(2000, () => req.destroy(new Error("Loopback Portal timed out.")));
      req.on("error", reject); req.end(payload);
    });
  }

  const aPerson = (await call<{ user: Person }>(facilitator, "GET", "/me")).user;
  const bPerson = (await call<{ user: Person }>(reviewer, "GET", "/me")).user;
  const scope = { workspace, people: [aPerson, bPerson] };
  const boardPath = `/workspaces/${workspace}/board`;
  const net = relay();
  const sent: unknown[] = [];
  const target: string[] = [];
  const checks: string[] = [];
  let switchAfterDiscovery = !!transition;
  let committed: unknown;
  const request: PortalRequest = async <T,>(method: string, path: string, body?: unknown) => {
    if (method === "GET" && path === "/me") {
      const me = await call<T & { workshopPublication?: number }>(facilitator, method, path, body, upstream);
      if (editDuringCheck && !reached) { reached = true; await held; }
      if (transition && switchAfterDiscovery) {
        expect(me.workshopPublication).toBe(1);
        switchAfterDiscovery = false;
        upstream = transition;
      }
      return me;
    }
    if (method === "GET" && path.startsWith(`/workspaces/${workspace}/workshop-publication/`)) {
      expect(body).toBeUndefined();
      checks.push(path);
      const firstHeldCheck = stopReceiptCheck && checks.length === 1;
      try { return await call<T>(facilitator, method, path, body, upstream); }
      finally {
        if (firstHeldCheck) { receiptHeld = true; await heldReceipt; }
      }
    }
    expect(method).toBe("POST");
    expect(path).toBe(`/workspaces/${workspace}/workshop-publication`);
    sent.push(copy(body)); target.push(upstream.origin);
    if (cancelRetry && sent.length === 1) throw new Error("Fixture withheld the first publication");
    const reply = await call<T & { publication?: unknown }>(facilitator, method, path, body, upstream);
    if (boardPickup) committed = reply.publication;
    if (transition || cancelRetry || boardPickup) return reply;
    if (!committed) {
      committed = reply.publication;
      throw new Error("Fixture lost the first receipt after commit.");
    }
    expect(reply).toMatchObject({ publication: committed, repeated: true });
    return reply;
  };
  const a = await join(net, "admin", aPerson, request, undefined, scope);
  const b = await join(net, "member", bPerson, undefined, undefined, scope);
  await a.type(".wk-form input", "Workshop publication fixture");
  await a.click("Start workshop");
  await b.addIdea("Keep the checklist");
  await a.click("Open review and vote");
  await vi.waitFor(() => expect(a.ideas()).toEqual(["Keep the checklist"]));
  await b.click("Vote for: Keep the checklist");
  await a.click("Close voting");
  await a.type('input[aria-label="Follow-up 1 title"]', "Write the checklist");
  await a.choose('select[aria-label="Follow-up 1 owner"]', bPerson.id);
  expect((await call<{ tasks: unknown[] }>(reviewer, "GET", boardPath)).tasks).toHaveLength(0);
  if (checkComposition) {
    const selector = 'input[aria-label="Follow-up 1 title"]';
    await a.type(selector, "Unfinished private follow-up");
    const field = must(a.host.querySelector<HTMLInputElement>(selector), "follow-up title");
    const form = must(field.form, "publication form");
    await act(() => {
      field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await tick(40);
    expect(sent).toHaveLength(0);
    expect((await call<{ tasks: unknown[] }>(reviewer, "GET", boardPath)).tasks).toEqual([]);
    await a.type(selector, followTitle);
    await act(() => { field.dispatchEvent(new Event("compositionend", { bubbles: true })); });
  }
  await a.click("Publish decision and tasks");
  if (editDuringCheck) {
    try {
      await vi.waitFor(() => expect(reached).toBe(true));
      await a.type('input[aria-label="Follow-up 1 title"]', followTitle);
    } finally { release(); }
    await vi.waitFor(() => expect(a.text()).toContain("The decision draft changed"));
    expect(sent).toHaveLength(0);
    expect(sessionIn(net)?.publication).toBeUndefined();
    expect((await call<{ tasks: unknown[] }>(reviewer, "GET", boardPath)).tasks).toEqual([]);
    expect(a.host.querySelector<HTMLInputElement>('input[aria-label="Follow-up 1 title"]')?.value).toBe(followTitle);
    await a.click("Publish decision and tasks");
  }
  if (boardPickup) {
    await vi.waitFor(() => expect(b.text()).toContain("Published to Teamboard"));
    expect(sent).toHaveLength(1);
    const saved = must(sessionIn(net)?.publication, "shared publication");
    expect(saved.state).toBe("published");
    expect(committed).toMatchObject({ decisionTask: { id: saved.decisionTask?.id }, tasks: [{ id: saved.tasks?.[0]?.id }] });
    const { tasks } = await call<{ tasks: { id: string; title: string; assignee: string }[] }>(reviewer, "GET", boardPath);
    expect(tasks).toHaveLength(2);
    expect(tasks.find(t => t.id === saved.tasks?.[0]?.id)).toMatchObject({ title: followTitle, assignee: `user:${bPerson.id}` });
    return;
  }
  if (cancelRetry) {
    await vi.waitFor(() => expect(a.text()).toContain("Fixture withheld the first publication"));
    await a.click("Check publication");
    if (stopReceiptCheck) {
      try {
        await vi.waitFor(() => expect(receiptHeld).toBe(true));
        await a.click("Stop checking");
        expect(a.button("Review retry")).toBeNull();
        expect((await call<{ tasks: unknown[] }>(reviewer, "GET", boardPath)).tasks).toEqual([]);
        await a.click("Check publication");
        await vi.waitFor(() => expect(a.button("Review retry")).toBeTruthy());
        expect(checks).toEqual([checks[0], checks[0]]);
        expect(sent).toHaveLength(1);
      } finally {
        resumeReceipt();
        await tick(40);
      }
    }
    await a.click("Review retry");
    const obsolete = must(a.button("Confirm retry"), "review confirm");
    await act(() => { must(a.button("Cancel retry"), "review cancel").click(); obsolete.click(); });
    await tick(40);
    expect(sent).toHaveLength(1);
    expect((await call<{ tasks: unknown[] }>(reviewer, "GET", boardPath)).tasks).toEqual([]);

    await a.click("Review retry");
    await a.click("Confirm retry");
    await vi.waitFor(() => expect(b.text()).toContain("Published to Teamboard"));
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    const { tasks } = await call<{ tasks: { id: string; title: string; assignee: string }[] }>(reviewer, "GET", boardPath);
    expect(tasks.map(task => task.title).sort()).toEqual(["Keep the checklist", followTitle].sort());
    const follow = must(tasks.find(task => task.title === followTitle), "follow-up");
    const decision = must(tasks.find(task => task.title === "Keep the checklist"), "decision");
    expect(follow.assignee).toBe(`user:${bPerson.id}`);
    expect(sessionIn(net)?.publication).toMatchObject({ state: "published", decisionTask: { id: decision.id }, tasks: [{ id: follow.id }] });
    return;
  }
  if (process.env.MINI_P89_EXPECT_OLD === "1") {
    await vi.waitFor(() => expect(a.text()).toContain("Update this Portal"));
    expect(sent).toEqual([]);
    expect(sessionIn(net)?.publication).toBeUndefined();
    expect(a.host.querySelector<HTMLInputElement>('input[aria-label="Follow-up 1 title"]')?.value).toBe("Write the checklist");
    expect((await call<{ tasks: unknown[] }>(reviewer, "GET", boardPath)).tasks).toEqual([]);
    return;
  }
  if (transition) {
    await vi.waitFor(() => expect(a.text()).toContain("Publication not confirmed"));
    expect(sessionIn(net)?.publication?.state).toBe("publishing");
    expect(sessionIn(net)?.decision).toMatchObject({ title: "Keep the checklist",
      followUps: [{ title: "Write the checklist", assignee: { id: bPerson.id } }] });
    const preserved = copy(sessionIn(net)?.decision);
    expect(sent).toHaveLength(1);
    expect(target).toEqual([transition.origin]);
    expect((await call<{ tasks: unknown[] }>(reviewer, "GET", boardPath, undefined, transition)).tasks).toEqual([]);
    expect((await call<{ tasks: unknown[] }>(reviewer, "GET", boardPath)).tasks).toEqual([]);

    await a.click("Check publication");
    await vi.waitFor(() => expect(a.text()).toContain("Update this Portal"));
    expect(a.button("Review retry")).toBeNull();
    expect(sent).toHaveLength(1);
    expect(sessionIn(net)?.decision).toEqual(preserved);
    await call(facilitator, "POST", `/workspaces/${workspace}/tasks`, { title: "Older Teamboard still works" }, transition);
    const oldRows = await call<{ tasks: { title: string }[] }>(reviewer, "GET", boardPath, undefined, transition);
    expect(oldRows.tasks.map(task => task.title)).toEqual(["Older Teamboard still works"]);

    upstream = url;
    await a.click("Check publication");
    await vi.waitFor(() => expect(a.button("Review retry")).toBeTruthy());
    await a.click("Review retry");
    expect(sent).toHaveLength(1);
    await a.click("Confirm retry");
    await vi.waitFor(() => expect(b.text()).toContain("Published to Teamboard"));
    expect(target).toEqual([transition.origin, url.origin]);
    expect(sent[1]).toEqual(sent[0]);
    const { tasks } = await call<{ tasks: { id: string; title: string; notes: string; assignee: string }[] }>(reviewer, "GET", boardPath);
    expect(tasks).toHaveLength(2);
    const follow = must(tasks.find(task => task.title === followTitle), "match");
    const decision = must(tasks.find(task => task.title === "Keep the checklist"), "match");
    expect(follow.assignee).toBe(`user:${bPerson.id}`);
    expect(decision.notes).toContain(`(task ${follow.id})`);
    expect(sessionIn(net)?.publication).toMatchObject({ state: "published", decisionTask: { id: decision.id }, tasks: [{ id: follow.id }] });
    return;
  }
  await vi.waitFor(() => expect(a.text()).toContain("Fixture lost the first receipt"));
  expect(committed).toBeTruthy();
  expect((await call<{ tasks: unknown[] }>(reviewer, "GET", boardPath)).tasks).toHaveLength(2);

  const other = await join(net, "admin", aPerson, request, undefined, scope);
  expect(checks).toEqual([]);
  const previous = await call<{ tasks: unknown[] }>(reviewer, "GET", boardPath);
  await act(async () => {
    must(a.button("Check publication"), "check button").click();
    must(other.button("Check publication"), "check button").click();
  });
  await vi.waitFor(() => expect(b.text()).toContain("Published to Teamboard"));
  expect(sent).toHaveLength(1);
  expect(checks).toHaveLength(2);
  expect(checks[1]).toBe(checks[0]);
  expect(await call(reviewer, "GET", boardPath)).toEqual(previous);
  const { tasks } = await call<{ tasks: { id: string; title: string; notes: string; assignee: string }[] }>(reviewer, "GET", boardPath);
  expect(tasks).toHaveLength(2);
  const follow = must(tasks.find(task => task.title === followTitle), "match");
  const decision = must(tasks.find(task => task.title === "Keep the checklist"), "match");
  expect(follow.assignee).toBe(`user:${bPerson.id}`);
  expect(decision.notes).toContain(`(task ${follow.id})`);
  expect(sessionIn(net)?.publication).toMatchObject({ state: "published", decisionTask: { id: decision.id }, tasks: [{ id: follow.id }] });
});

it("refuses a stale facilitator pane reopening voting after a newer stage", async () => {
  const net = relay();
  const a = await join(net, "admin", asha);
  const member = await join(net, "member", ben);
  await a.type(".wk-form input", "Fixture workshop");
  await a.click("Start workshop");
  await a.addIdea("Keep release notes");
  const oldPane = await join(net, "admin", asha);
  const workshop = net.room(WORKSHOP_ROOM);
  workshop.hold(asha.id);
  try {
    await a.click("Open review and vote");
    await vi.waitFor(() => expect(a.ideas()).toContain("Keep release notes"));
    await vi.waitFor(() => expect(numberedIdea(a.room, "Keep release notes")).toBe(true));
    await a.click("Close voting");
    await vi.waitFor(() => expect(sessionIn(net)?.stage).toBe("decide"));
    const saved = sessionIn(net);
    const writes = workshop.log.length;
    expect(oldPane.button("Open review and vote")).toBeTruthy();

    await oldPane.click("Open review and vote");
    await vi.waitFor(() => expect(oldPane.text()).toContain("Could not move the workshop on"));
    expect(sessionIn(net)).toEqual(saved);
    expect(workshop.log).toHaveLength(writes);
    expect(member.button("Vote for: Keep release notes")).toBeFalsy();
  } finally { workshop.release(asha.id); }
});

it("starts a workshop with the title just typed rather than its earlier draft", async () => {
  const net = relay();
  const a = await join(net, "admin", asha);
  const b = await join(net, "member", ben);
  await a.type(".wk-form input", "Earlier private draft");
  const form = must(a.host.querySelector(".wk-form"), "workshop start form");
  const title = must(form.querySelector("input"), "workshop title");
  await act(async () => {
    title.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    title.value = "Decide the onboarding";
    title.dispatchEvent(new Event("input", { bubbles: true }));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(net.room(WORKSHOP_ROOM).log).toHaveLength(0);
  await act(async () => {
    title.dispatchEvent(new Event("compositionend", { bubbles: true }));
    title.value = "Decide the onboarding checklist";
    title.dispatchEvent(new Event("input", { bubbles: true }));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(sessionIn(net)?.title).toBe("Decide the onboarding checklist");
  await vi.waitFor(() => expect(b.text()).toContain("Decide the onboarding checklist"));
  expect(b.text()).not.toContain("Earlier private draft");
  expect(net.room(WORKSHOP_ROOM).log).toHaveLength(1);
});

it.each(["live", "offline"] as const)("keeps a private workshop title behind explicit Close review while %s", async status => {
  const net = relay();
  const a = await join(net, "admin", asha);
  const b = await join(net, "member", ben);
  const workshop = net.room(WORKSHOP_ROOM);
  const title = "  A workshop that is not ready to share  ";
  if (status === "offline") await act(() => workshop.status("offline"));
  await a.type(".wk-form input", title);
  const form = must(a.host.querySelector(".wk-form"), "workshop start form");
  await act(() => {
    must(a.button("Close workshop")).click();
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(workshop.log).toHaveLength(0);
  expect(b.text()).not.toContain(title.trim());
  expect(a.onClose).not.toHaveBeenCalled();
  const editor = must(form.querySelector("input"), "private title");
  expect(editor.value).toBe(title);
  const stale = must(a.button("Discard title and close"), "title discard review");
  await act(() => {
    must(a.button("Keep workshop open")).click();
    stale.click();
  });
  expect(a.onClose).not.toHaveBeenCalled();
  expect(editor.value).toBe(title);
  expect(workshop.log).toHaveLength(0);
  await a.click("Close workshop");
  await a.click("Discard title and close");
  expect(a.onClose).toHaveBeenCalledOnce();
  expect(workshop.log).toHaveLength(0);
  expect(b.text()).not.toContain(title.trim());

  if (status === "offline") await act(() => workshop.status("live"));
  await act(() => render(null, a.host));
  const reopened = await mountWorkshop(a.room, a.kv, asha);
  expect(reopened.host.querySelector<HTMLInputElement>(".wk-form input")?.value).toBe("");
  await reopened.type(".wk-form input", title);
  await reopened.click("Start workshop");
  await vi.waitFor(() => expect(b.text()).toContain(title.trim()));
  expect(workshop.log).toHaveLength(1);
});

it("retires the title discard review when a teammate starts the current workshop", async () => {
  const net = relay();
  const a = await join(net, "admin", asha);
  const b = await join(net, "member", ben);
  const workshop = net.room(WORKSHOP_ROOM);
  const title = "My unfinished workshop";
  await a.type(".wk-form input", title);
  await a.click("Close workshop");
  const stale = must(a.button("Discard title and close"));
  await b.type(".wk-form input", "The teammate's workshop");
  await b.click("Start workshop");
  await vi.waitFor(() => expect(a.text()).toContain("The teammate's workshop"));
  expect(a.host.querySelector('[role="alertdialog"]')).toBeNull();
  await act(() => { stale.click(); });
  expect(a.onClose).not.toHaveBeenCalled();
  expect(workshop.log).toHaveLength(1);
  expect(sessionIn(net)?.title).toBe("The teammate's workshop");
  expect(b.text()).not.toContain(title);
});

it("keeps an offline workshop title private until a fresh start", async () => {
  const net = relay();
  const a = await join(net, "admin", asha);
  const b = await join(net, "member", ben);
  const workshop = net.room(WORKSHOP_ROOM);
  const title = "A private title typed while offline";
  await act(() => workshop.status("offline"));
  await a.type(".wk-form input", title);
  expect(a.button("Start workshop")?.disabled).toBe(true);
  expect(a.text()).toContain("Reconnect before starting the workshop");
  const form = must(a.host.querySelector(".wk-form"), "workshop start form");
  await act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(workshop.log).toEqual([]);
  expect(b.text()).not.toContain(title);

  await act(() => workshop.status("live"));
  expect(workshop.log).toEqual([]);
  expect(a.host.querySelector<HTMLInputElement>(".wk-form input")?.value).toBe(title);
  await a.click("Start workshop");
  await vi.waitFor(() => expect(b.text()).toContain(title));
  expect(workshop.log).toHaveLength(1);
});

it("does not start a workshop from a stale form after a teammate's workshop arrives", async () => {
  const net = relay();
  const a = await join(net, "admin", asha);
  const b = await join(net, "member", ben);
  const workshop = net.room(WORKSHOP_ROOM);
  const teammateTitle = "Review the team checklist";
  await a.type(".wk-form input", "My proposed workshop");
  const oldStart = must(a.button("Start workshop"), "old start button");

  workshop.hold(asha.id);
  await b.type(".wk-form input", teammateTitle);
  await b.click("Start workshop");
  expect(workshop.log).toHaveLength(1);
  expect(a.text()).not.toContain(teammateTitle);

  const staleWrite = vi.spyOn(a.room, "update");
  await act(() => {
    workshop.release(asha.id);
    expect(readSession(a.room.entries())?.title).toBe(teammateTitle);
    expect(a.button("Start workshop")).toBe(oldStart);
    oldStart.click();
  });
  expect(staleWrite).not.toHaveBeenCalled();
  expect(workshop.log).toHaveLength(1);
  expect(a.host.querySelector(".wk-title")?.textContent).toBe(teammateTitle);
  expect(b.host.querySelector(".wk-title")?.textContent).toBe(teammateTitle);
});

it("keeps a private workshop title when the optimistic start is refused", async () => {
  const net = relay();
  const a = await join(net, "admin", asha);
  const b = await join(net, "member", ben);
  const workshop = net.room(WORKSHOP_ROOM);
  const title = "Can we improve onboarding without more setup?";
  const input = () => a.host.querySelector<HTMLInputElement>(".wk-form input");
  await a.type(".wk-form input", title);
  workshop.pause();
  workshop.refuseAfter(0);
  try {
    const form = must(input()?.form, "start workshop form");
    await act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => expect(workshop.waiting).toBeGreaterThan(0));
    expect(a.host.querySelector(".wk-title")).toBeNull();
    expect(a.text()).toContain("Waiting for Portal to confirm the workshop");
    expect(a.host.querySelector('textarea[placeholder="One idea, in a sentence"]')).toBeNull();
    expect(b.text()).not.toContain(title);
    workshop.resume();
    await vi.waitFor(() => expect(a.text()).toContain("Could not start a workshop"));
    expect(sessionIn(net)).toBeNull();
    expect(input()?.value).toBe(title);
    expect(b.text()).not.toContain(title);
    workshop.refuseAfter(Infinity);
    await a.click("Start workshop");
    await vi.waitFor(() => expect(b.text()).toContain(title));
    expect(sessionIn(net)?.title).toBe(title);
    expect(workshop.log).toHaveLength(1);
  } finally { workshop.resume(); }
});

it.each(["confirmed", "refused"] as const)("does not show workshop tools for a queued start before the result is %s", async result => {
  const net = relay();
  const a = await join(net, "admin", asha);
  const b = await join(net, "member", ben);
  const workshop = net.room(WORKSHOP_ROOM);
  const title = "One reviewed design workshop";
  await a.type(".wk-form input", title);
  const oldStart = must(a.button("Start workshop"));
  workshop.queueNext();
  await a.click("Start workshop");

  const id = sessionId(asha.id);
  await vi.waitFor(() => expect(a.room.get(id)?.pending).toBe(true));
  expect(a.host.querySelector(".wk-title"), "Queue admission is not a shared workshop").toBeNull();
  expect(a.text()).toContain("Waiting for Portal to confirm the workshop");
  expect(a.host.querySelector('textarea[placeholder="One idea, in a sentence"]')).toBeNull();
  expect(b.text()).not.toContain(title);
  expect(workshop.log).toHaveLength(0);
  await act(() => oldStart.click());
  expect(workshop.log).toHaveLength(0);

  // An already open second pane on this device must not treat the queued room overlay as a confirmed session either.
  const other = await mountWorkshop(a.room, a.kv, asha);
  expect(other.host.querySelector(".wk-title")).toBeNull();
  expect(other.text()).toContain("Waiting for Portal to confirm the workshop");
  if (result === "refused") workshop.refuseAfter(0);
  await act(() => workshop.flushQueued());

  if (result === "refused") {
    await vi.waitFor(() => expect(a.host.querySelector<HTMLInputElement>(".wk-form input")?.value).toBe(title));
    expect(a.text()).toContain("Mini could not confirm the workshop start");
    expect(b.text()).not.toContain(title);
    expect(workshop.log).toHaveLength(0);
    workshop.refuseAfter(Infinity);
    await a.click("Start workshop");
  }
  await vi.waitFor(() => expect(a.host.querySelector(".wk-title")?.textContent).toBe(title));
  await vi.waitFor(() => expect(b.host.querySelector(".wk-title")?.textContent).toBe(title));
  expect(a.room.get(id)?.pending).toBeUndefined();
  expect(workshop.log).toHaveLength(1);
});

it("does not carry a pending workshop start or its refusal to another workspace", async () => {
  const oldNet = relay();
  const newNet = relay();
  const a = await join(oldNet, "admin", asha);
  const b = await join(newNet, "admin", asha, undefined, undefined, { workspace: "ws_2", people: PEOPLE });
  const oldRoom = oldNet.room(WORKSHOP_ROOM);
  const newTitle = "New board's own workshop title";
  const field = () => a.host.querySelector<HTMLInputElement>(".wk-form input");
  await a.type(".wk-form input", "Private idea for the old board");
  oldRoom.pause();
  oldRoom.refuseAfter(0);
  try {
    await a.click("Start workshop");
    await vi.waitFor(() => expect(oldRoom.waiting).toBe(1));
    await act(() => { render(<Harness room={b.room} me={asha} kv={b.kv} />, a.host); });
    expect(field()?.value).toBe("");
    expect(a.button("Start workshop")?.disabled).toBe(true);
    await a.type(".wk-form input", newTitle);
    expect(a.button("Start workshop")?.disabled).toBe(false);
    await act(async () => { oldRoom.resume(); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(a.text()).not.toContain("Could not start a workshop");
    expect(field()?.value).toBe(newTitle);
    expect(sessionIn(oldNet)).toBeNull();
    expect(sessionIn(newNet)).toBeNull();
    await a.click("Start workshop");
    await vi.waitFor(() => expect(sessionIn(newNet)?.title).toBe(newTitle));
    expect(newNet.room(WORKSHOP_ROOM).log).toHaveLength(1);
  } finally { oldRoom.resume(); }
});

it.each(["collect", "collect with newer focus", "vote"] as const)("keeps unavailable workshop drafts until deliberate recovery: %s", async mode => {
  const voting = mode === "vote";
  const net = relay();
  const { a, b } = await startWorkshop(net);
  const id = must(sessionIn(net), "session").id;
  const key = draftKey(id, b.room.scope.key, ben.id);
  await b.kv.set(key, [{ id: "abcdefg12345", text: "Saved private idea", at: 1 }]);
  const get = b.kv.get.bind(b.kv);
  let refuse = true;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const reads: string[] = [];
  vi.spyOn(b.kv, "get").mockImplementation(async keyToRead => {
    reads.push(keyToRead);
    if (keyToRead === key && refuse) throw new Error("fixture read unavailable");
    if (keyToRead === key && mode === "collect with newer focus") await held;
    return get(keyToRead);
  });
  const swap = vi.spyOn(b.kv, "compareExchange");
  const writes = net.room(WORKSHOP_ROOM).log.length;
  await act(() => render(null, b.host));
  const reopened = await mountWorkshop(b.room, b.kv, ben);
  expect(reopened.text()).toContain("Your drafts could not be read");
  expect(reopened.button("Add idea")).toBeNull();
  expect(reopened.text()).not.toContain("Saved private idea");
  if (voting) {
    await a.click("Open review and vote");
    expect(a.ideas()).not.toContain("Saved private idea");
    refuse = false;
    await reopened.click("Retry loading and sharing drafts");
    await vi.waitFor(() => expect(a.ideas()).toEqual(["Saved private idea"]));
    return;
  }
  refuse = false;
  const retry = must(reopened.button("Retry loading drafts"), "retry button");
  const outside = must(reopened.button("Close workshop"), "workshop close");
  retry.focus();
  expect(document.activeElement).toBe(retry);
  await reopened.click("Retry loading drafts");
  if (mode === "collect with newer focus") {
    outside.focus();
    expect(document.activeElement).toBe(outside);
  }
  release();
  await vi.waitFor(() => expect(reopened.text()).toContain("Saved private idea"));
  expect(document.activeElement).toBe(mode === "collect with newer focus" ? outside : reopened.host.querySelector("textarea[name=idea]"));
  expect(reopened.button("Add idea")).not.toBeNull();
  expect(reads).toEqual([key, key]);
  expect(swap).not.toHaveBeenCalled();
  expect(net.room(WORKSHOP_ROOM).log).toHaveLength(writes);
  expect(a.text()).not.toContain("Saved private idea");
});

it.each(["exact stored draft", "same text with a different ID", "newer field edit"] as const)("reconciles an interrupted Workshop Add by exact private draft: %s", async mode => {
  const net = relay();
  const { a, b } = await startWorkshop(net);
  const idea = "Private idea with interrupted confirmation";
  const newer = "A newer private field edit";
  if (mode === "same text with a different ID") await b.addIdea(idea);
  const original = b.kv.compareExchange.bind(b.kv);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const compare = vi.spyOn(b.kv, "compareExchange").mockImplementationOnce(async (...args) => {
    if (mode !== "same text with a different ID") expect(await original(...args)).toBe(true);
    if (mode === "newer field edit") await held;
    throw new Error("Fixture lost the device reply");
  });
  const selector = "textarea[name=idea]";
  const field = () => must(b.host.querySelector<HTMLTextAreaElement>(selector), "private idea field");
  const before = net.room(WORKSHOP_ROOM).log.length;
  await b.type(selector, idea);
  try {
    await b.click("Add idea");
    if (mode === "newer field edit") await b.type(selector, newer);
    await act(async () => { release(); await held; });
    await vi.waitFor(() => expect(field().disabled).toBe(false));
    expect(field().value).toBe(mode === "exact stored draft" ? "" : mode === "newer field edit" ? newer : idea);
    expect(b.host.querySelectorAll("[data-draft]")).toHaveLength(1);
    expect(b.host.querySelector("[data-draft]")?.textContent).toContain(idea);
    expect(b.text().includes("Could not confirm this idea was saved")).toBe(mode === "same text with a different ID");
    expect(a.text()).not.toContain(idea);
    expect(net.room(WORKSHOP_ROOM).log).toHaveLength(before);
    expect(compare).toHaveBeenCalledTimes(1);
  } finally { release(); }
});

it("hides stale shared workshop details while opening or after access ends", async () => {
  const net = relay();
  const { a } = await startWorkshop(net);
  const session = must(sessionIn(net), "fixture session");
  const update = vi.spyOn(a.room, "update");
  const draw = (status: Parameters<typeof WorkshopPanel>[0]["state"]["status"]) =>
    render(<WorkshopPanel room={a.room}
      state={{ entries: a.room.entries(), peers: [], arrangement: {}, status, readOnly: false } as unknown as Parameters<typeof WorkshopPanel>[0]["state"]}
      error={null} me={asha} people={PEOPLE} kv={a.kv} storageWorkspace={a.room.scope.workspaceId} request={undefined}
      onClose={() => {}} />, a.host);
  await act(() => draw("live"));
  const label = session.stage === "vote" ? "Close voting" : "Open review and vote";
  const advance = must(a.button(label), "workshop control");
  await act(() => draw("offline"));
  expect(a.text()).toContain(session.title);
  for (const status of ["loading", "access-removed", "closed"] as const) {
    await act(() => draw(status));
    expect(a.text()).toContain(status === "loading" ? "Loading the workshop" : "Workshop is no longer available");
    expect(a.text()).not.toContain(session.title);
    expect(a.button(label)).toBeNull();
    await act(() => advance.click());
  }
  expect(update).not.toHaveBeenCalled();
  await act(() => draw("live"));
  expect(a.text()).toContain(session.title);
  expect(a.button(label)).not.toBeNull();
});

it("keeps a private counted-ballot check from starting after Workshop closes", async () => {
  const net = relay();
  const { a } = await startWorkshop(net);
  const session = must(sessionIn(net), "the workshop");
  const seal = `voteclose_${"a".repeat(32)}`;
  await act(async () => {
    await a.room.update(sessionId(asha.id), { ...session, stage: "decide", opened: { ...session.opened, decide: 2 },
      results: [], voters: 0, voteCloseSeal: seal } satisfies Session);
  });
  const route = vi.fn();
  const request: PortalRequest = async <T,>(method: string, path: string) => {
    route(method, path);
    return { workshopId: session.id, seal, countedBallotSeq: null } as T;
  };
  const mountReceipt = () => mountWorkshop(a.room, a.kv, asha, undefined, undefined, undefined, request);
  const view = await mountReceipt();
  const check = must(view.button("Check counted ballot"));
  await act(() => {
    must(view.button("Close workshop")).click();
    check.click();
  });
  expect(route).not.toHaveBeenCalled();

  await act(() => render(null, view.host));
  const reopened = await mountReceipt();
  await reopened.click("Check counted ballot");
  expect(route).toHaveBeenCalledExactlyOnceWith("GET", expect.stringContaining("/workshop-ballot-receipt?"));
  expect(reopened.text()).toContain("Portal did not count a ballot from you");
});
