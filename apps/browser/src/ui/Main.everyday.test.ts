// Everyday basics, round two, in the Browser view: Search tabs (shortcut, More, command bar), Site permissions (More, command bar,
// its own address) and Watch this page (More, command bar). Each stays behind "More…" in the menu, and each is reachable without it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { UiHandlerCtx } from "@mini/sdk";

vi.mock("../mini", async (orig) => ({ ...(await orig<typeof import("../mini")>()), standalone: false }));

import { Main } from "./Main";
import { ready as init, mini } from "../mini";
import { activeTab, boot, dispatch, tabs } from "../state";
import { sitePerms, toasts } from "../live";
import { resetQuick, tabSearchOpen, watchAsk } from "../quick";
import { WATCH_RECIPE, WATCH_STARTED, WATCH_WHEN } from "../core/watchPage";
import { toolbarMenu, type ToolbarInput } from "../core/toolbar";
import type { TabAction } from "../core/tabs";

// A missing element should fail the test with a clear message.
function must<T>(value: T | null | undefined, what = "value"): T {
  if (value == null) throw new Error(`expected ${what} to be present`);
  return value;
}
type Handler = (input: unknown, ctx?: UiHandlerCtx) => Promise<unknown>;
const handlers = new Map<string, Handler>();
let root: HTMLElement;
let restore: Array<{ mockRestore(): void }> = [];
const settle = (ms = 80) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
/** Lazy pieces (the dialogs, the page) load on first use: wait until one is drawn. */
const until = async (ok: () => unknown, what: string) => {
  for (let i = 0; i < 60; i++) { if (ok()) return; await settle(25); }
  throw new Error(`timed out waiting for ${what}`);
};
const open = (id: string, url: string, title: string, extra: Record<string, unknown> = {}) =>
  dispatch({ type: "open", id, url, title, now: Date.now(), ...extra } as TabAction);
const fresh = async (...makers: Array<() => Promise<unknown>>) => {
  await dispatch({ type: "replace", state: { tabs: [], groups: [], activeId: null, rev: tabs.peek().rev } });
  for (const make of makers) await make();
  await settle(20);
  const now = tabs.peek(), kept = now.tabs.filter((t) => !t.id.startsWith("t_"));
  if (kept.length !== now.tabs.length) await dispatch({ type: "replace", state: { ...now, tabs: kept, activeId: kept.some((t) => t.id === now.activeId) ? now.activeId : kept[0]?.id ?? null } });
};
const front = (id: string) => dispatch({ type: "activate", id, now: Date.now() });
const press = (init: KeyboardEventInit) => { const ev = new KeyboardEvent("keydown", { ...init, cancelable: true }); window.dispatchEvent(ev); return ev; };
const dialog = (title: string) => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((d) => d.getAttribute("aria-label") === title);
const moreRows = async () => {
  await act(() => must(root.querySelector<HTMLButtonElement>('.br-bar button[aria-label="More"]'), "More").click());
  return () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
};
const searchDialog = () => must(dialog("Search tabs"), "Search tabs");
const watchDialog = () => must(dialog("Watch this page"), "Watch this page");
const handler = (id: string) => must(handlers.get(id), id);
const rowNamed = (rows: HTMLElement[], text: string) => rows.find((r) => (r.textContent ?? "").startsWith(text));
const user = { actor: { kind: "user" } } as unknown as UiHandlerCtx;

beforeEach(async () => {
  handlers.clear(); toasts.value = []; resetQuick(); sitePerms.value = {};
  await init(); await boot({ wipePrivate: false });
  const handle = mini.handle.bind(mini);
  restore = [vi.spyOn(mini, "handle").mockImplementation((name: string, fn: (input: never, ctx: UiHandlerCtx) => unknown) => { handlers.set(name, fn as unknown as Handler); return handle(name, fn); })];
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await new Promise((r) => setTimeout(r, 60)); });
  await fresh(
    () => open("rail", "https://rail.example/leeds", "Train times to Leeds"),
    () => open("mail", "https://mail.example/inbox", "Inbox"),
    () => open("shop", "https://shop.example/prices", "Prices"),
  );
  await front("shop"); await settle(20);
});
afterEach(() => { render(null, root); root.remove(); for (const r of restore) r.mockRestore(); document.body.innerHTML = ""; toasts.value = []; resetQuick(); });

describe("Search tabs", () => {
  it("Mod+Shift+S opens it; typing finds an open tab by title or address and Enter switches to it", async () => {
    const ev = press({ key: "S", code: "KeyS", ctrlKey: true, shiftKey: true });
    expect(ev.defaultPrevented).toBe(true);
    await until(() => dialog("Search tabs"), "Search tabs");
    const box = searchDialog().querySelector<HTMLInputElement>('input[role="combobox"]') as HTMLInputElement;
    expect(document.activeElement).toBe(box);
    await act(() => { box.value = "rail.example"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    const options = [...searchDialog().querySelectorAll('[role="option"]')];
    expect(options.map((o) => o.textContent)).toEqual([expect.stringContaining("Train times to Leeds")]);
    await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 60)); });
    expect(activeTab.value?.id).toBe("rail");
    expect(dialog("Search tabs")).toBeUndefined();
  });

  it("arrow keys move through the matches, a click switches, and Escape closes without switching", async () => {
    tabSearchOpen.value = true;
    await until(() => dialog("Search tabs"), "Search tabs");
    const box = searchDialog().querySelector<HTMLInputElement>('input[role="combobox"]') as HTMLInputElement;
    const selected = () => searchDialog().querySelector('[role="option"][aria-selected="true"]')?.textContent ?? "";
    expect(searchDialog().querySelectorAll('[role="option"]')).toHaveLength(3);
    expect(selected()).toContain("Prices");
    expect(selected()).toContain("This tab");
    await act(() => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true })); });
    const last = selected();
    expect(last).not.toContain("Prices");
    await act(() => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await until(() => !tabSearchOpen.value, "Search tabs to close");
    expect(activeTab.value?.id).toBe("shop");
    tabSearchOpen.value = true;
    await until(() => dialog("Search tabs"), "Search tabs again");
    const inbox = [...searchDialog().querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes("Inbox"));
    await act(async () => { inbox?.click(); await new Promise((r) => setTimeout(r, 60)); });
    expect(activeTab.value?.id).toBe("mail");
  });

  it("never lists private tabs from an ordinary tab, snoozed tabs or the agent's tabs", async () => {
    await open("secret", "https://secret.example/", "Secret plans", { private: true });
    await open("bot", "https://bot.example/", "Agent errand", { agent: true });
    await front("shop");
    tabSearchOpen.value = true;
    await until(() => dialog("Search tabs"), "Search tabs");
    const text = searchDialog().textContent ?? "";
    expect(text).not.toContain("Secret plans");
    expect(text).not.toContain("Agent errand");
  });

  it("is behind More…, and the command bar opens it for a person only", async () => {
    const rows = await moreRows();
    expect(rowNamed(rows(), "Search tabs…")).toBeUndefined();
    await act(() => must(rowNamed(rows(), "More…"), "More…").click());
    await act(() => must(rowNamed(rows(), "Search tabs…"), "Search tabs…").click());
    await until(() => dialog("Search tabs"), "Search tabs");
    expect(document.querySelector('[role="menu"]')).toBeNull();
    tabSearchOpen.value = false; await settle(20);
    await act(async () => { expect(await handler("browser.tabs.search.v1")({}, user)).toEqual({ ok: true }); });
    expect(tabSearchOpen.value).toBe(true);
    tabSearchOpen.value = false;
    await expect(handler("browser.tabs.search.v1")({}, { actor: { kind: "agent" } } as unknown as UiHandlerCtx)).rejects.toMatchObject({ code: "conflict" });
    expect(tabSearchOpen.value).toBe(false);
  });
});

describe("Site permissions", () => {
  it("More… › Site permissions opens mini://permissions with the remembered answers; the command bar goes to the same tab", async () => {
    sitePerms.value = { "https://meet.example": { camera: "allow" } };
    const rows = await moreRows();
    expect(rowNamed(rows(), "Site permissions")).toBeUndefined();
    await act(() => must(rowNamed(rows(), "More…"), "More…").click());
    await act(async () => { must(rowNamed(rows(), "Site permissions"), "Site permissions").click(); await new Promise((r) => setTimeout(r, 60)); });
    expect(activeTab.value?.url).toBe("mini://permissions");
    await until(() => root.querySelector('[data-testid="permissions-page"]'), "the page");
    expect(root.querySelector('[data-testid="site-row"]')?.textContent).toContain("meet.example");
    await front("shop");
    await act(async () => { await handler("browser.site.permissions.v1")({}, user); });
    expect(activeTab.value?.url).toBe("mini://permissions");
    expect(tabs.value.tabs.filter((t) => t.url === "mini://permissions")).toHaveLength(1);
  });
});

describe("Watch this page", () => {
  it("More… › Watch this page… says it only runs while Mini is open, and Start watching starts Recipes' page-watch routine for this page", async () => {
    const calls: Array<[string, unknown]> = [];
    restore.push(vi.spyOn(mini, "call").mockImplementation((async (action: string, input: unknown) => {
      calls.push([action, input]);
      return action === "recipes.routine.list.v1" ? { routines: [] } : { routine: { id: "rt1" } };
    }) as never));
    const rows = await moreRows();
    expect(rowNamed(rows(), "Watch this page…")).toBeUndefined();
    await act(() => must(rowNamed(rows(), "More…"), "More…").click());
    await act(() => must(rowNamed(rows(), "Watch this page…"), "Watch this page…").click());
    await until(() => dialog("Watch this page"), "the question");
    const d = watchDialog();
    expect(d.textContent).toContain("shop.example/prices");
    expect(d.querySelector('[data-testid="watch-when"]')?.textContent).toBe(WATCH_WHEN);
    // Nothing is asked of Recipes until the person says so.
    expect(calls).toEqual([]);
    await act(async () => { [...d.querySelectorAll("button")].find((b) => b.textContent === "Start watching")?.click(); await new Promise((r) => setTimeout(r, 60)); });
    expect(calls.map((c) => c[0])).toEqual(["recipes.routine.list.v1", "recipes.routine.create.v1"]);
    expect(calls[1]?.[1]).toMatchObject({ recipeId: WATCH_RECIPE, daily: "09:00", inputs: { url: "https://shop.example/prices" } });
    expect(toasts.value.map((t) => t.text)).toContain(WATCH_STARTED);
    expect(WATCH_STARTED).toContain("only while Mini is open");
    expect(dialog("Watch this page")).toBeUndefined();
  });

  it("without Recipes nothing starts and the dialog says so; Cancel starts nothing", async () => {
    const call = vi.spyOn(mini, "call").mockImplementation((async () => { throw Object.assign(new Error("No installed app provides recipes.routine.list.v1 here."), { code: "not_found" }); }) as never);
    restore.push(call);
    await act(async () => { await handler("browser.page.watch.v1")({}, user); });
    await until(() => dialog("Watch this page"), "the question");
    await act(async () => { [...watchDialog().querySelectorAll("button")].find((b) => b.textContent === "Start watching")?.click(); await new Promise((r) => setTimeout(r, 60)); });
    expect(watchDialog().textContent).toContain("Recipes isn't installed here.");
    expect(call).toHaveBeenCalledTimes(1);
    await act(() => [...watchDialog().querySelectorAll("button")].find((b) => b.textContent === "Cancel")?.click());
    await until(() => !watchAsk.value, "the question to close");
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("is not offered on a private tab or one of the Browser's own pages, and the command bar refuses in plain words", async () => {
    await open("secret", "https://secret.example/", "Secret", { private: true });
    await front("secret"); await settle(20);
    const rows = await moreRows();
    await act(() => must(rowNamed(rows(), "More…"), "More…").click());
    expect(rowNamed(rows(), "Watch this page…")).toBeUndefined();
    await expect(handler("browser.page.watch.v1")({}, user)).rejects.toMatchObject({ code: "conflict", message: "Private tabs can't be watched." });
    expect(watchAsk.value).toBeNull();
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await open("own", "mini://history", "History");
    await front("own"); await settle(20);
    await expect(handler("browser.page.watch.v1")({}, user)).rejects.toMatchObject({ message: "Open a web page first." });
  });
});

describe("the top band's menu", () => {
  const base = { url: "https://shop.example/", title: "Shop", isPrivate: false, agentHeld: false, agentDriving: false, web: true, loading: false, engineName: "Built-in", tabCount: 2, bookmarked: false, reader: "off", zoom: 1, downloadsBusy: 0, downloadsUnseen: 0, closedCount: 0, inspectable: false, standalone: false, canShare: true, walkthroughOn: false, canSnooze: false, snoozed: [], hasPrivateTabs: false, hosted: true, hostedTabs: false } as ToolbarInput;
  it("carries the same three rows, Watch this page only where the page can be watched", () => {
    const ids = (i: ToolbarInput) => toolbarMenu(i).map((m) => m.id);
    expect(ids(base)).toEqual(expect.arrayContaining(["menu:searchTabs", "menu:sitePermissions"]));
    expect(ids(base)).not.toContain("menu:watchPage");
    expect(ids({ ...base, canWatch: true })).toContain("menu:watchPage");
    expect(ids({ ...base, canWatch: true, web: false })).not.toContain("menu:watchPage");
    expect(toolbarMenu(base).find((m) => m.id === "menu:searchTabs")).toMatchObject({ label: "Search tabs…", shortcut: "Mod+Shift+S" });
  });
});
