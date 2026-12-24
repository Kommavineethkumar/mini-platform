// Reaching Agent storage from the Browser's own screen: the toolbar menu's "Agent storage" entry and the `browser.agentStorage`
// command (what the shell's command bar, menu and shortcut send) open the dialog, the More menu and the page's right-click menu
// offer it only on a web page that is not a private tab, and opening it closes whichever menu was open.
// (Each menu's list on its own is covered by core/toolbar.test.ts and ui/AgentStorageView.test.tsx.)
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { menuGroupNames, openMenuGroup } from "../test-support/moreMenu";

const posted: Record<string, unknown>[] = [];
const page = vi.hoisted(() => ({ openMenu: undefined as undefined | ((m: unknown) => void) }));
// Outside the shell the Browser is standalone and publishes no toolbar state; the band's menu is checked with this switched off.
const frame = vi.hoisted(() => ({ standalone: true }));
vi.mock("../mini", async (orig) => Object.defineProperty({ ...(await orig<typeof import("../mini")>()) }, "standalone", { get: () => frame.standalone, enumerable: true }));
vi.mock("../shell", async (orig) => ({ ...(await orig<typeof import("../shell")>()), postShell: (m: Record<string, unknown>) => { posted.push(m); } }));
// The page itself is drawn by the engine; this stand-in only hands the Browser's page-menu callback to the test.
vi.mock("./Offscreen", async (orig) => ({
  ...(await orig<typeof import("./Offscreen")>()),
  OffscreenPages: (p: { onContextMenu: (m: unknown) => void }) => { page.openMenu = p.onContextMenu; return null; },
}));

import { Main } from "./Main";
import { ready as init, mini } from "../mini";
import { capturePageActionSource } from "../integrations";
import { boot, dispatch, uid } from "../state";

// biome-ignore lint/suspicious/noExplicitAny: a band command's input and answer are whatever that command takes
const handlers = new Map<string, (input: unknown) => unknown>();
const commands: Array<(c: { name: string }) => void> = [];
let root: HTMLElement;
const restore: Array<{ mockRestore(): void }> = [];

const settle = () => new Promise((r) => setTimeout(r, 40));
const open = async (url: string, extra: { private?: boolean } = {}) => {
  const id = uid("tab");
  await act(async () => { await dispatch({ type: "open", id, url, private: !!extra.private, activate: true, now: Date.now() }); await settle(); });
  return id;
};
const press = async (id: string) => { await act(async () => { await handlers.get("toolbar.item")?.({ id }); await settle(); }); };
const command = async (name: string) => { await act(async () => { for (const f of commands) f({ name }); await settle(); }); };
const text = () => document.body.textContent ?? "";
const dialogOpen = () => text().includes("Notes agents saved for") || text().includes("Notes agents save for a site");
/** The ids in the band's menu, from the newest toolbar.state the Browser sent to the shell. */
const bandMenu = (): string[] => {
  const last = [...posted].reverse().find((m) => m.type === "toolbar.state") as { state?: { menu?: Array<{ id: string }> } } | undefined;
  return (last?.state?.menu ?? []).map((m) => m.id);
};
const moreButton = () => root.querySelector<HTMLButtonElement>('button[aria-label="More"]');
// (An entry that has a shortcut shows it after its label, so a label is matched by how the entry starts.)
const menuItem = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"], button')].find((b) => b.textContent?.trim().startsWith(label));
// Both menus fold their less-used rows (Agent storage among them) behind an in-place "More…" row; open that first.
// In the Browser's own menu it then waits in the group about the agent, on a page that has one.
const unfold = async () => {
  await act(async () => { menuItem("More…")?.click(); await settle(); });
  if (menuGroupNames().includes("Agent and recipes")) await openMenuGroup("Agent and recipes");
};

beforeEach(async () => {
  posted.length = 0; handlers.clear(); commands.length = 0; page.openMenu = undefined;
  frame.standalone = true;
  await init(); await boot({ wipePrivate: false });
  const handle = mini.handle.bind(mini);
  // biome-ignore lint/suspicious/noExplicitAny: as above
  restore.push(vi.spyOn(mini, "handle").mockImplementation((name: string, fn: any) => { handlers.set(name, fn); return handle(name, fn); }));
  const on = mini.on.bind(mini);
  // biome-ignore lint/suspicious/noExplicitAny: as above
  restore.push(vi.spyOn(mini, "on").mockImplementation((name: string, fn: any) => { if (name === "command") commands.push(fn); return on(name, fn); }));
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await settle(); });
  // Whether the band carries the toolbar is remembered between tests; start each with the Browser's own bar.
  await act(async () => { await handlers.get("toolbar.hosted")?.({ on: false, tabs: false }); await settle(); });
});
/** Draw the Browser as the shell frames it, with the band carrying the toolbar, so its state (and the menu in it) goes to the shell. */
const frameWithBand = async () => {
  render(null, root);
  frame.standalone = false; posted.length = 0;
  await act(async () => { render(h(Main, {}), root); await settle(); });
  await act(async () => { await handlers.get("toolbar.hosted")?.({ on: true, tabs: false }); await settle(); });
};
afterEach(() => {
  render(null, root); root.remove();
  while (restore.length) restore.pop()?.mockRestore();
  document.body.innerHTML = "";
});

it("the toolbar menu's Agent storage entry is sent to the shell for a web page, and a press opens the dialog for that site", async () => {
  await frameWithBand();
  await open("https://shop.example/cart");
  expect(bandMenu()).toContain("menu:find");
  expect(bandMenu()).toContain("menu:agentStorage");
  expect(dialogOpen()).toBe(false);
  await press("menu:agentStorage");
  expect(text()).toContain("Agent storage");
  expect(text()).toContain("Notes agents saved for shop.example");
});

it("the browser.agentStorage command opens it too, and Close puts it away", async () => {
  await open("https://shop.example/cart");
  await command("browser.agentStorage");
  expect(text()).toContain("Notes agents saved for shop.example");
  const close = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Close");
  await act(async () => { close?.click(); await settle(); });
  expect(dialogOpen()).toBe(false);
});

it("⌥⌘K and Ctrl+Alt+K inside the Browser open it, and the same keys with Shift or without Alt do not", async () => {
  await open("https://shop.example/cart");
  // (jsdom answers "is AltGraph down" with "is Alt down"; a real Alt+K is not AltGr+K, so the stand-in says no.)
  const press = async (init: KeyboardEventInit) => {
    const e = new KeyboardEvent("keydown", { key: "k", code: "KeyK", bubbles: true, cancelable: true, ...init });
    e.getModifierState = () => false;
    await act(async () => { dispatchEvent(e); await settle(); });
  };
  await press({ metaKey: true });
  await press({ metaKey: true, altKey: true, shiftKey: true });
  expect(dialogOpen()).toBe(false);
  await press({ metaKey: true, altKey: true });
  expect(text()).toContain("Notes agents saved for shop.example");
  await act(async () => { document.querySelector<HTMLButtonElement>("button[aria-label='Close']")?.click(); await settle(); });
  expect(dialogOpen()).toBe(false);
  await press({ ctrlKey: true, altKey: true });
  expect(dialogOpen()).toBe(true);
});

it("on a private tab or a page that is not on the web, the toolbar menu leaves it out, and the command says why in plain words", async () => {
  await frameWithBand();
  await open("https://shop.example/cart", { private: true });
  expect(bandMenu()).toContain("menu:find");
  expect(bandMenu()).not.toContain("menu:agentStorage");
  await command("browser.agentStorage");
  expect(text()).toContain("Private tabs keep nothing in agent storage");
  await act(async () => { document.querySelector<HTMLButtonElement>("button[aria-label='Close']")?.click(); await settle(); });
  await open("mini://newtab");
  expect(bandMenu()).toContain("menu:find");
  expect(bandMenu()).not.toContain("menu:agentStorage");
  await command("browser.agentStorage");
  expect(text()).toContain("Agent storage belongs to a web site.");
});

it("the More menu leaves it out on a private tab and on a page that is not on the web", async () => {
  await open("https://shop.example/cart", { private: true });
  await act(async () => { moreButton()?.click(); await settle(); });
  await unfold();
  expect(menuItem("Find in page")).toBeTruthy();
  expect(menuItem("Agent storage")).toBeUndefined();
  // Close that menu (the same button toggles it), then look at the next tab's.
  await act(async () => { moreButton()?.click(); await settle(); });
  await open("mini://newtab");
  await act(async () => { moreButton()?.click(); await settle(); });
  await unfold();
  expect(menuItem("Find in page")).toBeTruthy();
  expect(menuItem("Agent storage")).toBeUndefined();
});

it("the More menu lists it on a web page, and choosing it opens the dialog and closes the menu", async () => {
  await open("https://shop.example/cart");
  await act(async () => { moreButton()?.click(); await settle(); });
  await unfold();
  const entry = menuItem("Agent storage");
  expect(entry).toBeTruthy();
  await act(async () => { entry?.click(); await settle(); });
  expect(text()).toContain("Notes agents saved for shop.example");
  expect(document.querySelectorAll('[role="menuitem"]').length).toBe(0);
});

it("the page's right-click menu offers it on a web page, and choosing it opens the dialog and closes that menu", async () => {
  const id = await open("https://shop.example/cart");
  // Let the page start loading first: the menu only acts for the page it was opened on, as it was then.
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  const source = capturePageActionSource(id);
  expect(page.openMenu).toBeTypeOf("function");
  await act(async () => { page.openMenu?.({ tabId: id, source, x: 10, y: 10, pageX: 10, pageY: 10, hit: {} }); await settle(); });
  await unfold();
  const entry = menuItem("Agent storage");
  expect(entry).toBeTruthy();
  expect(menuItem("Reload")).toBeTruthy();
  await act(async () => { entry?.click(); await settle(); });
  expect(text()).toContain("Notes agents saved for shop.example");
  expect(menuItem("Reload")).toBeUndefined();
  expect(menuItem("Agent storage")).toBeUndefined();
});
