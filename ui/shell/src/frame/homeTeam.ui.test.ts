// @vitest-environment happy-dom
// "With your team" on the home page: what teammates did since the last look, one row a thing, each opening its own; nothing in a
// personal workspace, on a quiet day, or while titles are held back; and rows that go once they were seen, never while being read.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { OrgNotification } from "@mini/types";
import { discussionEntryId, discussionTitle } from "@mini/types/itemDiscussion";
import type { SbEntry } from "../state/sidebarModel";
import { presenting } from "../state/audience";
import { AWAY_MS } from "../state/homeTeam";
import { resetHomeTeamForTests } from "../state/homeTeamStore";
import { inboxItems } from "../state/inbox";
import { toItems } from "../state/inboxLogic";
import { overId, overValue } from "../state/handWork";
import { lookHanded, resetHandForTests } from "../state/handWorkStore";
import { activeTeamScope, discussionSheet, loadIndex, markRead, resetDiscussionsForTests } from "../state/itemDiscussions";
import { emptyLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import * as here from "../state/peopleHere";
import type { Person } from "../state/peopleHereLogic";
import { ownLayoutRev, resetSharedLayoutsForTests, team, type TeamLayout } from "../state/sharedLayouts";
import { now } from "../state/sidebar";
import { apps, contexts, layout, pendingRequests, recents, winW } from "../state/store";
import { activitySheet, loadActivity, lookedAt, resetActivityForTests } from "../state/teamActivity";
import { activityId } from "../state/teamActivityLogic";
import { must } from "../testSupport";
import { Panes } from "./Panes";

const sb = vi.hoisted(() => ({ entries: null as unknown as { value: SbEntry[] } }));
const room = vi.hoisted(() => ({ entries: [] as { id: string; value: unknown; seq: number; by: string; at: number }[], changed: [] as { id: string; value: unknown; seq: number; by: string; at: number }[], starters: [] as { id: string; value: unknown; seq: number; by: string; at: number }[] }));
vi.mock("../state/sidebar", async (orig) => {
  const { signal } = await import("@preact/signals");
  sb.entries = signal<SbEntry[]>([]);
  return { ...(await orig<Record<string, unknown>>()), entries: sb.entries, wireSidebar: () => undefined };
});
vi.mock("../state/peopleHere", async (orig) => {
  const { signal } = await import("@preact/signals");
  return { ...(await orig<Record<string, unknown>>()), peopleHere: signal<Person[]>([]), goToPerson: vi.fn(() => true) };
});
vi.mock("../state/coreRooms", async (orig) => ({ ...(await orig<Record<string, unknown>>()), readCoreRoom: vi.fn(async (_s: unknown, name: string) => { const entries = name === "activity" ? room.changed : room.entries; return { head: entries.length, entries, gone: [], whole: true }; }), startersIn: vi.fn(async () => room.starters) }));
vi.mock("../state/inbox", async (orig) => ({ ...(await orig<Record<string, unknown>>()), openInboxItem: vi.fn() }));
vi.mock("./LayoutPicker", async (orig) => ({ ...(await orig<Record<string, unknown>>()), LayoutPicker: () => h("div", { id: "layouts" }) }));
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null }));

const NOW = new Date(2026, 11, 9, 9, 0).getTime(), MIN = 60_000;
const NOTES = "dev.mini.notes";
const people = here.peopleHere as unknown as Signal<Person[]>;
const priya = (key: string, title: string): Person => ({ id: "priya", name: "Priya", seenAt: NOW, led: false, app: { id: NOTES, name: "Notes" }, item: { key, title } });
const talk = (key: string, title: string, lastSeq = 2, last = "priya") => ({ id: discussionEntryId(NOTES, key), seq: 1, by: last, at: 1, value: { v: 1, app: NOTES, view: "main", key, title, conversation: `c-${key}`, count: lastSeq, lastSeq, lastAt: NOW - 5 * MIN, lastBy: last, lastByName: "Priya" } });
const assigned = (id: string): OrgNotification => ({ id, kind: "task_assigned", taskId: `t-${id}`, assignee: "user:me", body: "", title: `Task ${id}`, sender: "Sara", workspaceId: "ws", projectId: null, createdAt: NOW - 10 * MIN, readAt: null }) as never;
const notes = (...n: OrgNotification[]) => { inboxItems.value = toItems("acc", "org", "Org", n); };
const TEAM = { active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [{ id: "mine", name: "Mine" }], accounts: [{ id: "acc", user: { id: "me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [] }] }] }] };
const layoutOf = (rev: string): TeamLayout => ({ bundle: { name: "Review bench", parts: {} } as never, mode: "suggested", rev, level: "workspace", dropped: [] });

let root: HTMLElement;
const show = () => act(() => render(h(Panes, {}), root));
const leave = () => act(() => render(null, root));
const section = () => root.querySelector<HTMLElement>('[data-home="team"]');
const rows = (name = "team") => [...root.querySelectorAll<HTMLButtonElement>(`[data-home=${name}] .home-row`)];
const said = () => rows().map((r) => [r.querySelector(".home-row-title")?.textContent, r.querySelector(".home-row-sub")?.textContent]);
const titles = () => said().map((r) => r[0]);
const press = (el: HTMLElement) => act(() => { el.focus(); el.click(); });
/** The person stays for a while and moves the pointer. */
const stay = (ms = 5000) => act(() => { vi.setSystemTime(Date.now() + ms); window.dispatchEvent(new Event("pointermove")); });
const index = async (...e: ReturnType<typeof talk>[]) => { room.entries = e; resetDiscussionsForTests(); await act(async () => { await loadIndex(must(activeTeamScope.peek())); }); };
let hidden = false;
const turn = (off: boolean) => act(() => { hidden = off; document.dispatchEvent(new Event("visibilitychange")); });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  now.value = NOW; hidden = false;
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
  winW.value = 1600; layoutMode.value = "shell"; layout.value = emptyLayout();
  apps.value = [{ id: NOTES, enabled: true, scope: { kind: "local" }, manifest: { id: NOTES, name: "Notes", category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Notes", slots: ["pane"] }] } }] as never;
  sb.entries.value = []; pendingRequests.value = []; recents.value = []; people.value = []; inboxItems.value = []; room.entries = []; room.changed = []; room.starters = [];
  contexts.value = TEAM as never;
  localStorage.clear(); resetHomeTeamForTests(); resetDiscussionsForTests(); resetSharedLayoutsForTests(); resetActivityForTests(); resetHandForTests();
  vi.clearAllMocks();
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  leave(); root.remove(); presenting.value = false; apps.value = []; contexts.value = null;
  Reflect.deleteProperty(document, "visibilityState");
  vi.useRealTimers(); vi.unstubAllGlobals();
});

it("a morning after: who is at work, what was said, what was given, each opening its own", async () => {
  people.value = [priya("roadmap", "Roadmap")];
  notes(assigned("1"));
  await index(talk("plan", "Launch plan"), talk("own", "My note", 4, "me"));
  show();
  expect(section()?.querySelector("h3")?.textContent).toBe("With your team");
  expect(said()).toEqual([
    ["Priya", "Roadmap in Notes"],
    ["Launch plan", "2 new comments, the last from Priya · 5 min ago"],
    ["Sara assigned you Task 1", "Board · 10 min ago"],
  ]);
  expect(rows()[0]?.querySelector(".home-state")?.textContent).toBe("Here now");
  press(must(rows()[2]));
  const { openInboxItem } = await import("../state/inbox");
  expect(openInboxItem).toHaveBeenCalledWith(must(inboxItems.value[0]).key);
  press(must(rows()[1]));
  expect(discussionSheet.value).toMatchObject({ mode: "item", item: { appId: NOTES, viewId: "main", key: "plan", title: "Launch plan" } });
  press(must(rows()[0]));
  expect(here.goToPerson).toHaveBeenCalledWith(expect.objectContaining({ id: "priya" }));
  // Pressed is no news any more, here and the next time.
  expect(section()).toBeNull();
  leave(); show();
  expect(section()).toBeNull();
  act(() => { people.value = [priya("other", "Budget")]; });
  expect(titles()).toEqual(["Priya"]);
});

it("a task handed over is on its card alone, and is no news once the card is gone; a comment on it still is", async () => {
  room.starters = [{ id: overId("me", "sara"), seq: 1, by: "sara", at: NOW - 10 * MIN, value: overValue({ words: "", tasks: [{ id: "t-1", title: "Task 1" }], talks: [], topics: [] }, "Sara", null) }];
  notes(assigned("1"), assigned("2"));
  show();
  await act(async () => { await lookHanded(true); });
  const card = () => [...root.querySelectorAll(".handed .home-row-title")].map((e) => e.textContent);
  expect(card()).toEqual(["Task 1"]);
  expect(titles()).toEqual(["Sara assigned you Task 2"]);
  const about = talk("t-1", "Task 1"), board = "dev.mini.teamboard";
  await index({ ...about, id: discussionEntryId(board, "t-1"), value: { ...about.value, app: board } });
  expect(titles()).toEqual(["Task 1", "Sara assigned you Task 2"]);
  room.starters = [];
  await act(async () => { await lookHanded(true); });
  expect(card()).toEqual([]);
  expect(titles()).toEqual(["Task 1", "Sara assigned you Task 2"]);
  leave(); show();
  expect(titles()).toEqual(["Task 1", "Sara assigned you Task 2"]);
  // Given again later, it is news again.
  notes({ ...assigned("1"), id: "9", createdAt: NOW - MIN } as never, assigned("2"));
  leave(); show();
  expect(titles()).toEqual(["Task 1", "Sara assigned you Task 1", "Sara assigned you Task 2"]);
});

it("a mention in the discussion of a project's item shows on its workspace's Home, which has no other row for it", async () => {
  const mention = (id: string, projectId: string | null) => ({ id, kind: "message", sender: "Priya", title: discussionTitle(NOTES, `in-${id}`), body: "Hi", createdAt: NOW - 5 * MIN, readAt: null, workspaceId: "ws", projectId, conversationId: `c-${id}`, messageId: `m-${id}` }) as never;
  notes(mention("project", "p1"), mention("here", null));
  await index(talk("in-here", "Launch plan"));
  show();
  expect(rows()).toHaveLength(2);
});

it("the keyboard goes on to the next row when the pressed one goes", async () => {
  await index(talk("plan", "Launch plan"), talk("spec", "Spec"));
  show();
  await act(async () => { rows()[0]?.focus(); rows()[0]?.click(); await Promise.resolve(); });
  await vi.waitFor(() => expect(document.activeElement).toBe(rows()[0]));
  expect(rows()).toHaveLength(1);
});

it("a personal workspace has no section, nor does a team place with nothing new", async () => {
  show();
  expect(section()).toBeNull();
  notes(assigned("1"));
  await index(talk("plan", "Launch plan"));
  expect(rows()).toHaveLength(2);
  people.value = [priya("roadmap", "Roadmap")];
  act(() => { contexts.value = { ...TEAM, active: { workspace: "mine" } } as never; });
  expect(section()).toBeNull();
});

it("presenting takes it off the page", async () => {
  await index(talk("plan", "Launch plan"));
  show();
  act(() => { presenting.value = true; });
  expect(root.textContent).not.toContain("Launch plan");
  act(() => { presenting.value = false; });
  expect(titles()).toEqual(["Launch plan"]);
});

it("four rows, then the rest in place", () => {
  notes(...["1", "2", "3", "4", "5", "6"].map(assigned));
  show();
  expect(rows()).toHaveLength(4);
  const more = must(section()?.querySelector<HTMLButtonElement>(".home-sec-head .btn"));
  expect(more.textContent).toBe("Show 2 more");
  act(() => more.click());
  expect(rows()).toHaveLength(6);
});

it("one thing is one row on the whole page", async () => {
  const item = (id: string, title: string, loading = false): SbEntry => ({ appId: NOTES, id, kind: "item", title, lastActiveAt: NOW - MIN, state: { loading } });
  sb.entries.value = [item("plan", "Launch plan"), item("spec", "Spec", true), item("rest", "Something else")];
  await index(talk("plan", "Launch plan"), talk("spec", "Spec"));
  show();
  expect(titles()).toEqual(["Launch plan"]);
  expect(rows("now").map((r) => r.querySelector(".home-row-title")?.textContent)).toEqual(["Spec"]);
  expect(rows("recent").map((r) => r.querySelector(".home-row-title")?.textContent)).toEqual(["Something else"]);
  // Read: it is a place to go back to again.
  act(() => markRead(must(activeTeamScope.peek()), "c-plan", 2));
  expect(section()).toBeNull();
  expect(rows("recent")).toHaveLength(2);
});

it("rows stay while they are read, and are gone the next time, until something new is said", async () => {
  await index(talk("plan", "Launch plan"));
  show(); stay(); stay();
  expect(titles()).toEqual(["Launch plan"]);
  leave(); show();
  expect(section()).toBeNull();
  leave();
  await index(talk("plan", "Launch plan", 3));
  show();
  expect(titles()).toEqual(["Launch plan"]);
});

it("a page that only flashed by, or that nobody was in front of, keeps its news", async () => {
  await index(talk("plan", "Launch plan"));
  show(); stay(100); leave();
  show(); vi.setSystemTime(Date.now() + 60 * MIN); leave();
  show();
  expect(titles()).toEqual(["Launch plan"]);
});

it("a short look away keeps the rows, a long one starts a new look", async () => {
  await index(talk("plan", "Launch plan"));
  show(); stay();
  turn(true); vi.setSystemTime(Date.now() + MIN); turn(false);
  expect(titles()).toEqual(["Launch plan"]);
  stay(); turn(true); vi.setSystemTime(Date.now() + AWAY_MS); turn(false);
  expect(section()).toBeNull();
});

it("each workspace has its own mark", async () => {
  notes(assigned("1"));
  show(); stay();
  const other = { ...TEAM, active: { ...TEAM.active, workspace: "acc/ws2" }, accounts: [{ ...TEAM.accounts[0], orgs: [{ ...TEAM.accounts[0]?.orgs[0], workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [] }, { id: "acc/ws2", name: "Sales", role: "member", projects: [] }] }] }] };
  act(() => { contexts.value = other as never; });
  expect(section()).toBeNull();
  act(() => { notes({ ...assigned("2"), workspaceId: "ws2" } as never, assigned("1")); });
  expect(titles()).toEqual(["Sara assigned you Task 2"]);
  act(() => { contexts.value = TEAM as never; });
  expect(section()).toBeNull();
});

it("another team layout is news and opens the layouts; the person's own is not", () => {
  team.value = layoutOf("r1");
  show(); leave();
  team.value = layoutOf("r2"); ownLayoutRev.value = "r2";
  show();
  expect(section()).toBeNull();
  act(() => { team.value = layoutOf("r3"); });
  expect(said()).toEqual([["Review bench", "The team layout changed"]]);
  press(must(rows()[0]));
  expect(document.getElementById("layouts")).not.toBeNull();
  expect(section()).toBeNull();
});

it("someone who may only look is not sent to a discussion they cannot read", async () => {
  contexts.value = { ...TEAM, accounts: [{ ...TEAM.accounts[0], orgs: [{ ...TEAM.accounts[0]?.orgs[0], role: "guest", workspaces: [{ id: "acc/ws", name: "Design", role: "viewer", projects: [] }] }] }] } as never;
  await index(talk("plan", "Launch plan"));
  show();
  expect(section()).toBeNull();
});

const change = (key: string, title: string, who: string, name: string) => { room.changed.push({ id: activityId(NOTES, key, who), seq: room.changed.length + 1, by: who, at: NOW - 60 * MIN, value: { v: 1, app: NOTES, view: "main", key, title, by: who, byName: name } }); };
/** What changed after the person last looked at the list. */
const changedSince = async (...c: Parameters<typeof change>[]) => {
  const scope = must(activeTeamScope.peek());
  await act(async () => { await loadActivity(scope); lookedAt(scope, 0, true); });
  for (const x of c) change(...x);
  await act(async () => { resetActivityForTests(); await loadActivity(scope); });
};

it("one quiet line says what else changed, last, and opens the list", async () => {
  await changedSince(["plan", "Launch plan", "priya", "Priya"], ["spec", "Spec", "leo", "Leo"], ["budget", "Budget", "sam", "Sam"], ["own", "Mine", "me", "Ana"]);
  await index(talk("plan", "Launch plan"));
  show();
  // Launch plan has a row of its own, so the line leaves it out.
  expect(said()).toEqual([["Launch plan", "2 new comments, the last from Priya · 5 min ago"], [undefined, "Sam and Leo changed 2 other things since you were here"]]);
  press(must(rows()[1]));
  expect(activitySheet.value?.key).toBe(activeTeamScope.value?.key);
  act(() => lookedAt(must(activeTeamScope.peek()), 4, true));
  expect(said()).toHaveLength(1);
});

it("the line stands alone when there is nothing else, and goes while titles are held back", async () => {
  await changedSince(["plan", "Launch plan", "priya", "Priya"]);
  show();
  expect(section()?.querySelector("h3")?.textContent).toBe("With your team");
  expect(said()).toEqual([[undefined, "Priya changed Launch plan since you were here"]]);
  act(() => { presenting.value = true; });
  expect(root.textContent).not.toContain("Launch plan");
});
