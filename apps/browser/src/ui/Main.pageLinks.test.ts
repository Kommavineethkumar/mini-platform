// What links to this page (Labs) in the Browser: the count beside the address, its list, and the same list from the band's item.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const openPageLink = vi.hoisted(() => vi.fn());
vi.mock("../pageLinks", async (orig) => ({ ...(await orig<typeof import("../pageLinks")>()), openPageLink }));

import { Main } from "./Main";
import { mini, ready as init } from "../mini";
import { boot, dispatch } from "../state";
import { buildPageLinks } from "../core/pageLinks";
import { pageLinksIndex } from "../pageLinks";

const URL_A = "https://page-links.invalid/a";
let root: HTMLElement;
let seq = 0;
type Handler = (input: unknown) => unknown;
const handlers = new Map<string, Handler>();
const wait = () => new Promise((r) => setTimeout(r, 30));
const open = (url: string, over: { private?: boolean; agent?: boolean } = {}) => act(async () => { await dispatch({ type: "open", id: `pl-${++seq}`, url, private: false, agent: false, activate: true, now: Date.now(), ...over }); });
const chip = () => root.querySelector<HTMLButtonElement>(".pl-chip");
const list = () => document.querySelector<HTMLElement>('[role="menu"][aria-label="Links to this page"]');

beforeEach(async () => {
  handlers.clear();
  await init(); await boot({ wipePrivate: false });
  const handle = mini.handle.bind(mini);
  vi.spyOn(mini, "handle").mockImplementation(((name: string, fn: Handler) => { handlers.set(name, fn); return handle(name, fn as Parameters<typeof handle>[1]); }) as typeof mini.handle);
  pageLinksIndex.value = buildPageLinks([{ appId: "dev.mini.notes", appName: "Notes", items: [1, 2].map((n) => ({ id: `n${n}`, title: `Note ${n}`, open: { view: "main", params: { noteId: `n${n}` } }, pages: [URL_A] })) }]);
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(Main, {}), root); await wait(); });
});
afterEach(() => { render(null, root); vi.restoreAllMocks(); pageLinksIndex.value = null; document.body.innerHTML = ""; });

it("counts beside the address, and a press lists the things and opens the one pressed", async () => {
  await open(URL_A);
  expect(chip()?.textContent).toBe("2 in Notes");
  expect(chip()?.getAttribute("aria-label")).toBe("2 things in Notes link to this page");
  await act(async () => { chip()?.click(); await wait(); });
  expect(chip()?.getAttribute("aria-expanded")).toBe("true");
  await vi.waitFor(() => expect(list()).not.toBeNull()); // the list loads on its first open
  await act(async () => { list()?.querySelector<HTMLElement>('[role="menuitem"]')?.click(); await wait(); });
  expect(openPageLink).toHaveBeenCalledExactlyOnceWith("dev.mini.notes", expect.objectContaining({ id: "n1" }));
  expect(list()).toBeNull();
});

it("shows no count where nothing links, on a private tab or on the Agent's tab", async () => {
  await open("https://page-links.invalid/b");
  expect(chip()).toBeNull();
  await open(URL_A, { private: true });
  expect(chip()).toBeNull();
  await open(URL_A, { agent: true });
  expect(chip()).toBeNull();
});

it("opens the same list from the band, and it goes away with the page", async () => {
  await open(URL_A);
  await act(async () => { await handlers.get("toolbar.hosted")?.({ on: true, tabs: false }); await wait(); });
  expect(chip()).toBeNull();
  await act(async () => { await handlers.get("toolbar.item")?.({ id: "pageLinks", anchor: { right: 300, bottom: 0 } }); await wait(); });
  await vi.waitFor(() => expect(list()).not.toBeNull());
  await open("https://page-links.invalid/b");
  expect(list()).toBeNull();
  await open(URL_A);
  expect(list()).toBeNull();
});

it("offers the page a note links to for words from the note's title, in the band's field, but not in a private tab", async () => {
  const rows = async (text: string) => {
    const said = (await handlers.get("toolbar.suggest")?.({ text })) as { rows: { title: string }[] } | undefined;
    return said?.rows.map((r) => r.title);
  };
  await open("https://page-links.invalid/front");
  expect(await rows("note 1")).toContain("page-links.invalid/a");
  await open("https://page-links.invalid/hidden", { private: true });
  expect(await rows("note 1")).toEqual(["note 1"]);
});

it("puts the note the tab was opened from first in the list", async () => {
  await act(async () => { await dispatch({ type: "open", id: `pl-${++seq}`, url: URL_A, private: false, agent: false, activate: true, now: Date.now(), openedBy: { appId: "dev.mini.notes", id: "n2" } }); });
  await act(async () => { await handlers.get("toolbar.item")?.({ id: "pageLinks", anchor: { right: 300, bottom: 0 } }); await wait(); });
  await vi.waitFor(() => expect(list()).not.toBeNull());
  expect(list()?.querySelector('[role="menuitem"]')?.textContent).toBe("Note 2, You came from here");
});
