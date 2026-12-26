// Close unpinned tabs: one row under More (the shell's menu and the Browser's own popup) closes the unpinned ordinary tabs as one
// batch through the recently closed ring, with ONE quiet toast and ONE Undo that brings all of them back. The ring holds
// CLOSED_CAP records, so one press closes at most that many. A private tab in front offers nothing.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { menuGroupNames, openMenuGroup } from "./test-support/moreMenu";

const posted: Record<string, unknown>[] = [];
vi.mock("./shell", async (orig) => ({ ...(await orig<typeof import("./shell")>()), postShell: (m: Record<string, unknown>) => { posted.push(m); } }));

vi.mock("./mini", async (orig) => ({ ...(await orig<typeof import("./mini")>()), standalone: false }));

import { Main } from "./ui/Main";
import { ready as init, mini } from "./mini";
import { boot, dispatch, tabs } from "./state";
import { toasts } from "./live";
import { canCloseUnpinned, closeUnpinnedWithUndo } from "./closeUndo";
import { closeTab, closedList, loadClosed, reopenClosed, unpinnedToClose } from "./tabActions";
import { owners } from "./pages";
import { CLOSED_CAP, closedEntry, closedIds } from "./core/closed";
import { toolbarMenu, type ToolbarInput } from "./core/toolbar";
import { KV } from "./core/types";

const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));
type Handler = Parameters<typeof mini.handle>[1];
const handlers = new Map<string, Handler>();
/** A value a test needs, or a plain failure that says so (instead of a `!` that fails later and further away). */
const need = <T>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`Expected ${what} to exist.`); return v; };
let root: HTMLElement;
let spy: { mockRestore(): void };
let clock = 0;

const open = (id: string, extra: Record<string, unknown> = {}) =>
  dispatch({ type: "open", id, url: `https://${id}.example/`, now: Date.now() + ++clock, ...extra } as Parameters<typeof dispatch>[0]);
/** Open ordinary tabs `${prefix}0`…, oldest first, so the last one is in front. */
const openMany = async (prefix: string, n: number) => { for (let i = 0; i < n; i++) await open(`${prefix}${String(i).padStart(2, "0")}`); };
/** The tabs these tests opened (the start page Main opens by itself has an id of its own making). */
const ids = () => tabs.peek().tabs.map((t) => t.id).filter((id) => !id.startsWith("t_"));
const quiet = () => [...root.querySelectorAll<HTMLElement>(".quiet-toast")];
const undoButton = () => [...root.querySelectorAll<HTMLButtonElement>(".quiet-toast button")].find((b) => b.textContent === "Undo");
const shellMenu = () => {
  const m = [...posted].reverse().find((x) => x.type === "toolbar.state" && x.state);
  return ((m?.state as { menu: { id: string; label?: string; danger?: boolean }[] } | undefined)?.menu ?? []);
};
const call = async (name: string, args: unknown) => { await act(async () => { await need(handlers.get(name), `handler ${name}`)(args as never, {} as never); await wait(30); }); };
const settle = () => act(async () => { await wait(120); });
const moreMenuRow = () => {
  const more = root.querySelector<HTMLButtonElement>('button[aria-label="More"]');
  return { more, row: () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === "Close unpinned tabs") };
};
/** More, its "More…", and the group about all the tabs, which is there once it holds more than one row. */
const openTabRows = async (more: HTMLElement | null) => {
  await act(async () => { need(more, "the More button").click(); await wait(); });
  await act(async () => { need([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent === "More…"), "More…").click(); await wait(); });
  if (menuGroupNames().includes("All your tabs")) await openMenuGroup("All your tabs");
};
const hooks = () => ({ toast: vi.fn(), toastError: vi.fn() });
/** The arguments of the n-th toast a run raised. */
const firstToast = (say: ReturnType<typeof hooks>, n = 0) => need(say.toast.mock.calls[n], `toast ${n}`);

beforeEach(async () => {
  posted.length = 0; handlers.clear(); toasts.value = [];
  await init(); await boot({ wipePrivate: false });
  await dispatch(...tabs.peek().tabs.map((t) => ({ type: "close", id: t.id }) as const));
  await mini.kv.set(KV.closed, []); await loadClosed();
  owners.value = {};
  const handle = mini.handle.bind(mini);
  spy = vi.spyOn(mini, "handle").mockImplementation((name: string, fn: Handler) => { handlers.set(name, fn); return handle(name, fn); });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await wait(60); });
});
afterEach(() => { render(null, root); root.remove(); spy.mockRestore(); vi.restoreAllMocks(); document.body.innerHTML = ""; toasts.value = []; owners.value = {}; });

it("picks only unpinned ordinary tabs, oldest use first", async () => {
  await open("ag", { agent: true }); await open("pk", { peek: true });
  await open("sn"); await dispatch({ type: "snooze", id: "sn", until: Date.now() + 3_600_000, now: Date.now() });
  await open("pn", { pinned: true }); await open("pv", { private: true });
  await open("bl", { url: "mini://newtab" }); await open("op");
  owners.value = { op: { instance: "another-view", at: Date.now() } };
  await open("a1"); await open("a2"); await open("a3");
  expect(unpinnedToClose()).toEqual({ ids: ["a1", "a2", "a3"], left: 0 });
});

it("caps one press at what the ring can hold and says how many are left", async () => {
  await openMany("u", 25);
  const { ids: picked, left } = unpinnedToClose();
  expect(picked).toHaveLength(CLOSED_CAP);
  expect(picked).toEqual(Array.from({ length: CLOSED_CAP }, (_, i) => `u${String(i).padStart(2, "0")}`));
  expect(left).toBe(25 - CLOSED_CAP);
});

it("a private tab in front offers nothing: no row in either menu, and a press closes nothing", async () => {
  await open("a1"); await open("a2"); await open("a3"); await open("pv", { private: true });
  await settle();
  expect(canCloseUnpinned()).toBe(false);
  expect(unpinnedToClose()).toEqual({ ids: [], left: 0 });
  expect(shellMenu().some((e) => e.id === "menu:closeUnpinned")).toBe(false);
  const { more, row } = moreMenuRow();
  await openTabRows(more);
  expect(row()).toBeUndefined();
  const before = ids();
  await call("toolbar.item", { id: "menu:closeUnpinned" });
  expect(ids()).toEqual(before);
  expect(quiet().map((t) => t.textContent).join(" ")).toContain("Nothing to close.");
});

it.each([
  { name: "nothing open", kinds: [], want: false },
  { name: "one ordinary tab", kinds: ["ordinary"], want: false },
  { name: "two ordinary tabs", kinds: ["ordinary", "ordinary"], want: true },
  { name: "a pinned tab and one ordinary", kinds: ["pinned", "ordinary"], want: false },
  { name: "a pinned tab and two ordinary", kinds: ["pinned", "ordinary", "ordinary"], want: true },
  { name: "a pinned tab in front of two ordinary", kinds: ["ordinary", "ordinary", "pinned"], want: true },
  { name: "a private tab behind two ordinary", kinds: ["private", "ordinary", "ordinary"], want: true },
  { name: "a private tab in front", kinds: ["ordinary", "ordinary", "private"], want: false },
  { name: "agent and one ordinary", kinds: ["agent", "ordinary"], want: false },
  { name: "peek and one ordinary", kinds: ["peek", "ordinary"], want: false },
  { name: "snoozed and one ordinary", kinds: ["snoozed", "ordinary"], want: false },
  { name: "a start page and one ordinary", kinds: ["start", "ordinary"], want: false },
  { name: "a blank tab and one ordinary", kinds: ["blank", "ordinary"], want: false },
  { name: "another pane's tab and one ordinary", kinds: ["other", "ordinary"], want: false },
])("canCloseUnpinned matches unpinnedToClose: $name", async ({ kinds, want }) => {
  for (const [i, kind] of kinds.entries()) {
    const id = `k${i}`;
    if (kind === "pinned") await open(id, { pinned: true });
    else if (kind === "private") await open(id, { private: true });
    else if (kind === "agent") await open(id, { agent: true });
    else if (kind === "peek") await open(id, { peek: true });
    else if (kind === "start") await open(id, { url: "mini://newtab" });
    else if (kind === "blank") await open(id, { url: "about:blank" });
    else if (kind === "snoozed") { await open(id); await dispatch({ type: "snooze", id, until: Date.now() + 3_600_000, now: Date.now() }); }
    else if (kind === "other") { await open(id); owners.value = { [id]: { instance: "another-view", at: Date.now() } }; }
    else await open(id);
  }
  expect(canCloseUnpinned()).toBe(want);
  expect(canCloseUnpinned()).toBe(unpinnedToClose().ids.length >= 2);
});

it("canCloseUnpinned leaves out a tab that is already closing", async () => {
  await openMany("c", 3);
  expect(canCloseUnpinned()).toBe(true);
  const closing = closeTab("c00");
  expect(canCloseUnpinned()).toBe(true); // c01 and c02 are left
  expect(unpinnedToClose().ids).toEqual(["c01", "c02"]);
  const second = closeTab("c01");
  expect(canCloseUnpinned()).toBe(false);
  expect(canCloseUnpinned()).toBe(unpinnedToClose().ids.length >= 2);
  await Promise.all([closing, second]);
});

it("closes the tab in front too, and lands on the most recently used tab that stays", async () => {
  await open("keep", { pinned: true }); await open("a1"); await open("a2");
  expect(tabs.peek().activeId).toBe("a2");
  expect(await closeUnpinnedWithUndo(hooks())).toBe(true);
  expect(ids()).toEqual(["keep"]);
  expect(tabs.peek().activeId).toBe("keep");
});

it("with nothing left to land on, a start page opens", async () => {
  await openMany("g", 3);
  await closeUnpinnedWithUndo(hooks());
  await settle();
  expect(ids().some((id) => id.startsWith("g"))).toBe(false);
  expect(tabs.peek().tabs.length).toBeGreaterThan(0);
  expect(tabs.peek().tabs.every((t) => t.url === "mini://newtab")).toBe(true);
});

it("closing the tab in front never lands on a private or agent tab: a start page opens instead", async () => {
  await open("pv", { private: true }); await open("ag", { agent: true });
  await openMany("a", 3);
  expect(tabs.peek().activeId).toBe("a02");
  await closeUnpinnedWithUndo(hooks());
  await settle();
  const front = tabs.peek().tabs.find((t) => t.id === tabs.peek().activeId);
  expect(ids().filter((id) => /^a\d/.test(id))).toEqual([]);
  expect(front).toBeDefined();
  expect(front?.private).toBeFalsy();
  expect(front?.agent).toBeFalsy();
  expect(front?.url).toBe("mini://newtab");
  expect(ids()).toEqual(expect.arrayContaining(["pv", "ag"]));
});

it("with only a private tab left, the tab in front closes onto an ordinary start page", async () => {
  await open("pv", { private: true });
  await openMany("a", 2);
  await closeUnpinnedWithUndo(hooks());
  await settle();
  const front = tabs.peek().tabs.find((t) => t.id === tabs.peek().activeId);
  expect(front?.private).toBeFalsy();
  expect(front?.url).toBe("mini://newtab");
});

it("with another pane's tab as the only survivor, a start page opens instead of that pane's page", async () => {
  await open("ot"); owners.value = { ot: { instance: "another-view", at: Date.now() } };
  await openMany("a", 2);
  await closeUnpinnedWithUndo(hooks());
  await settle();
  const front = tabs.peek().tabs.find((t) => t.id === tabs.peek().activeId);
  expect(front?.id).not.toBe("ot");
  expect(front?.url).toBe("mini://newtab");
});

it("leaves pinned, private, agent and start-page tabs open", async () => {
  await open("pn", { pinned: true }); await open("pv", { private: true }); await open("ag", { agent: true }); await open("st", { url: "mini://newtab" });
  await openMany("a", 3);
  await closeUnpinnedWithUndo(hooks());
  expect(ids().sort()).toEqual(["ag", "pn", "pv", "st"]);
});

it("the shell's menu offers the row only when two or more tabs qualify, above Close all private tabs", async () => {
  await open("pv", { private: true });
  await open("a1");
  await settle();
  expect(shellMenu().some((e) => e.id === "menu:closeUnpinned")).toBe(false);
  await open("a2");
  await settle();
  const menu = shellMenu();
  expect(menu.find((e) => e.id === "menu:closeUnpinned")).toMatchObject({ label: "Close unpinned tabs", danger: true });
  const at = menu.findIndex((e) => e.id === "menu:closeUnpinned");
  expect(menu.slice(at - 2, at).map((e) => e.id)).toEqual(["g:tabs", "menu:findInTabs"]);
  expect(menu.at(-1)?.id).toBe("menu:closePrivate");
});

it("a press from the shell's menu closes the tabs, writes the ring once, and shows one toast with one Undo", async () => {
  await open("keep", { pinned: true }); await openMany("a", 3);
  const set = vi.spyOn(mini.kv, "set");
  await call("toolbar.item", { id: "menu:closeUnpinned" });
  await settle();
  expect(ids()).toEqual(["keep"]);
  expect(set.mock.calls.filter((c) => c[0] === KV.closed)).toHaveLength(1);
  expect(quiet()).toHaveLength(1);
  expect(quiet()[0]?.textContent).toContain("Closed 3 tabs.");
  expect(undoButton()).toBeTruthy();
  expect(closedList.peek()).toHaveLength(3);
});

it("the Browser's own More menu shows the row in the danger style, and the press does the same", async () => {
  await open("keep", { pinned: true }); await openMany("a", 2);
  await settle();
  const { more, row } = moreMenuRow();
  await openTabRows(more);
  expect(row()).toBeTruthy();
  expect(need(row()).classList.contains("danger")).toBe(true);
  await act(async () => { need(row()).click(); await wait(150); });
  expect(ids()).toEqual(["keep"]);
  expect(quiet()[0]?.textContent).toContain("Closed 2 tabs.");
});

it("one Undo brings every tab back with its own id and group, the most recently used one in front", async () => {
  await dispatch({ type: "createGroup", id: "gr1", name: "Reading" });
  await open("keep", { pinned: true }); await open("a1", { group: "gr1" }); await open("a2"); await open("a3");
  await call("toolbar.item", { id: "menu:closeUnpinned" });
  await settle();
  expect(ids()).toEqual(["keep"]);
  await act(async () => { need(undoButton()).click(); await wait(200); });
  expect(ids().sort()).toEqual(["a1", "a2", "a3", "keep"]);
  expect(tabs.peek().activeId).toBe("a3");
  expect(tabs.peek().tabs.find((t) => t.id === "a1")?.group).toBe("gr1");
  expect(tabs.peek().tabs.find((t) => t.id === "a2")?.url).toBe("https://a2.example/");
  expect(undoButton()).toBeUndefined();
  expect(closedList.peek()).toHaveLength(0);
});

it("a second Undo says there is nothing to bring back", async () => {
  await openMany("a", 3);
  const say = hooks();
  await closeUnpinnedWithUndo(say);
  const action = firstToast(say)[1] as { run(): void };
  action.run();
  await wait(200);
  expect(say.toastError).not.toHaveBeenCalled();
  action.run();
  await wait(200);
  expect(say.toastError).toHaveBeenCalledWith("Those tabs can’t be brought back now. They may be open again already.");
});

it("Undo after one tab was reopened elsewhere says how many came back", async () => {
  await openMany("a", 3);
  const say = hooks();
  await closeUnpinnedWithUndo(say);
  await reopenClosed([need(closedIds(closedList.peek()).at(-1))]);
  (firstToast(say)[1] as { run(): void }).run();
  await wait(200);
  expect(say.toast).toHaveBeenCalledTimes(2);
  expect(firstToast(say, 1)[0]).toBe("Brought back 2 of 3 tabs.");
});

it("a tab pinned while the scroll positions are read stays open and has no record in the ring", async () => {
  await openMany("a", 3);
  const say = hooks();
  const pressed = closeUnpinnedWithUndo(say);
  await dispatch({ type: "pin", id: "a01", pinned: true });
  await pressed;
  expect(tabs.peek().tabs.find((t) => t.id === "a01")?.pinned).toBe(true);
  expect(closedList.peek().some((e) => e.url === "https://a01.example/")).toBe(false);
  (firstToast(say)[1] as { run(): void }).run();
  await wait(200);
  expect(tabs.peek().tabs.filter((t) => t.id === "a01")).toHaveLength(1);
});

it("a ring that cannot be written closes nothing and says so", async () => {
  await openMany("a", 3);
  const real = mini.kv.set.bind(mini.kv);
  vi.spyOn(mini.kv, "set").mockImplementation(async (k: string, v: unknown) => { if (k === KV.closed) throw new Error("disk full"); return real(k, v); });
  const say = hooks();
  expect(await closeUnpinnedWithUndo(say)).toBe(false);
  expect(ids()).toHaveLength(3);
  expect(say.toastError).toHaveBeenCalledWith("Browser couldn’t close those tabs just now. Nothing was closed.");
  expect(say.toast).not.toHaveBeenCalled();
});

it("25 unpinned tabs: 20 close, the toast says 5 are still open, and one Undo brings the 20 back", async () => {
  await openMany("u", 25);
  const say = hooks();
  await closeUnpinnedWithUndo(say);
  expect(ids()).toHaveLength(5);
  expect(firstToast(say)[0]).toBe("Closed 20 tabs. 5 more are still open.");
  expect(closedList.peek().length).toBeLessThanOrEqual(CLOSED_CAP);
  expect(closedList.peek()).toHaveLength(20);
  (firstToast(say)[1] as { run(): void }).run();
  await wait(300);
  expect(ids()).toHaveLength(25);
});

it("says so when a big batch pushed older closed tabs out of the ring", async () => {
  const old = Array.from({ length: 10 }, (_, i) => need(closedEntry({ url: `https://old${i}.example/`, title: `Old ${i}`, private: false, agent: false, pinned: false, id: `old${i}` }, [], undefined, Date.now() - 5_000 - i)));
  await mini.kv.set(KV.closed, old); await loadClosed();
  await openMany("n", 15);
  const say = hooks();
  await closeUnpinnedWithUndo(say);
  expect(firstToast(say)[0]).toBe("Closed 15 tabs. 5 older closed tabs were forgotten to make room.");
  expect(closedList.peek()).toHaveLength(CLOSED_CAP);
});

it("a double press closes once", async () => {
  await openMany("a", 3);
  const say = hooks();
  const set = vi.spyOn(mini.kv, "set");
  const [first, second] = await Promise.all([closeUnpinnedWithUndo(say), closeUnpinnedWithUndo(say)]);
  expect([first, second]).toEqual([true, false]);
  expect(say.toast).toHaveBeenCalledTimes(1);
  expect(set.mock.calls.filter((c) => c[0] === KV.closed)).toHaveLength(1);
});

const base: ToolbarInput = {
  url: "https://github.com/mini/pull/18", title: "PR 18", isPrivate: false, agentHeld: false, agentDriving: false, web: true, loading: false, engineName: "Built-in", tabCount: 4,
  bookmarked: false, reader: "off", zoom: 1, downloadsBusy: 0, downloadsUnseen: 0, closedCount: 2, inspectable: true, standalone: false, canShare: true, walkthroughOn: false, canSnooze: true,
  snoozed: [], hasPrivateTabs: false, hosted: false, hostedTabs: false,
};

/** The rows a flag adds to the band's menu, and the group they stand in. */
const added = (over: Partial<ToolbarInput>) => {
  const before = new Set(toolbarMenu(base).map((e) => e.id));
  return toolbarMenu({ ...base, ...over }).map((e) => e.id).filter((id) => !before.has(id));
};
it("toolbarMenu: without the flag the menu is what it was; with it there is one more row, with the others about all the tabs", () => {
  const today = toolbarMenu(base).map((e) => e.id);
  expect(toolbarMenu({ ...base, canCloseUnpinned: false }).map((e) => e.id)).toEqual(today);
  // The first row beside Find in all tabs makes the two a group.
  expect(added({ canCloseUnpinned: true })).toEqual(["g:tabs", "menu:closeUnpinned"]);
  const both = toolbarMenu({ ...base, canCloseUnpinned: true, hasPrivateTabs: true }).map((e) => e.id);
  // Close all private tabs cannot be undone: it stands by itself, last.
  expect(both.slice(-2)).toEqual(["s6", "menu:closePrivate"]);
  expect(both.some((id, i) => /^s\d$/.test(id) && /^s\d$/.test(both[i + 1] ?? ""))).toBe(false);
});
