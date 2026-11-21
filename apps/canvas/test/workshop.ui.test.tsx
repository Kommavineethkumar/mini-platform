// @vitest-environment happy-dom
// A facilitated workshop between real SDK rooms over a relay with the portal's ifSeq and merge rules (copied from
// collab.ui.test.tsx): two teammates and a view-only member run it end to end in the list view, drafts stay on each
// device until the vote opens, and reconnects, late joins and a publication that stops part-way all come out right.
// `mini.kv` and the Team board API are faked; the panel is the real one.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { capabilitiesFor, collabScopeKey, type CollabDocArrangement, type CollabDocEntry, type CollabRole, type CollabScope, type WireOp, type WirePresence } from "@mini/types";
import { MiniApiError, createCollabRoom, isCollabPermissionError, type CollabDriver, type CollabDriverContext, type CollabDriverEvent, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { useCollabRoom } from "@mini/kit";
import { WorkshopPanel, type WorkshopRoom } from "../src/WorkshopPanel";
import { WORKSHOP_ROOM, readSession, sessionId, validEntry, type Person, type Session, type WorkshopEntry } from "../src/workshop";
import { draftKey, type PortalRequest } from "../src/workshopIo";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function teamScope(role: CollabRole, self: Person): CollabScope {
  const ids = { account: "acc_1", orgId: "org_1", workspaceId: "ws_1" };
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
  refuseAfter(n: number): void; hold(user: string): void; release(user: string): void; status(status: "live" | "offline"): void;
  driver(ctx: CollabDriverContext): CollabDriver;
}
function relay(name = "canvas"): Relay {
  let head = 0, paused = false, allowed = Infinity;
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
    status(status: "live" | "offline") { for (const m of members) m.deliver({ k: "status", status }); },
    /** Requests wait at the portal's door: `step` lets the oldest one in, `resume` all of them. */
    pause() { paused = true; },
    step() { waiting.shift()?.(); },
    resume() { paused = false; waiting.splice(0).forEach((go) => go()); },
    get waiting() { return waiting.length; },
    /** Let `n` more requests in, then refuse every later one whole, as the portal refuses invalid ops. */
    refuseAfter(n: number) { allowed = n; },
    driver: (ctx: CollabDriverContext): CollabDriver => {
      if (ctx.room !== name) return other(ctx.room).driver(ctx);
      const listeners = new Set<(m: CollabDriverEvent) => void>();
      const me = { user: ctx.scope.self?.id ?? "", deliver: (m: CollabDriverEvent) => [...listeners].forEach((cb) => cb(copy(m))), held: null as CollabDriverEvent[] | null };
      members.add(me);
      const others = (m: CollabDriverEvent) => { for (const x of members) if (x !== me) (x.held ? x.held.push(m) : x.deliver(m)); };
      return {
        async load() {
          const doc = Object.fromEntries([...entries].map(([id, e]): [string, CollabDocEntry<unknown>] => [id, e.tomb ? { tomb: true, seq: e.seq, by: e.by, at: 1 } : { value: copy(e.value), seq: e.seq, by: e.by, at: 1 }]));
          const arr = Object.fromEntries([...arrangement].map(([k, a]): [string, CollabDocArrangement<unknown>] => [k, a.tomb ? { tomb: true, seq: a.seq, by: a.by } : { value: copy(a.value), seq: a.seq, by: a.by }]));
          return { doc: { v: 1, room: ctx.room, head, entries: doc, arrangement: arr }, head };
        },
        async send(ops) {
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
    },
  };
  return net;
}

function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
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

/** The Team board API as the portal answers it: tasks get ids; `failAt` refuses that create once. */
function fakeBoard(failAt?: number) {
  const tasks: { id: string; title: string; notes: string; labels: string[]; assignee: string | null; due: string | null }[] = [];
  let creates = 0, failed = false;
  const request: PortalRequest = async <T,>(method: string, _path: string, body?: unknown): Promise<T> => {
    if (method === "GET") return { tasks: tasks.filter((t) => t.labels.includes("Workshop")) } as T;
    creates++;
    if (creates === failAt && !failed) { failed = true; throw new MiniApiError("upstream_error", "The portal did not answer.", 503); }
    const t = { id: `tsk_${tasks.length + 1}`, ...(body as any) };
    tasks.push(t);
    return { task: t } as T;
  };
  return { tasks, request };
}

const hosts: HTMLElement[] = [];
const rooms: WorkshopRoom[] = [];
afterEach(() => {
  for (const h of hosts.splice(0)) { render(null, h); h.remove(); }
  for (const r of rooms.splice(0)) r.close();
  vi.restoreAllMocks();
});

const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

function Harness(p: { room: WorkshopRoom; me: Person; kv: any; request?: PortalRequest }) {
  const state = useCollabRoom<WorkshopEntry, never>(p.room);
  return <WorkshopPanel room={p.room} state={state} error={null} me={p.me} people={PEOPLE} kv={p.kv} request={p.request} onClose={() => {}} />;
}

/** One person's device: their own `mini.collab` and `mini.kv`, and the panel open on the workshop room. */
async function join(net: Relay, role: CollabRole, me: Person, request?: PortalRequest) {
  const c = fakeCollab(teamScope(role, me), net);
  const room = await c.collab.room<WorkshopEntry, never>(WORKSHOP_ROOM, { validate: validEntry, presenceMs: 0 });
  rooms.push(room);
  const host = document.createElement("div");
  document.body.append(host);
  hosts.push(host);
  await act(async () => { render(<Harness room={room} me={me} kv={c.kv} request={request} />, host); });
  await tick();
  const buttons = () => [...host.querySelectorAll("button")];
  const ui = {
    room, kv: c.kv, host,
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
const ideasIn = (net: Relay) => [...net.room(WORKSHOP_ROOM).entries.entries()].filter(([id, e]) => id.startsWith("i:") && !e.tomb).map(([, e]) => (e.value as any).text).sort();

async function startWorkshop(net: Relay, board = fakeBoard()) {
  const a = await join(net, "admin", asha, board.request);
  const b = await join(net, "member", ben);
  await a.type(".wk-form input", "Which onboarding fix do we ship first?");
  await a.click("Start workshop");
  await tick();
  return { a, b, board };
}

describe("a facilitated workshop", () => {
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
    expect(b.kv.store.get(draftKey(sessionIn(net)!.id))).toHaveLength(2);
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
    await b.kv.set(draftKey(sid), [{ id: draftId, text: "An onboarding checklist", at: 1 }]);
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

  it("keeps drafts that missed the vote on the device, marked as too late, until their author discards them", async () => {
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
    expect(b.text()).toContain("1 draft of yours was not shared before voting closed");
    await b.click("Discard");
    expect(b.kv.store.size).toBe(0);
  });

  it("finishes a publication that stopped part-way on retry, creating each task once", async () => {
    const net = relay();
    const board = fakeBoard(2);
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

    // The second create failed: the workshop records that publishing started, and everyone can see what is pending.
    expect(board.tasks).toHaveLength(1);
    expect(sessionIn(net)!.publication?.state).toBe("publishing");
    expect(a.text()).toContain("Publishing stopped part-way");
    expect(a.text()).toContain('You started publishing "An onboarding checklist" with 2 follow-up tasks');

    // A fresh device for the same facilitator (a reload) retries from what the room recorded.
    const again = await join(net, "admin", asha, board.request);
    await again.click("Retry publication");
    await tick(40);
    expect(board.tasks.map((t) => t.title)).toEqual(["Write the checklist copy", "Put it in the first-run flow", "An onboarding checklist"]);
    expect(sessionIn(net)!.publication).toMatchObject({ state: "published", decisionTask: { id: "tsk_3" }, tasks: [{ id: "tsk_1" }, { id: "tsk_2" }] });
    expect(b.text()).toContain('Decision "An onboarding checklist" is task tsk_3');
    expect(again.button("Retry publication")).toBeNull();
  });
});
