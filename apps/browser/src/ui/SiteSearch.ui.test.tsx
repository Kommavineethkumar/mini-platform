// Search a site from the address field, from typing to the address that opens: the Browser's own field, the band's field (its toolbar
// messages), the new tab's list, the menu row and the list of sites. Private tabs use the list and change nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { menuGroupNames, openMenuGroup } from "../test-support/moreMenu";

const evalIn = vi.hoisted(() => vi.fn());
vi.mock("../shell", async (orig) => ({ ...(await orig<typeof import("../shell")>()), postShell: () => {} }));
vi.mock("../pages", async (orig) => ({ ...(await orig<typeof import("../pages")>()), evalIn }));

import { Main } from "./Main";
import { ready as init, mini } from "../mini";
import { pages } from "../pages";
import { activeTab, boot, dispatch, history, tabs, uid } from "../state";
import { loadSiteSearches, siteSearchPanel, siteSearches } from "../siteSearches";
import { startingList, type SiteSearchList } from "../core/siteSearch";
import { KV } from "../core/types";
import { toasts } from "../live";

// biome-ignore lint/suspicious/noExplicitAny: a band command's input and answer are whatever that command takes
const handlers = new Map<string, (input: unknown) => unknown>();
let root: HTMLElement;
let spy: { mockRestore(): void };
const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const settle = (ms = 40) => act(async () => { await wait(ms); });
const need = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`Expected ${what} to exist.`); return v; };
const open = async (url: string, extra: { private?: boolean; agent?: boolean } = {}) => {
  const id = uid("tab");
  await act(async () => { await dispatch({ type: "open", id, url, private: !!extra.private, agent: !!extra.agent, activate: true, now: Date.now() }); await wait(); });
  return id;
};
const field = () => need(root.querySelector<HTMLInputElement>(".omni input"), "the address field");
const type = async (text: string) => { await act(async () => { field().value = text; field().dispatchEvent(new Event("input", { bubbles: true })); await wait(100); }); };
const key = async (k: string, over: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...over });
  await act(async () => { field().dispatchEvent(e); await wait(20); });
  return e.defaultPrevented;
};
const focus = () => act(async () => { field().focus(); await wait(20); });
const chip = () => root.querySelector<HTMLButtonElement>(".omni-site");
const options = () => [...root.querySelectorAll('.omni [role="option"]')].map((e) => e.querySelector(".mini-lr-title > span:first-child")?.textContent);
const button = (label: string, within: ParentNode = document) => need([...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label), label);
const press = async (label: string) => { await act(async () => { const b = button(label); b.focus(); b.click(); await wait(80); }); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const input = (label: string) => need([...need(dialog(), "the dialog").querySelectorAll("label")].find((l) => l.textContent === label)?.parentElement?.querySelector("input"), label);
const fill = async (label: string, value: string) => { await act(async () => { const el = input(label); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); await wait(10); }); };
const stored = () => mini.kv.get<SiteSearchList>(KV.siteSearches);
const call = async (name: string, args: Record<string, unknown>) => { let out: unknown; await act(async () => { out = await need(handlers.get(name), name)(args); await wait(); }); return out as { rows: { kind: string; title: string; label: string; scope?: unknown }[] }; };
const url = () => activeTab.peek()?.url;
const visit = (u: string) => ({ url: u, title: "", visitedAt: Date.now(), by: "you" as const });
const learnShop = () => act(async () => { history.value = ["ink", "pens", "clips"].map((w) => visit(`https://shop.example/search?q=${w}`)); await wait(); });

beforeEach(async () => {
  handlers.clear(); evalIn.mockReset().mockResolvedValue(null);
  await init(); await boot({ wipePrivate: false });
  await dispatch(...tabs.peek().tabs.map((t) => ({ type: "close", id: t.id }) as const));
  await mini.kv.delete(KV.siteSearches); await loadSiteSearches();
  history.value = []; siteSearchPanel.value = null; toasts.value = [];
  const handle = mini.handle.bind(mini);
  // biome-ignore lint/suspicious/noExplicitAny: as above
  spy = vi.spyOn(mini, "handle").mockImplementation((name: string, fn: any) => { handlers.set(name, fn); return handle(name, fn); });
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(Main, {}), root); await wait(); });
  await open("https://start.example/");
});
afterEach(() => { render(null, root); root.remove(); spy.mockRestore(); siteSearchPanel.value = null; document.body.innerHTML = ""; });

describe("the Browser's own field", () => {
  it("a site's word and Tab searches that site, with the words encoded, on Enter and not before", async () => {
    await focus(); await type("wiki");
    expect(options().at(-1)).toBe("Search Wikipedia");
    expect(chip()).toBeNull();
    expect(await key("Tab")).toBe(true);
    expect(chip()?.textContent).toBe("Wikipedia");
    expect(field().value).toBe("");
    expect(field().getAttribute("aria-label")).toBe("Search Wikipedia");
    expect(root.querySelector('.omni [aria-live="polite"]')?.textContent).toContain("Searching Wikipedia");
    await type("red & black.com");
    expect(options()).toEqual(["red & black.com"]);
    expect(url()).toBe("https://start.example/");
    await key("Enter"); await settle(180);
    expect(url()).toBe("https://en.wikipedia.org/w/index.php?search=red%20%26%20black.com");
    // The next visit to the field is an ordinary one.
    await focus();
    expect(chip()).toBeNull();
  });

  it("a word and a space, or a word and Enter, stays an ordinary search, and an address an address", async () => {
    await focus(); await type("wiki ");
    expect(chip()).toBeNull();
    await type("wiki red pandas");
    expect(chip()).toBeNull();
    await key("Enter"); await settle(180);
    expect(url()).toBe("https://duckduckgo.com/?q=wiki+red+pandas");
    await focus(); await type("en.wikipedia.org"); await key("Enter"); await settle(180);
    expect(url()).toBe("https://en.wikipedia.org/");
  });

  it("Backspace at the start and the chip both end it, giving back what was typed", async () => {
    await focus(); await type("mdn"); await key("Tab");
    expect(chip()?.textContent).toBe("MDN");
    expect(await key("Backspace")).toBe(true);
    expect(chip()).toBeNull();
    expect(field().value).toBe("mdn");
    await key("Tab"); await type("grid");
    // In the middle of the words Backspace is only Backspace.
    field().setSelectionRange(4, 4);
    expect(await key("Backspace")).toBe(false);
    field().setSelectionRange(0, 0);
    await key("Backspace");
    expect([chip(), field().value, field().selectionStart]).toEqual([null, "grid", 0]);
    await type("mdn"); await key("Tab");
    await press("Stop searching MDN");
    expect(chip()).toBeNull();
    expect(document.activeElement).toBe(field());
  });

  it("picking the row starts it too, with the words that followed the site's word", async () => {
    await focus(); await type("wikipedia red pandas");
    await act(async () => { need([...root.querySelectorAll<HTMLElement>('.omni [role="option"]')].at(-1)).click(); await wait(); });
    expect(chip()?.textContent).toBe("Wikipedia");
    expect(field().value).toBe("red pandas");
    await key("Backspace");
    expect(url()).toBe("https://start.example/");
  });

  it("offers a site from the person's own visits, with what they looked for there, and never in a private tab", async () => {
    await learnShop();
    await focus(); await type("shop"); await key("Tab");
    expect(chip()?.textContent).toBe("shop.example");
    expect(options()).toEqual(["clips", "pens", "ink"]);
    await key("ArrowDown"); await key("Enter"); await settle(180);
    expect(url()).toBe("https://shop.example/search?q=clips");
    expect(await stored()).toBeUndefined();
    await open("https://start.example/", { private: true });
    await focus(); await type("shop");
    expect(options()).not.toContain("Search shop.example");
    await type("wiki");
    expect(options()).toContain("Search Wikipedia");
  });
});

describe("the band's field", () => {
  it("gets rows that start a site search, and its scope goes to the site", async () => {
    const { rows } = await call("toolbar.suggest", { text: "wiki" });
    expect(rows.at(-1)).toMatchObject({ kind: "site", title: "Search Wikipedia", label: "Press Tab", scope: { id: "wikipedia", name: "Wikipedia", tab: true } });
    expect((await call("toolbar.suggest", { text: "octopus", scope: "wikipedia" })).rows.map((r) => [r.title, r.label])).toEqual([["octopus", "Search Wikipedia"]]);
    await call("toolbar.commit", { text: "github.com", scope: "wikipedia", row: null });
    expect(url()).toBe("https://en.wikipedia.org/w/index.php?search=github.com");
    await call("toolbar.commit", { text: "", scope: "mdn", row: null });
    expect(url()).toBe("https://developer.mozilla.org/");
  });

  it("never sends words meant for a site that is gone from the list to the web", async () => {
    await call("toolbar.commit", { text: "private words", scope: "h:gone.example", row: null });
    expect(url()).toBe("https://start.example/");
    expect((await call("toolbar.suggest", { text: "x", scope: "h:gone.example" })).rows).toEqual([]);
    expect(toasts.value.at(-1)?.text).toContain("no longer on your list");
  });
});

describe("the list of sites", () => {
  const show = () => act(async () => { siteSearchPanel.value = { view: "list" }; await wait(150); });
  const names = () => [...document.querySelectorAll(".ss-n")].map((e) => e.textContent);

  it("turns a site off, takes one off and brings it back", async () => {
    await show();
    expect(names()).toEqual(["GitHub", "MDN", "Wikipedia"]);
    await press("Search MDN from the address field");
    expect((await stored())?.items.find((s) => s.id === "mdn")?.off).toBe(true);
    await press("Remove Wikipedia");
    expect(names()).toEqual(["GitHub", "MDN"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Remove MDN");
    expect((await stored())?.gone).toEqual(["en.wikipedia.org"]);
    expect((await call("toolbar.suggest", { text: "mdn" })).rows.some((r) => r.kind === "site")).toBe(false);
    await press("Undo");
    expect(names()).toEqual(["GitHub", "MDN", "Wikipedia"]);
    expect((await stored())?.gone).toEqual([]);
  });

  it("adds a site from the address of a results page, and says what is wrong first", async () => {
    await show(); await press("Add a site");
    await fill("Address of a results page", "https://help.example/about");
    await press("Add");
    expect(dialog()?.textContent).toContain("Mini can’t find the words in that address");
    await fill("Address of a results page", "https://help.example/find?q=printer&page=3");
    expect(input("Word").value).toBe("help");
    await fill("Word", "gh"); await press("Add");
    expect(dialog()?.textContent).toContain("GitHub already uses that word.");
    await fill("Word", "Help"); await fill("Name", "Help pages"); await press("Add");
    expect((await stored())?.items.at(-1)).toMatchObject({ name: "Help pages", word: "help", template: "https://help.example/find?q=%s" });
    expect(document.querySelector(".ss-said")?.textContent).toContain("Added Help pages.");
  });

  it("changes a learned site for good, and forgets removed hosts when history is deleted", async () => {
    await learnShop(); await show();
    expect(names().at(-1)).toBe("shop.example");
    await press("Edit shop.example"); await fill("Name", "The shop"); await press("Save");
    expect((await stored())?.items.at(-1)).toMatchObject({ name: "The shop", word: "shop" });
    await press("Remove The shop");
    expect(names()).toHaveLength(3);
    expect((await stored())?.gone).toEqual(["shop.example"]);
    await act(async () => { history.value = []; await wait(100); });
    expect((await stored())?.gone).toEqual([]);
  });

  it("is offered on the new tab, whose list of places to search is the same one", async () => {
    await mini.kv.set(KV.siteSearches, { v: 1, items: [{ id: "help", name: "Help pages", word: "help", template: "https://help.example/find?q=%s" }, { id: "x", name: "Off", word: "x", template: "https://x.example/?q=%s", off: true }], gone: [] });
    await act(async () => { await loadSiteSearches(); });
    await open("mini://newtab"); await settle(100);
    await act(async () => { need(root.querySelector<HTMLElement>(".start-scope-chip")).click(); await wait(); });
    expect([...root.querySelectorAll('.start-scopes [role="radio"]')].map((e) => e.textContent)).toEqual(["Web", "Help pages"]);
    await press("Edit sites…"); await settle(120);
    expect(names()).toEqual(["Help pages", "Off"]);
  });
});

describe("adding the page's own site", () => {
  const row = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === label);
  /** The words of the row in the Browser's own menu, behind More…. */
  const menuRow = async () => {
    await press("More");
    await act(async () => { need(row("More…"), "More…").click(); await wait(); });
    if (menuGroupNames().includes("More for this page")) await openMenuGroup("More for this page");
    const found = ["Add this site’s search…", "Change this site’s search…"].find((l) => row(l));
    await act(async () => { need(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await wait(); });
    return found;
  };
  // No page ever finishes loading in a test window.
  const loaded = () => act(async () => { await wait(300); pages.value = Object.fromEntries(Object.entries(pages.peek()).map(([id, p]) => [id, { ...p, loading: false }])); await wait(); });
  const pressRow = async () => { await loaded(); await call("toolbar.item", { id: "menu:siteSearch" }); await vi.waitFor(() => { if (siteSearchPanel.peek()) need(document.querySelector(".ss-form, .ss-dialog, .mini-empty, [role=dialog]")); }, 3000); await settle(150); };

  it("fills the form with what the page says, and saves only when the person does", async () => {
    await open("https://www.shop.example/");
    evalIn.mockResolvedValue({ url: "https://www.shop.example/", name: "Paper shop", open: [], forms: [{ action: "https://www.shop.example/find", box: "q", type: "search", role: true, extra: [] }] });
    expect(await menuRow()).toBe("Add this site’s search…");
    await pressRow();
    expect([input("Name").value, input("Word").value]).toEqual(["Paper shop", "shop"]);
    expect(await stored()).toBeUndefined();
    await press("Add");
    expect(dialog()).toBeNull();
    expect(siteSearches.value.items.at(-1)).toMatchObject({ name: "Paper shop", word: "shop", template: "https://www.shop.example/find?q=%s" });
    await settle();
    expect(await menuRow()).toBe("Change this site’s search…");
    await pressRow();
    expect(dialog()?.textContent).toContain("Edit Paper shop");
  });

  it("says so when the page has none, and offers to add it by hand", async () => {
    await open("https://www.shop.example/");
    evalIn.mockResolvedValue({ url: "https://www.shop.example/", name: "", open: [], forms: [{ action: "https://evil.example/", box: "q", type: "search", role: true, extra: [] }] });
    await pressRow();
    expect(dialog()?.textContent).toContain("Mini couldn’t find a search on this page");
    await press("Add it by hand");
    expect(input("Address of a results page").value).toBe("");
  });

  it("is not offered in a private tab, an agent's tab or a page of Mini's own", async () => {
    for (const [u, extra] of [["https://www.shop.example/", { private: true }], ["https://www.shop.example/", { agent: true }], ["mini://newtab", {}]] as const) {
      await open(u, extra);
      expect(await menuRow()).toBeUndefined();
      await pressRow();
      expect(siteSearchPanel.value).toBeNull();
    }
    expect(evalIn).not.toHaveBeenCalled();
    expect(startingList().items).toEqual(siteSearches.value.items);
  });
});

it("comes back to a site's row after its form, and to where the list was opened from when it is closed", async () => {
  const opener = need(document.querySelector<HTMLElement>('.omni input'), "the address field");
  await act(async () => { opener.focus(); siteSearchPanel.value = { view: "list" }; await wait(150); });
  const row = need([...document.querySelectorAll<HTMLElement>(".ss-row")].at(-1), "a site");
  const name = need(row.querySelector(".ss-n")?.textContent, "its name");
  await press(`Edit ${name}`);
  expect(document.activeElement?.closest(".ss-form")).not.toBeNull();
  await press("Cancel");
  expect(document.activeElement).toBe(button(`Edit ${name}`));
  await press("Done");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  await vi.waitFor(() => expect(document.activeElement).toBe(opener));
});
