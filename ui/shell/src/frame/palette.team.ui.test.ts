// @vitest-environment happy-dom
// A team's shared items in Mini's search, through the launcher as a person uses it, against a small stand-in for the Portal's
// rooms: found by name and by decision, opened, discussed, linked, listed once, below what is called exactly that, and asked for
// once when the launcher opens and not for a key pressed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { SHARED_PARAM } from "@mini/types/sharedItem";
import { FOUND_WORDS_KEY, foundWords } from "../state/foundWords";
import { closeDiscussions, discussionSheet, resetDiscussionsForTests } from "../state/itemDiscussions";
import { labBar } from "../state/labSignals";
import { __resetPeopleHereForTests, wirePeopleHere } from "../state/peopleHere";
import { sharedForgot, sharedSaid, sharedViews } from "../state/sharedItems";
import { apps, contexts, eventTaps, layout, paletteOpen, toasts } from "../state/store";
import { activityId } from "../state/teamActivityLogic";
import { resetActivityForTests } from "../state/teamActivity";
import { resetShelfForTests } from "../state/teamShelf";
import { must } from "../testSupport";
import { outcomeId } from "../../../../apps/schedule/src/cameOfIt";
import { resetDecidedForTests } from "../state/decidedStore";
import { handlePaletteDispatch } from "./commands";
import { Palette } from "./Palette";

const CANVAS = "dev.mini.canvas", BOARD = "dev.mini.teamboard", GONE = "dev.mini.gone", BOOKS = "dev.t.books";
const team = { account: "acc", org: "org", workspace: "acc/ws" }, mine = { workspace: "personal" };
const HOUR = 3_600_000;

type Entry = { value: Record<string, unknown>; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ rooms: {} as Record<string, Record<string, unknown>>, asked: [] as string[], invoked: [] as { action: string; input?: unknown }[], down: false }));
const ACTIONS = [{ id: "platform.team.screen.v1", appId: "dev.mini.platform", appName: "Platform", title: "Find", sideEffect: "none", input: { type: "object", properties: {} } }, { id: "teamboard.tasks.list.v1", appId: "dev.mini.teamboard", appName: "Board", title: "List tasks", sideEffect: "none", input: { type: "object", properties: {} } }, { id: "teamboard.task.update.v1", appId: "dev.mini.teamboard", appName: "Board", title: "Update a task", sideEffect: "external", input: { type: "object", properties: {} } }, { id: "books.find.v1", appId: "dev.t.books", appName: "Books", title: "Find books", sideEffect: "none", input: { type: "object", properties: {} } }];
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string) => {
    const room = /\/(shelf|items|activity|people|schedule-talk|schedule|asked)(\/\w+)?\?/.exec(path);
    if (!room || room[1] === "people") return {};
    if (!["schedule-talk", "schedule", "asked"].includes(room[1] ?? "")) portal.asked.push(`${method} ${room[1]}`);
    if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "Could not reach the portal" } as never);
    return JSON.parse(JSON.stringify({ head: 9, entries: portal.rooms[room[1] ?? ""] ?? {} }));
  };
  return { ...m, req, api: { ...m.api, portal: async () => ({}), actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({ recorded: true }), iconUrl: () => "",
    invoke: async (r: { action: string; input?: unknown }) => (portal.invoked.push(r), r.action === "books.find.v1" ? { status: "ok", invocation: "i", output: { screen: "list", search: "app", items: [
      { id: "a", title: "Launch reader" }, { id: "team:b", title: "Launch atlas" }, { id: "c", title: "Launch diary" }] } } : { status: "ok", invocation: "i", output: { board: { columns: [{ id: "doing", name: "Doing" }, { id: "done", name: "Done" }] }, tasks: ["checklist", "party"].map((t, i) => ({ id: String(42 + i), title: `Launch ${t}`, column: "Doing", columnId: "doing", due: null })) } }) } };
});

const put = (room: string, id: string, value: Record<string, unknown>, at = Date.now()) => { portal.rooms[room] = { ...portal.rooms[room], [id]: { value: { v: 1, ...value }, seq: 1, by: String(value.by ?? "u_priya"), at } satisfies Entry }; };
const onShelf = (key: string, title: string, app = CANVAS) => put("shelf", discussionEntryId(app, key), { app, view: "main", key, title, by: "u_priya", byName: "Priya", at: 5, pos: 0 });
const talk = (key: string, title: string, decided: string[] = []) => put("items", discussionEntryId(CANVAS, key), {
  app: CANVAS, view: "main", key, title, conversation: `c_${key}`, count: 2, lastSeq: 2, lastAt: Date.now() - 2 * HOUR, lastBy: "u_priya", lastByName: "Priya",
  ...(decided.length ? { decided: decided.map((text, i) => ({ id: `m${i}`, seq: i + 1, text, by: "u_priya", byName: "Priya", at: 1 })) } : {}),
});
const changed = (key: string, title: string, at = Date.now() - HOUR) => put("activity", activityId(CANVAS, key, "u_priya"), { app: CANVAS, view: "main", key, title, by: "u_priya", byName: "Priya", did: ["added a card"] }, at);
const has = (key: string, title: string) => act(() => {
  const ev = { type: "portal.collab.presence", account: "acc", orgId: "org", mine: false, scope: { kind: "workspace", workspaceId: "acc/ws", projectId: null }, target: { kind: "collab", id: "core/people" }, data: { session: "s1", peer: { id: "u_priya", name: "Priya", live: { v: 1, app: CANVAS, view: "main", key, title, since: Date.now() } } } };
  for (const t of [...eventTaps]) t(ev as never);
});

const tree = (role: string, active: object) => ({ active, local: [{ id: "personal", name: "Mine" }], accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Sara" }, orgs: [{ id: "org", name: "Org", role, workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }] }) as never;
const app = (id: string, name: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { id, name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } });
let root: HTMLElement;
let copied: string[];
const sent: Record<string, unknown>[] = [];
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Search, open or ask"]'), "the search field");
const type = async (text: string, el: HTMLInputElement = field()) => { el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); };
const show = async (o: { role?: string; active?: object; standalone?: boolean } = {}) => {
  contexts.value = tree(o.role ?? "member", o.active ?? team);
  if (o.standalone) vi.stubGlobal("__MINI__", { desktop: true });
  act(() => render(h(Palette, { standalone: !!o.standalone }), root)); await flush(20);
};
const search = async (text: string) => { await type(text); await flush(260); };
const options = () => [...root.querySelectorAll<HTMLElement>('#pal-list [role="option"]')];
const words = (o: HTMLElement) => ({ title: o.querySelector(".a")?.textContent ?? "", all: o.textContent ?? "" });
const called = (title: string) => options().filter((o) => words(o).title === title);
const only = (title: string) => { const rows = called(title); expect(rows.map((r) => r.textContent), title).toHaveLength(1); return must(rows[0]); };
const pick = async (title: string) => { const o = only(title); act(() => { o.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); field().focus(); };
const menu = () => [...root.querySelectorAll<HTMLElement>('.lp-actions [role="option"]')].map((o) => (o.textContent ?? "").replace(/Enter$/, ""));
const choose = async (what: string) => { await key("k", { ctrlKey: true }); await type(what, document.activeElement as HTMLInputElement); await key("Enter"); await flush(20); };
const opened = () => layout.value.items.map((i) => [i.appId, (i.params as Record<string, unknown> | undefined)?.[SHARED_PARAM]]);

beforeEach(() => {
  // The middle of the day: "an hour ago" is still today when the tests run just after midnight.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date().setHours(12, 0, 0, 0) });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { headers: { "content-type": "application/json" } })));
  Object.assign(portal, { rooms: {}, asked: [], down: false });
  localStorage.clear(); foundWords.value = []; copied = []; sent.length = 0; toasts.value = []; labBar.value = false;
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
  (window as unknown as { ipc?: unknown }).ipc = { postMessage: (m: string) => { sent.push(JSON.parse(m)); } };
  apps.value = [app(CANVAS, "Canvas"), app(BOARD, "Board")] as never;
  layout.value = { mode: 1, items: [] };
  root = document.createElement("div"); document.body.appendChild(root); paletteOpen.value = true;
});
afterEach(async () => {
  vi.useRealTimers();
  act(() => render(null, root)); root.remove(); paletteOpen.value = false;
  __resetPeopleHereForTests();
  for (const id of [...sharedViews.value.keys()]) sharedForgot(id);
  await act(async () => { closeDiscussions(); resetShelfForTests(); resetDiscussionsForTests(); resetActivityForTests(); resetDecidedForTests(); contexts.value = null; });
  apps.value = []; layout.value = { mode: 1, items: [] };
  (window as unknown as { ipc?: unknown }).ipc = undefined; vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe("a team's item in the launcher", () => {
  it("is found by a few letters, says one reason under With your team, and Return opens it", async () => {
    onShelf("a", "Launch plan"); talk("a", "Launch plan"); changed("a", "Launch plan");
    await show(); await search("laun");
    expect(words(only("Launch plan")).all).toContain("Canvas · on the team shelf");
    expect(root.querySelector("#pal-list")?.textContent).toContain("With your team");
    await pick("Launch plan"); await key("Enter");
    expect(opened()).toEqual([[CANVAS, "a"]]);
    expect(paletteOpen.value).toBe(false);
  });

  it("is found when it was only discussed, or only changed by a teammate", async () => {
    talk("a", "Spring budget"); changed("b", "Spring colours");
    await show(); await search("spring");
    expect(words(only("Spring budget")).all).toContain("Canvas · discussed 2 h ago");
    expect(words(only("Spring colours")).all).toContain("Canvas · Priya changed it 1 h ago");
  });

  it("says who has it open right now, and their name finds them as before, once", async () => {
    contexts.value = tree("member", team); wirePeopleHere(); has("a", "Launch plan");
    await show(); await search("launch");
    expect(words(only("Launch plan")).all).toContain("Canvas · Priya has it open");
    await search("priya");
    expect(called("Launch plan")).toEqual([]);
    expect(called("Go to Priya")).toEqual([]);
    expect(words(only("Priya")).all).toContain("Launch plan in Canvas");
    await pick("Priya"); await key("k", { ctrlKey: true });
    expect(menu().filter((m) => m.includes("Launch plan"))).toHaveLength(1);
  });

  it("has Discuss and Copy link in its Actions menu", async () => {
    onShelf("a", "Launch plan");
    await show(); await search("launch"); await pick("Launch plan"); await key("k", { ctrlKey: true });
    expect(menu().slice(0, 3)).toEqual(["Open", "Discuss", "Copy link"]);
    await key("Escape"); await choose("discuss");
    expect(discussionSheet.value).toMatchObject({ mode: "item", item: { appId: CANVAS, key: "a", title: "Launch plan" } });
    expect(opened()).toEqual([[CANVAS, "a"]]);
  });

  it("copies the link everyone here can open", async () => {
    onShelf("a", "Launch plan");
    await show(); await search("launch"); await pick("Launch plan"); await choose("copy link");
    expect(copied).toEqual([`mini://open?app=${CANVAS}&item=a&ws=ws`]);
    expect(toasts.value.at(-1)?.text).toBe("Link to Launch plan copied. It opens for people in Design.");
  });

  it("someone who may only look has Discuss where there is something to read", async () => {
    onShelf("a", "Launch plan"); talk("b", "Launch notes");
    await show({ role: "viewer" }); await search("launch");
    await pick("Launch plan"); await key("k", { ctrlKey: true });
    expect(menu()).not.toContain("Discuss"); expect(menu()).toContain("Copy link");
    await key("Escape"); await pick("Launch notes"); await key("k", { ctrlKey: true });
    expect(menu()).toContain("Discuss");
  });

  it("says that its app is not here, and says so again instead of failing when it is pressed", async () => {
    onShelf("a", "Launch plan", GONE);
    await show(); await search("launch");
    expect(words(only("Launch plan")).all).toContain("Its app is not installed here");
    await pick("Launch plan"); await key("Enter");
    expect(opened()).toEqual([]);
    expect(toasts.value.at(-1)?.text).toBe("Launch plan cannot be opened. Its app is not installed here.");
  });
});

describe("a decision", () => {
  it("is found by its words and opens the item with its discussion", async () => {
    talk("a", "Launch plan", ["Ship on Friday"]);
    await show(); await search("ship on fri");
    expect(words(only("Ship on Friday")).all).toContain("Canvas · decided in Launch plan");
    await pick("Ship on Friday"); await key("Enter");
    expect(opened()).toEqual([[CANVAS, "a"]]);
    expect(discussionSheet.value).toMatchObject({ mode: "item", item: { key: "a", title: "Launch plan" } });
  });
});

describe("what a meeting or a poll decided", () => {
  const start = Date.now() - 26 * HOUR;
  const met = () => {
    put("schedule", "e1", { title: "Design review", kind: "meeting", start, end: start + HOUR, host: { id: "u_priya", name: "Priya" }, attendees: [], by: "u_priya" });
    put("schedule-talk", outcomeId("p~aaaaaaaa~u_priya", start), { event: "e1", start, of: start, text: "We open on a Tuesday", at: start + HOUR, name: "Priya", by: "u_priya" });
    apps.value = [...apps.value, app("dev.mini.schedule", "Schedule")] as never;
  };
  it("is found by its words and by a phrase, and Return opens the meeting on its day", async () => {
    met(); await show(); await search("we open on");
    expect(words(only("We open on a Tuesday")).all).toContain("Schedule · decided in Design review");
    await pick("We open on a Tuesday"); await key("k", { ctrlKey: true });
    expect(menu()).not.toContain("Discuss");
    await key("Escape"); await search("what did we decide about open");
    expect(words(only("We open on a Tuesday")).all).toContain("Decided in Design review, written down by Priya");
    await key("Enter"); await flush(20);
    expect(layout.value.items.map((i) => [i.appId, i.params])).toEqual([["dev.mini.schedule", expect.objectContaining({ eventId: "e1" })]]);
    expect(discussionSheet.value).toBeNull();
  });
});

describe("its place in the list", () => {
  it("is one row when its app found it too, with what the app can do with it", async () => {
    onShelf("task:42", "Launch checklist", BOARD);
    await show(); await search("launch");
    expect(words(only("Launch checklist")).all).toContain("Board · on the team shelf");
    await pick("Launch checklist"); await key("k", { ctrlKey: true });
    expect(menu().slice(0, 3)).toEqual(["Open", "Discuss", "Copy link"]);
    expect(menu().join()).toContain("Mark");
    // A task the team's lists do not have is the Board's own row, as before.
    await key("Escape"); expect(words(only("Launch party")).all).not.toContain("With your team");
  });

  it("is the row of the person's own word for it, when that was typed", async () => {
    foundWords.value = [{ ws: "acc/ws", id: "task:42", kind: "task", title: "Launch checklist", appId: BOARD, ref: "42", at: 1, n: 1, word: "launch" }];
    localStorage.setItem(FOUND_WORDS_KEY, JSON.stringify(foundWords.value));
    onShelf("task:42", "Launch checklist", BOARD);
    await show(); await search("launch");
    only("Launch checklist"); expect(words(must(options()[0])).title).toBe("Launch checklist");
    expect(root.querySelector("#pal-list")?.textContent).toContain("Your own word");
  });

  it("is one row when an app that lists its own things found it too", async () => {
    const actions = [{ id: "books.find.v1", title: "Find books", sideEffect: "none", handler: "worker" }];
    apps.value = [...apps.value, { ...app(BOOKS, "Books"), firstParty: true, manifest: { id: BOOKS, name: "Books", version: "1.0.0", capabilities: [], actions, views: [{ id: "main", title: "Books", slots: ["pane"] }], launcher: { search: { action: "books.find.v1" } } } }] as never;
    onShelf("a", "Launch reader", BOOKS); onShelf("b", "Launch atlas", BOOKS);
    await show(); await search("launch");
    expect(words(only("Launch reader")).all).toContain("Books · on the team shelf");
    expect(words(only("Launch atlas")).all).toContain("Books · on the team shelf");
    expect(words(only("Launch diary")).all).toContain("Item");
  });

  it("is the open view when it is open here already, which keeps Discuss and Copy link", async () => {
    onShelf("a", "Launch plan");
    contexts.value = tree("member", team);
    layout.value = { mode: 1, items: [{ id: "p", appId: BOARD, viewId: "main", slot: "pane" }, { id: "c", appId: CANVAS, viewId: "main", slot: "dock" }] } as never;
    act(() => sharedSaid("c", { appId: CANVAS, viewId: "main", key: "a", title: "Launch plan", bound: team as never }));
    await act(async () => { const s = await import("../state/store"); s.titles.value = { c: { title: "Launch plan" } } as never; s.focusedId.value = "p"; });
    await show(); await search("launch");
    expect(options().filter((o) => o.textContent?.includes("Launch plan")).map((o) => words(o).title)).toEqual(["Go to Launch plan · Canvas"]);
    await pick("Go to Launch plan · Canvas"); await key("k", { ctrlKey: true });
    expect(menu()).toEqual(expect.arrayContaining(["Go to it", "Discuss", "Copy link"]));
  });

  it("stands under an app of that very name", async () => {
    onShelf("a", "Canvas"); onShelf("b", "Canvas ideas");
    await show(); await search("canvas");
    expect(words(must(options()[0])).title).toBe("Canvas");
    expect(must(options()[0]).textContent).not.toContain("team shelf");
    expect(called("Canvas ideas")).toHaveLength(1);
  });

  it("takes a handful of rows at most", async () => {
    for (let i = 0; i < 20; i++) onShelf(`k${i}`, `Launch ${i}`);
    await show(); await search("launch");
    expect(options().filter((o) => o.textContent?.includes("Shared item"))).toHaveLength(4);
  });

  it("nothing typed shows nothing new", async () => {
    onShelf("a", "Launch plan"); talk("b", "Launch notes", ["Ship on Friday"]); changed("c", "Launch map");
    await show(); await flush(260);
    const all = root.querySelector("#pal-list")?.textContent ?? "";
    for (const t of ["With your team", "Launch notes", "Ship on Friday", "Launch map"]) expect(all).not.toContain(t);
  });

  it("a personal workspace has none and asks for nothing", async () => {
    onShelf("a", "Launch plan");
    await show({ active: mine }); await search("launch");
    expect(called("Launch plan")).toEqual([]);
    expect(portal.asked).toEqual([]);
  });
});

describe("what is asked for", () => {
  it("is each source once as the launcher opens, and nothing for a key pressed", async () => {
    onShelf("a", "Launch plan");
    await show();
    expect([...portal.asked].sort()).toEqual(["GET activity", "GET items", "GET shelf"]);
    for (const q of ["l", "la", "lau", "laun", "launch plan", "nothing like it"]) await search(q);
    expect(portal.asked).toHaveLength(3);
    act(() => render(null, root)); await show();
    expect(portal.asked).toHaveLength(3);
  });

  it("is tried again at the next opening when the Portal did not answer, and nobody is told", async () => {
    portal.down = true; onShelf("a", "Launch plan");
    await show(); await search("launch");
    expect(called("Launch plan")).toEqual([]); expect(toasts.value).toEqual([]);
    act(() => render(null, root)); portal.down = false; await show(); await search("launch");
    only("Launch plan");
  });
});

describe("the floating launcher", () => {
  it("finds the item, and has the main window open it", async () => {
    onShelf("a", "Launch plan");
    await show({ standalone: true }); await search("launch"); await pick("Launch plan"); await key("Enter");
    const msg = must(sent.find((m) => JSON.stringify(m).includes("team.open:")), "what it sent the main window");
    expect(opened()).toEqual([]);
    const payload = (msg.payload ?? msg) as { command?: string };
    expect(payload.command).toBe(`team.open:${discussionEntryId(CANVAS, "a")}`);
    act(() => handlePaletteDispatch(payload)); await flush(20);
    expect(opened()).toEqual([[CANVAS, "a"]]);
  });
});

describe("what the team did, asked for in words", () => {
  const { invoked } = portal;
  const list = () => root.querySelector("#pal-list")?.textContent ?? "";
  const titles = () => options().map((o) => words(o).title);
  const week = () => { onShelf("a", "Launch plan"); put("shelf", discussionEntryId(CANVAS, "a"), { app: CANVAS, view: "main", key: "a", title: "Launch plan", by: "u_priya", byName: "Priya", at: Date.now() - 2 * HOUR, pos: 0 }); changed("b", "Budget"); };

  it("is a group that says what was understood, newest first, who did what, and Return opens it", async () => {
    week(); await show(); await search("from priya");
    expect(list()).toContain("From Priya");
    expect(titles().slice(0, 2)).toEqual(["Budget", "Launch plan"]);
    expect(words(only("Budget")).all).toContain("Priya added a card 1 h ago · Canvas");
    expect(words(only("Launch plan")).all).toContain("Priya put it on the team shelf 2 h ago · Canvas");
    await key("Enter");
    expect(opened()).toEqual([[CANVAS, "b"]]);
  });

  it("asks nobody anything for it, and has the same second actions as any team row", async () => {
    week(); await show(); const before = portal.asked.length;
    await search("what priya shared in canvas");
    expect(list()).toContain("What Priya shared in Canvas");
    expect(called("Budget")).toEqual([]);
    expect(portal.asked).toHaveLength(before);
    await pick("Launch plan"); await key("k", { ctrlKey: true });
    expect(menu().slice(0, 3)).toEqual(["Open", "Discuss", "Copy link"]);
  });

  it("lists decisions by their words, and Return opens where one was made", async () => {
    talk("a", "Launch plan", ["Launch on Monday", "Pricing stays"]);
    await show(); await search("what did we decide about pricing");
    expect(list()).toContain("Decided about “pricing”");
    expect(titles()[0]).toBe("Pricing stays");
    expect(words(only("Pricing stays")).all).toContain("Decided in Launch plan, marked by Priya");
    await key("Enter");
    expect(discussionSheet.value).toMatchObject({ mode: "item", item: { key: "a" } });
  });

  it("says so when there is nothing, and Return looks wider", async () => {
    week(); await show(); await search("what priya shared last month");
    expect(titles()[0]).toBe("Nothing shared by Priya last month");
    expect(list()).toContain("Show everything from Priya");
    await key("Enter"); await flush(260);
    expect(field().value).toBe("from Priya");
    expect(titles().slice(0, 2)).toEqual(["Budget", "Launch plan"]);
  });

  it("is offered on a teammate's own row, and among what one can type", async () => {
    contexts.value = tree("member", team); wirePeopleHere(); has("a", "Launch plan"); changed("b", "Budget");
    await show(); await search("priya"); await pick("Priya"); await choose("see what they shared");
    await flush(260);
    expect(field().value).toBe("from Priya");
    expect(titles()[0]).toBe("Budget");
    await search("?");
    expect(called("what the team shared this week")).toHaveLength(1);
  });

  it("shows the first ones, and the rest when asked", async () => {
    for (let i = 0; i < 12; i++) changed(`k${i}`, `Item ${i}`, Date.now()); // an hour ago is yesterday just after midnight
    await show(); await search("what did the team change today");
    expect(titles().filter((t) => t.startsWith("Item "))).toHaveLength(8);
    await pick("Show 4 more"); await key("Enter");
    expect(titles().filter((t) => t.startsWith("Item "))).toHaveLength(12);
  });

  const finder = { ...app("dev.mini.platform", "Platform"), manifest: { ...app("dev.mini.platform", "Platform").manifest, actions: [{ id: "platform.team.screen.v1", title: "Find", sideEffect: "none" }], launcher: { commands: [{ id: "team", title: "Find what the team said", mode: "screen", action: "platform.team.screen.v1" }] } } };

  it("carries the words to the team's own search, and sends them only when that row is pressed", async () => {
    apps.value = [...apps.value, finder] as never; talk("a", "Pricing page"); invoked.length = 0;
    await show(); await search("what did priya say about pricing");
    expect(list()).toContain("What Priya said about “pricing”");
    expect(titles().slice(0, 2)).toEqual(["Pricing page", "Look for “pricing” in all the team said"]);
    expect(invoked.filter((i) => i.action === "platform.team.screen.v1")).toEqual([]);
    await pick("Look for “pricing” in all the team said"); await key("Enter"); await flush(30);
    expect(invoked.filter((i) => i.action === "platform.team.screen.v1").at(-1)?.input, "opens on the person asked about").toEqual({ filter: "by:u_priya", query: "pricing" });
    expect([...root.querySelectorAll<HTMLInputElement>("input")].map((i) => i.value)).toContain("pricing");
  });

  it("is that row alone when no discussion here fits, and says so where there is no such search", async () => {
    await show(); await search("who said ship it");
    expect(titles()[0]).toBe("No discussion about “ship it”");
    await act(async () => { apps.value = [...apps.value, finder] as never; }); await flush();
    expect(titles()[0]).toBe("Look for “ship it” in all the team said");
  });

  it("says who did it, each person once, and Return opens the item", async () => {
    changed("a", "Launch plan");
    put("activity", activityId(CANVAS, "a", "u_sam"), { app: CANVAS, view: "main", key: "a", title: "Launch plan", by: "u_sam", byName: "Sam", did: ["moved a shape"] }, Date.now() - 3 * HOUR);
    await show(); await search("who changed the launch plan");
    expect(list()).toContain("Who changed “launch plan”");
    expect(titles().slice(0, 2)).toEqual(["Priya added a card", "Sam moved a shape"]);
    expect(words(only("Sam moved a shape")).all).toContain("Launch plan · 3 h ago · Canvas");
    await pick("Sam moved a shape"); await key("Enter");
    expect(opened()).toEqual([[CANVAS, "a"]]);
    await show(); await search("who do I ask about the launch plan");
    expect(list()).toContain("Who worked on “launch plan”");
    expect(titles().slice(0, 2)).toEqual(["Priya added a card", "Sam moved a shape"]);
  });

  it("catches up on one item, and leaves Mini's own news alone", async () => {
    changed("a", "Launch plan"); await show(); await search("what happened to the launch plan");
    expect(list()).toContain("From the team about “launch plan”");
    expect(titles()[0]).toBe("Launch plan");
    await search("what did I miss"); expect(list()).toContain("From the team"); expect(titles()).toContain("Launch plan");
    await search("what's new"); expect(list()).not.toContain("From the team");
    await search("what happened to the budget"); expect(list()).toContain("Nothing from the team about “budget”");
  });

  it("says when nobody did", async () => {
    changed("a", "Launch plan"); await show(); await search("who shared launch plan");
    expect(titles()[0]).toBe("Nobody here shared “launch plan”");
  });

  it("is no search in a personal workspace, and says when the team cannot be reached", async () => {
    week(); await show({ active: mine }); await search("from priya");
    expect(list()).not.toContain("From Priya");
    await search("?");
    expect(list()).not.toContain("what the team shared");
    act(() => render(null, root)); portal.down = true;
    await show(); await search("shared with me");
    expect(list()).toContain("Mini cannot reach your team right now");
  });
});
