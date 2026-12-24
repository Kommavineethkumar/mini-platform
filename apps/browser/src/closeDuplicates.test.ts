// Close duplicate tabs: one row under More (the shell's menu and the Browser's own popup) closes the extra tabs on a page another tab
// already shows, as one batch through the recently closed ring, with ONE quiet toast and ONE Undo. A tab that changed between the
// press and the write (pinned, renamed, snoozed, in front, on another address, or left without its twin) stays open.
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
import { canCloseDuplicateTabs, closeDuplicatesWithUndo, closeUnpinnedWithUndo } from "./closeUndo";
import { closedList, duplicatesToCloseNow, loadClosed, reopenClosed } from "./tabActions";
import { owners } from "./pages";
import { CLOSED_CAP, closedIds } from "./core/closed";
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

const PAGE = "https://site.example/p";
const OTHER = "https://site.example/other";
/** A tab on `PAGE` that keeps an address of its own (a fragment does not make another page), so a ring record names its tab. */
const on = (page: string, id: string) => ({ url: `${page}#${id}` });
const open = (id: string, extra: Record<string, unknown> = {}) =>
  dispatch({ type: "open", id, url: `https://${id}.example/`, now: Date.now() + ++clock, ...extra } as Parameters<typeof dispatch>[0]);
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
  return { more, row: () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === "Close duplicate tabs") };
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
/** Whether the ring holds a record for the tab opened with `on(…, id)`. */
const ringHas = (id: string) => closedList.peek().some((e) => e.url.endsWith(`#${id}`));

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

it("picks the older copies and keeps the newest: three tabs on one page close the two least recently used", async () => {
  await open("a1", on(PAGE, "a1")); await open("a2", on(PAGE, "a2")); await open("a3", on(PAGE, "a3")); await open("front");
  expect(duplicatesToCloseNow()).toEqual({ ids: ["a1", "a2"], left: 0 });
  expect(canCloseDuplicateTabs()).toBe(true);
});

it.each([
  { name: "one tab", first: {}, want: false, same: false },
  { name: "two tabs on one page", first: {}, want: true, same: true },
  { name: "addresses that differ only by a #fragment", first: { url: `${PAGE}#top` }, want: true, same: true },
  { name: "addresses that differ only by tracking parameters", first: { url: `${PAGE}?utm_source=mail&fbclid=1` }, want: true, same: true },
  { name: "hash-routed pages #/inbox and #/sent", first: { url: `${PAGE}#/inbox` }, want: false, same: true, secondUrl: `${PAGE}#/sent` },
  { name: "the same hash-routed page", first: { url: `${PAGE}#/inbox` }, want: true, same: true, secondUrl: `${PAGE}#/inbox` },
  { name: "a private twin", first: { private: true }, want: false, same: true },
  { name: "an agent twin", first: { agent: true }, want: false, same: true },
  { name: "a Peek twin", first: { peek: true }, want: false, same: true },
  { name: "a snoozed twin", first: {}, snooze: true, want: false, same: true },
  { name: "a twin in another pane", first: {}, otherPane: true, want: false, same: true },
  { name: "two start pages", first: { url: "mini://newtab" }, want: false, same: true, secondUrl: "mini://newtab" },
  { name: "two blank tabs", first: { url: "about:blank" }, want: false, same: true, secondUrl: "about:blank" },
])("canCloseDuplicateTabs matches duplicatesToCloseNow: $name", async ({ first, want, same, snooze, otherPane, secondUrl }) => {
  const url = (first as { url?: string }).url ?? PAGE;
  await open("k0", { ...first, url });
  if (snooze) await dispatch({ type: "snooze", id: "k0", until: Date.now() + 3_600_000, now: Date.now() });
  if (otherPane) owners.value = { k0: { instance: "another-view", at: Date.now() } };
  if (same) await open("k1", { url: secondUrl ?? PAGE });
  expect(canCloseDuplicateTabs()).toBe(want);
  expect(canCloseDuplicateTabs()).toBe(duplicatesToCloseNow().ids.length > 0);
});

it("navigating a tab to an address another tab shows turns the row on", async () => {
  await open("a", on(PAGE, "a")); await open("b", on(OTHER, "b")); await open("front");
  expect(canCloseDuplicateTabs()).toBe(false);
  await dispatch({ type: "update", id: "b", patch: { url: PAGE } });
  expect(canCloseDuplicateTabs()).toBe(true);
  expect(duplicatesToCloseNow().ids).toEqual(["a"]);
});

it("keeps the tab in front, a pinned twin and a renamed twin even when they are older", async () => {
  await open("a1", on(PAGE, "a1")); await dispatch({ type: "pin", id: "a1", pinned: true });
  await open("a2", on(PAGE, "a2")); await dispatch({ type: "rename", id: "a2", name: "Mine" });
  await open("a3", on(PAGE, "a3")); await open("a4", on(PAGE, "a4"));
  await dispatch({ type: "activate", id: "a3", now: Date.now() + ++clock });
  expect(duplicatesToCloseNow().ids).toEqual(["a4"]);
});

it("a private tab in front offers nothing: no row in either menu, and a press says so and closes nothing", async () => {
  await open("a1", on(PAGE, "a1")); await open("a2", on(PAGE, "a2")); await open("pv", { private: true });
  await settle();
  expect(canCloseDuplicateTabs()).toBe(false);
  expect(duplicatesToCloseNow()).toEqual({ ids: [], left: 0 });
  expect(shellMenu().some((e) => e.id === "menu:closeDuplicates")).toBe(false);
  const { more, row } = moreMenuRow();
  await openTabRows(more);
  expect(row()).toBeUndefined();
  const before = ids();
  await call("toolbar.item", { id: "menu:closeDuplicates" });
  expect(ids()).toEqual(before);
  expect(quiet().map((t) => t.textContent).join(" ")).toContain("No duplicate tabs.");
});

it("the shell's menu shows the row under Close unpinned tabs only when a twin exists", async () => {
  await open("a1"); await open("a2");
  await settle();
  expect(shellMenu().some((e) => e.id === "menu:closeDuplicates")).toBe(false);
  await open("a3", { url: "https://a2.example/" });
  await settle();
  const menu = shellMenu();
  expect(menu.find((e) => e.id === "menu:closeDuplicates")).toMatchObject({ label: "Close duplicate tabs", danger: true });
  const at = menu.findIndex((e) => e.id === "menu:closeUnpinned");
  expect(menu.slice(at, at + 2).map((e) => e.id)).toEqual(["menu:closeUnpinned", "menu:closeDuplicates"]);
});

it("with Close unpinned tabs absent, the row still stands with Find in all tabs", async () => {
  await open("a1", on(PAGE, "a1")); await open("a2", { ...on(PAGE, "a2"), pinned: true });
  await settle();
  const menu = shellMenu().map((e) => e.id);
  expect(menu).not.toContain("menu:closeUnpinned");
  const at = menu.indexOf("menu:closeDuplicates");
  expect(menu.slice(at - 2, at)).toEqual(["g:tabs", "menu:findInTabs"]);
});

it("the Browser's own More menu has no row when no tab repeats another", async () => {
  await open("a1"); await open("a2");
  await settle();
  const { more, row } = moreMenuRow();
  await openTabRows(more);
  expect(document.querySelectorAll('[role="menuitem"]').length).toBeGreaterThan(0);
  expect(row()).toBeUndefined();
});

it("the Browser's own More menu shows the row in the danger style when there are duplicates, and the press does the same", async () => {
  await open("a1"); await open("a2"); await open("a3", { url: "https://a2.example/" });
  await settle();
  const { more, row } = moreMenuRow();
  await openTabRows(more);
  expect(row()).toBeTruthy();
  expect(need(row()).classList.contains("danger")).toBe(true);
  await act(async () => { need(row()).click(); await wait(150); });
  expect(ids()).toEqual(["a1", "a3"]);
  expect(quiet()[0]?.textContent).toContain("Closed 1 duplicate tab.");
});

it("a press from the shell's menu closes only the extras: the ring is written once and there is one toast with one Undo", async () => {
  await open("a1", on(PAGE, "a1")); await open("b1", on(OTHER, "b1")); await open("a2", on(PAGE, "a2")); await open("a3", on(PAGE, "a3")); await open("front");
  const set = vi.spyOn(mini.kv, "set");
  await call("toolbar.item", { id: "menu:closeDuplicates" });
  await settle();
  expect(ids()).toEqual(["b1", "a3", "front"]);
  expect(set.mock.calls.filter((c) => c[0] === KV.closed)).toHaveLength(1);
  expect(quiet()).toHaveLength(1);
  expect(quiet()[0]?.textContent).toContain("Closed 2 duplicate tabs.");
  expect(undoButton()).toBeTruthy();
  expect(closedList.peek()).toHaveLength(2);
  expect(ringHas("a1") && ringHas("a2")).toBe(true);
});

it("one Undo brings all of them back in one press", async () => {
  await open("a1", on(PAGE, "a1")); await open("a2", on(PAGE, "a2")); await open("a3", on(PAGE, "a3")); await open("front");
  await call("toolbar.item", { id: "menu:closeDuplicates" });
  await settle();
  expect(ids()).toEqual(["a3", "front"]);
  await act(async () => { need(undoButton()).click(); await wait(200); });
  expect(ids().sort()).toEqual(["a1", "a2", "a3", "front"]);
  expect(closedList.peek()).toHaveLength(0);
  expect(undoButton()).toBeUndefined();
});

it("Reopen closed tab (reopenClosed) also finds them", async () => {
  await open("a1", on(PAGE, "a1")); await open("a2", on(PAGE, "a2")); await open("a3", on(PAGE, "a3")); await open("front");
  await closeDuplicatesWithUndo(hooks());
  expect(ids()).toEqual(["a3", "front"]);
  const back = await reopenClosed(closedIds(closedList.peek()));
  expect(back).toHaveLength(2);
  expect(ids().sort()).toEqual(["a1", "a2", "a3", "front"]);
});

it.each([
  { change: "pinned", run: () => dispatch({ type: "pin", id: "a1", pinned: true }) },
  { change: "renamed", run: () => dispatch({ type: "rename", id: "a1", name: "Mine" }) },
  { change: "snoozed", run: () => dispatch({ type: "snooze", id: "a1", until: Date.now() + 3_600_000, now: Date.now() }) },
  { change: "brought to the front", run: () => dispatch({ type: "activate", id: "a1", now: Date.now() + 60_000 }) },
])("a tab $change between the press and the write stays open and is not in the Undo", async ({ run }) => {
  await open("a1", on(PAGE, "a1")); await open("a2", on(PAGE, "a2")); await open("a3", on(PAGE, "a3")); await open("front");
  const say = hooks();
  const pressed = closeDuplicatesWithUndo(say);
  await run();
  expect(await pressed).toBe(true);
  expect(ids()).toContain("a1");
  expect(ids()).not.toContain("a2");
  expect(ringHas("a1")).toBe(false);
  expect(ringHas("a2")).toBe(true);
  (firstToast(say)[1] as { run(): void }).run();
  await wait(200);
  expect(tabs.peek().tabs.filter((t) => t.id === "a1")).toHaveLength(1);
  expect(tabs.peek().tabs.filter((t) => t.id === "a2")).toHaveLength(1);
});

it.each(["before", "during"] as const)("a tab moved into a different group %s the history write stays open", async (when) => {
  await open("a1", on(PAGE, "a1")); await open("a2", on(PAGE, "a2")); await open("a3", on(PAGE, "a3"));
  await open("b1", on(OTHER, "b1")); await open("b2", on(OTHER, "b2")); await open("front");
  await dispatch({ type: "createGroup", id: "gr1", name: "First review", tabId: "a1" },
    { type: "setGroup", id: "a2", group: "gr1" }, { type: "createGroup", id: "gr2", name: "Second review", tabId: "a3" });
  let release = () => {};
  let entered = Promise.resolve();
  if (when === "during") {
    let atWrite = () => {};
    entered = new Promise<void>(resolve => { atWrite = resolve; });
    const hold = new Promise<void>(resolve => { release = resolve; });
    const realSet = mini.kv.set.bind(mini.kv);
    let gate = true;
    vi.spyOn(mini.kv, "set").mockImplementation(async (key, value) => {
      if (gate && key === KV.closed) { gate = false; atWrite(); await hold; }
      return realSet(key, value);
    });
  }

  const say = hooks();
  const pressed = closeDuplicatesWithUndo(say);
  try {
    await entered;
    await dispatch({ type: "setGroup", id: "a1", group: "gr2" });
  } finally { release(); }
  expect(await pressed).toBe(true);

  expect(ids()).toEqual(["a1", "a2", "a3", "b2", "front"]);
  expect(tabs.peek().tabs.find(row => row.id === "a1")?.group).toBe("gr2");
  expect(ringHas("a1")).toBe(false);
  expect(ringHas("a2")).toBe(false);
  expect(ringHas("b1")).toBe(true);
  expect(firstToast(say)[0]).toBe("Closed 1 duplicate tab.");
  (firstToast(say)[1] as { run(): void }).run();
  await vi.waitFor(() => expect(ids()).toContain("b1"));
  expect(ids().filter(id => id === "a1")).toHaveLength(1);
});

it("a picked tab that goes to another address between the press and the write stays open and is not in the ring", async () => {
  // a1 would be an extra copy of the page it moves to (c is newer), so only the address check keeps it from closing with an old address.
  await open("a1", on(PAGE, "a1")); await open("a2", on(PAGE, "a2")); await open("b1", on(OTHER, "b1")); await open("b2", on(OTHER, "b2"));
  await open("c", { url: "https://site.example/third" }); await open("front");
  const say = hooks();
  const pressed = closeDuplicatesWithUndo(say);
  await dispatch({ type: "update", id: "a1", patch: { url: "https://site.example/third" } });
  expect(await pressed).toBe(true);
  expect(ids()).toEqual(["a1", "a2", "b2", "c", "front"]);
  expect(tabs.peek().tabs.find((t) => t.id === "a1")?.url).toBe("https://site.example/third");
  expect(ringHas("a1")).toBe(false);
  expect(closedList.peek()).toHaveLength(1);
  expect(firstToast(say)[0]).toBe("Closed 1 duplicate tab.");
});

it.each([
  { how: "closed", run: () => dispatch({ type: "close", id: "a2" }) },
  { how: "moved to another address", run: () => dispatch({ type: "update", id: "a2", patch: { url: "https://site.example/elsewhere" } }) },
])("when the tab that was kept is $how mid-batch, the picked twin is the only copy and stays open", async ({ run }) => {
  await open("a1", on(PAGE, "a1")); await open("a2", on(PAGE, "a2")); await open("b1", on(OTHER, "b1")); await open("b2", on(OTHER, "b2")); await open("front");
  const say = hooks();
  const pressed = closeDuplicatesWithUndo(say);
  await run();
  expect(await pressed).toBe(true);
  expect(ids()).toContain("a1");
  expect(ids()).not.toContain("b1");
  expect(ringHas("a1")).toBe(false);
  expect(closedList.peek()).toHaveLength(1);
});

it("the batch's own tabs being reserved as closing does not make the check refuse them", async () => {
  await open("a1", on(PAGE, "a1")); await open("a2", on(PAGE, "a2")); await open("a3", on(PAGE, "a3"));
  await open("b1", on(OTHER, "b1")); await open("b2", on(OTHER, "b2")); await open("b3", on(OTHER, "b3")); await open("front");
  const say = hooks();
  expect(await closeDuplicatesWithUndo(say)).toBe(true);
  expect(ids()).toEqual(["a3", "b3", "front"]);
  expect(firstToast(say)[0]).toBe("Closed 4 duplicate tabs.");
});

it("25 tabs on one page: 20 close, the toast says 4 more are still open, and a second press finishes the rest", async () => {
  for (let i = 0; i < 25; i++) await open(`d${String(i).padStart(2, "0")}`, on(PAGE, `d${String(i).padStart(2, "0")}`));
  await open("front");
  expect(duplicatesToCloseNow().ids).toHaveLength(CLOSED_CAP);
  expect(duplicatesToCloseNow().left).toBe(4);
  const say = hooks();
  await closeDuplicatesWithUndo(say);
  expect(firstToast(say)[0]).toBe("Closed 20 duplicate tabs. 4 more duplicates are still open.");
  expect(ids()).toHaveLength(6);
  expect(closedList.peek().length).toBeLessThanOrEqual(CLOSED_CAP);
  const again = hooks();
  await closeDuplicatesWithUndo(again);
  expect(ids()).toEqual(["d24", "front"]);
  expect(firstToast(again)[0]).toContain("Closed 4 duplicate tabs.");
});

it("a double press closes once", async () => {
  await open("a1", on(PAGE, "a1")); await open("a2", on(PAGE, "a2")); await open("a3", on(PAGE, "a3"));
  const say = hooks();
  const set = vi.spyOn(mini.kv, "set");
  const [first, second] = await Promise.all([closeDuplicatesWithUndo(say), closeDuplicatesWithUndo(say)]);
  expect([first, second]).toEqual([true, false]);
  expect(say.toast).toHaveBeenCalledTimes(1);
  expect(set.mock.calls.filter((c) => c[0] === KV.closed)).toHaveLength(1);
});

it("a press while Close unpinned tabs is running does nothing", async () => {
  await open("a1", on(PAGE, "a1")); await open("a2", on(PAGE, "a2")); await open("a3", on(PAGE, "a3"));
  const say = hooks();
  const [first, second] = await Promise.all([closeUnpinnedWithUndo(say), closeDuplicatesWithUndo(say)]);
  expect([first, second]).toEqual([true, false]);
  expect(say.toast).toHaveBeenCalledTimes(1);
});

it("a ring that cannot be written closes nothing and says so", async () => {
  await open("a1", on(PAGE, "a1")); await open("a2", on(PAGE, "a2")); await open("a3", on(PAGE, "a3"));
  const real = mini.kv.set.bind(mini.kv);
  vi.spyOn(mini.kv, "set").mockImplementation(async (k: string, v: unknown) => { if (k === KV.closed) throw new Error("disk full"); return real(k, v); });
  const say = hooks();
  expect(await closeDuplicatesWithUndo(say)).toBe(false);
  expect(ids()).toHaveLength(3);
  expect(say.toastError).toHaveBeenCalledWith("Browser couldn’t close those tabs just now. Nothing was closed.");
  expect(say.toast).not.toHaveBeenCalled();
});

it("Undo after one tab was reopened elsewhere says how many came back", async () => {
  await open("a1", on(PAGE, "a1")); await open("a2", on(PAGE, "a2")); await open("a3", on(PAGE, "a3"));
  const say = hooks();
  await closeDuplicatesWithUndo(say);
  await reopenClosed([need(closedIds(closedList.peek()).at(-1))]);
  (firstToast(say)[1] as { run(): void }).run();
  await wait(200);
  expect(firstToast(say, 1)[0]).toBe("Brought back 1 of 2 tabs.");
});

it("with nothing to close a press says so and writes nothing", async () => {
  await open("a1"); await open("a2");
  const say = hooks();
  const set = vi.spyOn(mini.kv, "set");
  expect(await closeDuplicatesWithUndo(say)).toBe(false);
  expect(firstToast(say)[0]).toBe("No duplicate tabs.");
  expect(set.mock.calls.filter((c) => c[0] === KV.closed)).toHaveLength(0);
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
it("toolbarMenu: without the flag the menu is what it was; with it the row is with the others about all the tabs, under Close unpinned tabs", () => {
  const today = toolbarMenu(base).map((e) => e.id);
  expect(toolbarMenu({ ...base, canCloseDuplicates: false }).map((e) => e.id)).toEqual(today);
  // The first row beside Find in all tabs makes the two a group.
  expect(added({ canCloseDuplicates: true })).toEqual(["g:tabs", "menu:closeDuplicates"]);
  expect(added({ canCloseUnpinned: true, canCloseDuplicates: true })).toEqual(["g:tabs", "menu:closeUnpinned", "menu:closeDuplicates"]);
  const all = toolbarMenu({ ...base, canCloseUnpinned: true, canCloseDuplicates: true, hasPrivateTabs: true }).map((e) => e.id);
  // Close all private tabs cannot be undone: it stands by itself, last.
  expect(all.slice(-2)).toEqual(["s6", "menu:closePrivate"]);
  expect(all.some((id, i) => /^s\d$/.test(id) && /^s\d$/.test(all[i + 1] ?? ""))).toBe(false);
});
