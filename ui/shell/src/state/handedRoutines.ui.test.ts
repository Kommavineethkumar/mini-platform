// @vitest-environment happy-dom
// "When a teammate hands you something": what Recipes is told, once for each hand-over, also with another window open or a routine busy.
import { batch } from "@preact/signals";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { parseItemLink } from "@mini/types/itemLink";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { __resetHandedForTests } from "./handed";
import { BUSY_WAIT_MS, HANDED_EVENT, TELL_MAX, TOLD_KEY, __resetHandedRoutinesForTests, wireHandedRoutines } from "./handedRoutines";
import { activeTeamScope, loadIndex, resetDiscussionsForTests, wireDiscussions } from "./itemDiscussions";
import { entryValue, type DiscussionEntry } from "./itemDiscussionsLogic";
import { apps, contexts, eventTaps } from "./store";
import { must } from "../testSupport";

const room = vi.hoisted(() => ({ entries: [] as unknown[], head: 1 }));
vi.mock("./coreRooms", async (orig) => ({ ...(await orig<typeof import("./coreRooms")>()), readCoreRoom: vi.fn(async () => ({ head: room.head, entries: room.entries, gone: [], whole: true })) }));

const CANVAS = "dev.mini.canvas", NOW = 1_790_000_000_000;
const app = (id: string, name: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"] }] } });
const tree = (workspace = "acc/ws") => ({
  active: { account: "acc", org: "org", workspace }, local: [],
  accounts: [{ id: "acc", user: { id: "u_me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: ["acc/ws", "acc/two"].map((id) => ({ id, name: id, role: "member", projects: [] })) }] }],
}) as never;
const priya = { id: "u_priya", name: "Priya" }, me = { id: "u_me", name: "Ana" };
const entry = (key: string, over: object = {}) => ({ id: "", seq: 0, app: CANVAS, view: "main", key, title: `The ${key}`, conversation: `cnv_${key}`, count: 3, lastSeq: 3, lastAt: NOW - 1000, last: priya, with: { to: me, by: priya, at: NOW - 1000 }, ...over });
let seq = 1;
const say = (key: string, over: object = {}) => ({ op: "set", id: discussionEntryId(CANVAS, key), value: entryValue(entry(key, over) as DiscussionEntry), seq: ++seq, by: "u_priya", at: NOW });
const hear = (...entries: ReturnType<typeof say>[]) => {
  const ev = { type: "portal.collab.ops", account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "acc/ws", projectId: null }, target: { kind: "collab", id: "core/items" }, data: { head: seq, ops: entries } };
  for (const t of [...eventTaps]) t(ev as never);
};
const handed = (at: number) => ({ with: { to: me, by: priya, at } });
type Sent = { action: string; input: { event: string; payload: Record<string, string> }; idempotencyKey: string };
let sent: Sent[] = [], answers: object[] = [];
const titles = () => sent.map((s) => s.input.payload.title);

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { headers: { "content-type": "application/json" } })));
  localStorage.clear(); seq = 1; room.entries = []; sent = []; answers = [];
  vi.spyOn(api, "invoke").mockImplementation(async (r) => { sent.push(r as Sent); return { status: "ok", output: answers.shift() ?? { records: [], started: 1 }, invocation: "i" } as never; });
  contexts.value = tree();
  apps.value = [app(CANVAS, "Canvas"), app("dev.mini.recipes", "Recipes")] as never;
  wireDiscussions(); wireHandedRoutines();
  await loadIndex(must(activeTeamScope.peek()));
});
afterEach(() => {
  __resetHandedRoutinesForTests(); __resetHandedForTests(); resetDiscussionsForTests();
  batch(() => { contexts.value = null; apps.value = []; });
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

it("tells the name, the link and who handed it over, never the note, and once", async () => {
  hear(say("plan"));
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ action: "recipes.trigger.event.v1", input: { event: HANDED_EVENT } });
  const { link, ...rest } = must(sent[0]).input.payload;
  expect(rest).toEqual({ title: "The plan", from: "Priya" });
  expect(parseItemLink(must(link))).toMatchObject({ app: CANVAS, key: "plan", workspace: "ws" });
  hear(say("plan", { count: 4, lastSeq: 4 })); // one more message about it is not another hand-over
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toHaveLength(1);
  hear(say("plan", { ...handed(NOW), lastSeq: 5 })); // handed over again is
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toHaveLength(2);
  expect(must(sent[1]).idempotencyKey).not.toBe(must(sent[0]).idempotencyKey);
});

it("says nothing of what a teammate was handed, and nothing twice after Mini opens again", async () => {
  hear(say("theirs", { with: { to: priya, by: { id: "u_sara", name: "Sara" }, at: NOW } }), say("plan"));
  await vi.advanceTimersByTimeAsync(0);
  expect(titles()).toEqual(["The plan"]);
  const kept = must(localStorage.getItem(TOLD_KEY));
  __resetHandedRoutinesForTests();
  localStorage.setItem(TOLD_KEY, kept);
  wireHandedRoutines();
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toHaveLength(1);
});

it("gives a routine at work the next one when it is done, the longest wait first", async () => {
  answers = [{ started: 1 }, { started: 0, busy: 1 }, { started: 0, busy: 1 }, { started: 1 }];
  hear(say("second", handed(NOW - 100)), say("first", handed(NOW - 900)));
  await vi.advanceTimersByTimeAsync(0);
  expect(titles()).toEqual(["The first", "The second"]);
  await vi.advanceTimersByTimeAsync(BUSY_WAIT_MS * 5);
  expect(titles()).toEqual(["The first", "The second", "The second", "The second"]);
  expect(new Set(sent.map((s) => s.idempotencyKey)).size).toBe(4);
});

it("keeps to the newest after a long time away, stops where the person left the workspace, and is quiet without Recipes", async () => {
  hear(...Array.from({ length: TELL_MAX + 3 }, (_, i) => say(`n${i}`, handed(NOW - 60_000 + i))));
  await vi.advanceTimersByTimeAsync(0);
  expect(titles()).toEqual(Array.from({ length: TELL_MAX }, (_, i) => `The n${i + 3}`));
  sent = []; answers = [{ started: 0, busy: 1 }];
  hear(say("late", handed(NOW)));
  await vi.advanceTimersByTimeAsync(0);
  contexts.value = tree("acc/two");
  await vi.advanceTimersByTimeAsync(BUSY_WAIT_MS * 3);
  expect(titles()).toEqual(["The late"]);
  contexts.value = tree(); sent = [];
  apps.value = [app(CANVAS, "Canvas"), app("dev.mini.recipes", "Recipes", false)] as never;
  hear(say("alone", handed(NOW)));
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toEqual([]);
});
