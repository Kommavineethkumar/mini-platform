// @vitest-environment happy-dom
// "They finished it" in the island: what the person handed over is done, by whom, and what a press does.
import { batch } from "@preact/signals";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { presenting } from "./audience";
import { focusDimActive } from "./focusDimSignals";
import { screenShared } from "./glanceSafeStore";
import { __resetHandedForTests, wireHanded } from "./handed";
import { HANDED_KEY } from "./handedLogic";
import { activityState, routeAct, withoutShellActivities, type RouteEnv } from "./islandActivities";
import { discussionSheet, loadIndex, activeTeamScope, resetDiscussionsForTests, wireDiscussions } from "./itemDiscussions";
import { applyChange, doneWords, entryValue, parseEntry, type DiscussionEntry } from "./itemDiscussionsLogic";
import { quietActive } from "./quietSignals";
import { cameIn, keepHanded, resetAwayForTests } from "./awayHanded";
import { __resetTheyFinishedForTests, awayRead, wireTheyFinished } from "./theyFinished";
import { DONE_FOR_MS, DONE_KEY } from "./theyFinishedLogic";
import { apps, contexts, eventTaps, layout } from "./store";
import { must } from "../testSupport";

const room = vi.hoisted(() => ({ entries: [] as unknown[], head: 1 }));
vi.mock("./coreRooms", async (orig) => ({ ...(await orig<typeof import("./coreRooms")>()), readCoreRoom: vi.fn(async () => ({ head: room.head, entries: room.entries, gone: [], whole: true })) }));

// The person is back: "While you were away" is only for them.
vi.mock("./teamStatus", async (orig) => ({ ...(await orig<typeof import("./teamStatus")>()), amAway: { value: false, peek: () => false } }));

const CANVAS = "dev.mini.canvas", NOW = 1_790_000_000_000;
const tree = (workspace = "acc/ws") => ({
  active: { account: "acc", org: "org", workspace }, local: [],
  accounts: [{ id: "acc", user: { id: "u_me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: ["acc/ws", "acc/two"].map((id) => ({ id, name: id, role: "member", projects: [] })) }] }],
}) as never;
const priya = { id: "u_priya", name: "Priya" }, sara = { id: "u_sara", name: "Sara" }, me = { id: "u_me", name: "Ana" };
const entry = (key: string, over: object = {}) => ({ id: "", seq: 0, app: CANVAS, view: "main", key, title: `The ${key}`, conversation: `cnv_${key}`, count: 3, lastSeq: 3, lastAt: NOW - 1000, last: priya, with: { to: me, by: priya, at: NOW - 1000 }, ...over });
let seq = 1;
const say = (key: string, over: object = {}) => ({ op: "set", id: discussionEntryId(CANVAS, key), value: entryValue(entry(key, over) as DiscussionEntry), seq: ++seq, by: "u_priya", at: NOW });
/** A teammate's change arrives. */
const hear = (...entries: ReturnType<typeof say>[]) => {
  const ev = { type: "portal.collab.ops", account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "acc/ws", projectId: null }, target: { kind: "collab", id: "core/items" }, data: { head: seq, ops: entries } };
  for (const t of [...eventTaps]) t(ev as never);
};
const card = () => activityState.value.items[DONE_KEY];
const env = { command: vi.fn(), openRequest: vi.fn(), openRequests: vi.fn(), openApp: vi.fn(), dropLegacy: vi.fn(), toast: vi.fn() } as unknown as RouteEnv;
const act = (op: string, action?: string) => routeAct(env, op, DONE_KEY, action, activityState.peek());

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { headers: { "content-type": "application/json" } })));
  localStorage.clear(); seq = 1; room.entries = []; room.head = 1;
  contexts.value = tree();
  apps.value = [{ id: CANVAS, enabled: true, scope: { kind: "local" }, manifest: { id: CANVAS, name: "Canvas", capabilities: [], views: [{ id: "main", title: "Canvas", slots: ["pane"] }] } }] as never;
  wireDiscussions(); wireHanded(); wireTheyFinished();
  await loadIndex(must(activeTeamScope.peek()));
});
afterEach(() => {
  __resetTheyFinishedForTests(); __resetHandedForTests(); resetDiscussionsForTests();
  batch(() => { presenting.value = false; screenShared.value = false; quietActive.value = false; focusDimActive.value = false; contexts.value = null; apps.value = []; layout.value = { mode: 1, items: [] } as never; });
  vi.useRealTimers(); vi.unstubAllGlobals();
});

/** Priya pressed Done on what this person handed them. */
const over = (o: object = {}) => ({ with: undefined, done: { by: priya, from: me, at: NOW - 500, ...o } });

describe("the entry", () => {
  it("says who is done with what, with Open and OK, and stays in this window", () => {
    hear(say("plan", { with: { to: priya, by: me, at: NOW - 1000 } }));
    expect(card()).toBeUndefined();
    hear(say("plan", over()));
    expect(card()).toMatchObject({ title: "Priya is done with The plan", subtitle: "In Canvas", actions: [{ id: "open", label: "Open" }, { id: "ok", label: "OK" }] });
    expect(withoutShellActivities(activityState.value).items).toEqual({});
  });
  it("says when a teammate resolved it, and which agent did it for them", () => {
    hear(say("plan", { with: { to: priya, by: me, at: NOW - 1000 }, resolved: { by: sara, at: NOW, via: "Claude" } }));
    expect(card()).toMatchObject({ title: "Sara via Claude finished The plan" });
  });
  it("is one for all of them, the newest first", () => {
    hear(say("plan", over()), say("map", over({ by: sara, at: NOW })));
    expect(card()).toMatchObject({ title: "Sara is done with The map", subtitle: "In Canvas · 1 more" });
    act("action", "ok");
    expect(card()).toMatchObject({ title: "Priya is done with The plan", subtitle: "In Canvas" });
    act("dismiss");
    expect(card()).toBeUndefined();
  });
  it("is not there for what another handed over, what the person settled or took back, or old news", () => {
    hear(
      say("a", over({ from: sara })), say("b", over({ by: me })), say("c", { with: undefined }), say("d", over({ at: NOW - DONE_FOR_MS })),
      say("e", { with: { to: priya, by: me, at: 1 }, resolved: { by: me, at: NOW } }), say("f", { resolved: { by: priya, at: NOW } }), say("g", { with: { to: me, by: me, at: 1 }, resolved: { by: priya, at: NOW } }),
    );
    expect(card()).toBeUndefined();
  });
  it("waits while others may see the screen or the person asked for quiet", () => {
    hear(say("plan", over()));
    for (const s of [presenting, screenShared, quietActive, focusDimActive]) {
      s.value = true;
      expect(card()).toBeUndefined();
      s.value = false;
      expect(card()).toBeDefined();
    }
  });
  it("does not hide what is handed to the person, nor the other way round", () => {
    hear(say("plan", over()), say("map"));
    expect(card()).toBeDefined();
    expect(activityState.value.items[HANDED_KEY]).toBeDefined();
    act("action", "ok");
    expect(activityState.value.items[HANDED_KEY]).toBeDefined();
  });
});

describe("a press", () => {
  it("Open brings up the item with its discussion, once", () => {
    hear(say("plan", over()));
    expect(act("action", "open")).toBe("ok");
    expect(discussionSheet.value).toMatchObject({ mode: "item", item: { appId: CANVAS, key: "plan", title: "The plan" } });
    discussionSheet.value = null;
    expect(card()).toBeUndefined();
  });
  it("OK holds until it is handed over and done again", () => {
    hear(say("plan", over()));
    act("action", "ok");
    hear(say("plan", { ...over(), count: 4, lastSeq: 4 }));
    expect(card()).toBeUndefined();
    hear(say("plan", over({ at: NOW })));
    expect(card()).toBeDefined();
  });
  it("is said once with \"While you were away\": read or answered in one place, it is no news in the other", () => {
    resetAwayForTests();
    const scope = must(activeTeamScope.value), gone = (key: string) => keepHanded(scope, { app: CANVAS, key, title: `The ${key}`, to: priya, at: NOW - 5000 });
    gone("plan"); hear(say("plan", over({ at: NOW })));
    expect(card()).toBeTruthy(); expect(cameIn(scope)).toHaveLength(1);
    awayRead(scope);
    expect(card()).toBeUndefined(); expect(cameIn(scope)).toHaveLength(0);
    gone("budget"); hear(say("budget", over({ at: NOW })));
    expect(cameIn(scope)).toHaveLength(1);
    act("action", "ok");
    expect(card()).toBeUndefined(); expect(cameIn(scope)).toHaveLength(0);
  });
  it("is not needed once the person has read the discussion", () => {
    discussionSheet.value = { mode: "item", item: { appId: CANVAS, key: "plan", title: "", scope: must(activeTeamScope.peek()) } };
    hear(say("plan", over()));
    discussionSheet.value = null;
    expect(card()).toBeUndefined();
  });
});

describe("what the index keeps", () => {
  const base = { app: CANVAS, view: "main", key: "plan", title: "The plan", conversation: "cnv_plan" };
  const held = applyChange(null, base, { kind: "hand", seq: 1, at: 10, by: me, to: priya });
  it("names who is done and who had handed it, and reads back the same", () => {
    const e = applyChange(held, base, { kind: "done", by: priya, at: 20, via: "Claude" });
    expect(e).toMatchObject({ done: { by: priya, from: me, at: 20, via: "Claude" } });
    expect(e.with).toBeUndefined();
    expect(parseEntry({ id: e.id, value: entryValue(e), seq: 0 })).toEqual(e);
    expect([doneWords(e, "u_me"), doneWords(e, "u_priya"), doneWords({ ...e, lastAt: 21 }, "u_me")]).toEqual(["Done by Priya via Claude", "Done by you via Claude", ""]);
  });
  it("forgets it when the item is handed over again, and says nothing of one taken back", () => {
    const e = applyChange(held, base, { kind: "done", by: priya, at: 20 });
    expect(applyChange(e, base, { kind: "hand", seq: 2, at: 30, by: me, to: sara }).done).toBeUndefined();
    expect(applyChange(held, base, { kind: "done" }).done).toBeUndefined();
    expect(applyChange(held, base, { kind: "done", by: me, at: 20 }).done).toBeUndefined();
    // A second Done, from a window that did not know, changes nothing.
    expect(applyChange(e, base, { kind: "done", by: sara, at: 25 }).done).toEqual(e.done);
  });
});
