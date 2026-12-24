// "Get a table from this page": the row under More… in the Browser's menu, and the same row in the band's menu, open the panel for
// the tab in front.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { openMenuGroup } from "../test-support/moreMenu";

vi.mock("./PageTablesDialog", () => ({ PageTablesDialog: () => null }));
vi.mock("../shell", async (orig) => ({ ...(await orig<typeof import("../shell")>()), postShell: () => {} }));

import { Main } from "./Main";
import { ready as init, mini } from "../mini";
import { tablesTab } from "../pageTables";
import { boot, dispatch, uid } from "../state";

// biome-ignore lint/suspicious/noExplicitAny: a band command's input and answer are whatever that command takes
const handlers = new Map<string, (input: unknown) => unknown>();
let root: HTMLElement;
let spy: { mockRestore(): void };
const settle = () => new Promise((r) => setTimeout(r, 40));
const open = async (url: string, extra: { private?: boolean; agent?: boolean } = {}) => {
  const id = uid("tab");
  await act(async () => { await dispatch({ type: "open", id, url, private: !!extra.private, agent: !!extra.agent, activate: true, now: Date.now() }); await settle(); });
  return id;
};
const pressBand = () => act(async () => { await handlers.get("toolbar.item")?.({ id: "menu:tables" }); await settle(); });
const row = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === label);

beforeEach(async () => {
  handlers.clear(); tablesTab.value = null;
  await init(); await boot({ wipePrivate: false });
  const handle = mini.handle.bind(mini);
  // biome-ignore lint/suspicious/noExplicitAny: as above
  spy = vi.spyOn(mini, "handle").mockImplementation((name: string, fn: any) => { handlers.set(name, fn); return handle(name, fn); });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await settle(); });
});
afterEach(() => { render(null, root); root.remove(); spy.mockRestore(); tablesTab.value = null; document.body.innerHTML = ""; });

it("waits under More… in the menu, and opens for the tab in front", async () => {
  const id = await open("https://shop.example/prices");
  await act(async () => { (document.querySelector('.br-bar button[aria-label="More"]') as HTMLElement).click(); await settle(); });
  expect(row("Get a table from this page…")).toBeUndefined();
  await act(async () => { row("More…")?.click(); await settle(); });
  await openMenuGroup("Save from this page");
  await act(async () => { row("Get a table from this page…")?.click(); await settle(); });
  expect(tablesTab.value).toBe(id);
  expect(document.querySelector('[role="menu"]')).toBeNull();
});

it("opens from the band's menu for a private tab too, and never for an agent's tab or a page of Mini's own", async () => {
  await open("https://shop.example/agent", { agent: true });
  await pressBand();
  await open("mini://newtab");
  await pressBand();
  expect(tablesTab.value).toBeNull();
  const id = await open("https://shop.example/private", { private: true });
  await pressBand();
  expect(tablesTab.value).toBe(id);
});
