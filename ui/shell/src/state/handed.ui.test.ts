// @vitest-environment happy-dom
// "Handed to you" in the island: which hand-over shows, when it keeps quiet, and what a press does.
import { batch } from "@preact/signals";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { presenting } from "./audience";
import { focusDimActive } from "./focusDimSignals";
import { screenShared } from "./glanceSafeStore";
import { __resetHandedForTests, wireHanded } from "./handed";
import { HANDED_FOR_MS, HANDED_KEY, answer, handedNow, parseAnswered, ANSWERS_MAX } from "./handedLogic";
import { activityState, routeAct, withoutShellActivities, type RouteEnv } from "./islandActivities";
import { discussionSheet, loadIndex, markRead, activeTeamScope, resetDiscussionsForTests, wireDiscussions } from "./itemDiscussions";
import { entryValue, type DiscussionEntry } from "./itemDiscussionsLogic";
import { quietActive } from "./quietSignals";
import { apps, contexts, eventTaps, layout } from "./store";
import { must } from "../testSupport";

const room = vi.hoisted(() => ({ entries: [] as unknown[], head: 1 }));
vi.mock("./coreRooms", async (orig) => ({ ...(await orig<typeof import("./coreRooms")>()), readCoreRoom: vi.fn(async () => ({ head: room.head, entries: room.entries, gone: [], whole: true })) }));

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
const card = () => activityState.value.items[HANDED_KEY];
const env = { command: vi.fn(), openRequest: vi.fn(), openRequests: vi.fn(), openApp: vi.fn(), dropLegacy: vi.fn(), toast: vi.fn() } as unknown as RouteEnv;
const act = (op: string, action?: string) => routeAct(env, op, HANDED_KEY, action, activityState.peek());

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { headers: { "content-type": "application/json" } })));
  localStorage.clear(); seq = 1; room.entries = []; room.head = 1;
  contexts.value = tree();
  apps.value = [{ id: CANVAS, enabled: true, scope: { kind: "local" }, manifest: { id: CANVAS, name: "Canvas", capabilities: [], views: [{ id: "main", title: "Canvas", slots: ["pane"] }] } }] as never;
  wireDiscussions(); wireHanded();
  await loadIndex(must(activeTeamScope.peek()));
});
afterEach(() => {
  __resetHandedForTests(); resetDiscussionsForTests();
  batch(() => { presenting.value = false; screenShared.value = false; quietActive.value = false; focusDimActive.value = false; contexts.value = null; apps.value = []; layout.value = { mode: 1, items: [] } as never; });
  vi.useRealTimers(); vi.unstubAllGlobals();
});

describe("the entry", () => {
  it("says who handed what, with Open and Not now, and stays in this window", () => {
    expect(card()).toBeUndefined();
    hear(say("plan"));
    expect(card()).toMatchObject({ title: "Priya handed you The plan", subtitle: "In Canvas", actions: [{ id: "open", label: "Open" }, { id: "later", label: "Not now" }] });
    expect(withoutShellActivities(activityState.value).items).toEqual({});
  });
  it("is one for all of them, the newest first", () => {
    hear(say("plan"), say("map", { with: { to: me, by: sara, at: NOW } }));
    expect(card()).toMatchObject({ title: "Sara handed you The map", subtitle: "In Canvas · 1 more" });
    act("action", "later");
    expect(card()).toMatchObject({ title: "Priya handed you The plan", subtitle: "In Canvas" });
    act("dismiss");
    expect(card()).toBeUndefined();
  });
  it("says when an agent handed it for them", () => {
    hear(say("plan", { with: { to: me, by: priya, at: NOW, via: "Claude" } }));
    expect(card()).toMatchObject({ title: "Priya via Claude handed you The plan" });
  });
  it("does not name an app that is not here", () => {
    apps.value = [];
    hear(say("plan"));
    expect(card()).toMatchObject({ title: "Priya handed you The plan", subtitle: undefined });
  });
  it("is not there for another person, one's own hand-over, a settled one, or once it was taken back or read", () => {
    hear(say("a", { with: { to: sara, by: priya, at: NOW } }), say("b", { with: { to: me, by: me, at: NOW } }), say("c", { resolved: { by: priya, at: NOW } }), say("d", { with: undefined }), say("e", { with: { to: me, by: priya, at: NOW - HANDED_FOR_MS } }));
    expect(card()).toBeUndefined();
    hear(say("plan"));
    expect(card()).toBeDefined();
    hear(say("plan", { with: undefined }));
    expect(card()).toBeUndefined();
    hear(say("plan"));
    markRead(must(activeTeamScope.peek()), "cnv_plan", 3);
    expect(card()).toBeUndefined();
  });
  it("goes when the person works in another workspace", () => {
    hear(say("plan"));
    contexts.value = tree("acc/two");
    expect(card()).toBeUndefined();
  });
  it("waits while others may see the screen or the person asked for quiet", () => {
    hear(say("plan"));
    for (const s of [presenting, screenShared, quietActive, focusDimActive]) {
      s.value = true;
      expect(card()).toBeUndefined();
      s.value = false;
      expect(card()).toBeDefined();
    }
  });
});

describe("a press", () => {
  it("Open brings up the item with its discussion, and answers it", () => {
    hear(say("plan"));
    expect(act("action", "open")).toBe("ok");
    expect(JSON.stringify(layout.value?.items)).toContain("plan");
    expect(discussionSheet.value).toMatchObject({ mode: "item", item: { appId: CANVAS, key: "plan", title: "The plan" } });
    discussionSheet.value = null;
    expect(card()).toBeUndefined();
  });
  it("Open shows the discussion alone when the app is not here", () => {
    apps.value = [];
    hear(say("plan"));
    act("open");
    expect(discussionSheet.value).toMatchObject({ mode: "item", item: { key: "plan" } });
  });
  it("Not now holds after a restart, until it is handed over again", () => {
    hear(say("plan"));
    act("action", "later");
    hear(say("plan", { count: 4, lastSeq: 4, lastAt: NOW }));
    expect(card()).toBeUndefined();
    expect(Object.values(JSON.parse(must(localStorage.getItem("mini.handed.answered.v1"))))).toEqual([NOW - 1000]);
    hear(say("plan", { with: { to: me, by: priya, at: NOW } }));
    expect(card()).toBeDefined();
  });
  it("in another window counts here", () => {
    hear(say("plan"));
    const scope = must(activeTeamScope.peek());
    localStorage.setItem("mini.handed.answered.v1", JSON.stringify({ [`acc|u_me|${scope.key}|${discussionEntryId(CANVAS, "plan")}`]: NOW }));
    window.dispatchEvent(new StorageEvent("storage", { key: "mini.handed.answered.v1" }));
    expect(card()).toBeUndefined();
  });
  it("leaves while the person reads the discussion", () => {
    hear(say("plan"));
    discussionSheet.value = { mode: "item", item: { appId: CANVAS, key: "plan", title: "", scope: must(activeTeamScope.peek()) } };
    expect(card()).toBeUndefined();
  });
});

describe("answers on this computer", () => {
  it("keep the newest ones, and only what is an answer", () => {
    let all = {};
    for (let i = 0; i <= ANSWERS_MAX; i++) all = answer(all, `p|${i}`, i);
    expect(Object.keys(all)).toHaveLength(ANSWERS_MAX);
    expect(all).not.toHaveProperty("p|0");
    expect(answer({ a: 5 }, "a", 3)).toEqual({ a: 5 });
    expect(parseAnswered({ a: 1, b: "x", c: null })).toEqual({ a: 1 });
    expect(parseAnswered([1])).toEqual({});
  });
  it("belong to one account and workspace", () => {
    const e = { ...entry("plan"), id: "x" } as DiscussionEntry;
    const i = { me: "u_me", unread: () => 1, answered: { "one|x": NOW }, now: NOW };
    expect(handedNow([e], { ...i, place: "one" })).toEqual([]);
    expect(handedNow([e], { ...i, place: "two" })).toHaveLength(1);
  });
});
