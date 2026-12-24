// "Compare these pages" in the Browser: the row under More…, the ticks it opens with, the table, and what it refuses.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Tab } from "../core/types";

const evalIn = vi.hoisted(() => vi.fn(async (_id: string, _script: string): Promise<unknown> => null));
const ensurePage = vi.hoisted(() => vi.fn(async (_t: { id: string }) => {}));
const copied = vi.hoisted(() => ({ text: "", html: "" }));
vi.mock("../pages", async (orig) => ({ ...(await orig<typeof import("../pages")>()), startPageEffects: () => [], evalIn, ensurePage }));
vi.mock("../state", async (orig) => ({ ...(await orig<typeof import("../state")>()), refreshTabs: async () => {} }));
vi.mock("../clipboard", async (orig) => ({ ...(await orig<typeof import("../clipboard")>()), copyText: async (t: string) => { copied.text = t; return true; } }));
vi.mock("../pageTables", async (orig) => ({ ...(await orig<typeof import("../pageTables")>()), copyTable: async (t: string, html: string) => { Object.assign(copied, { text: t, html }); return true; } }));

import { Main } from "./Main";
import { comparing } from "../comparePages";
import { ready as init } from "../mini";
import { toasts } from "../live";
import { mode, pages } from "../pages";
import { boot, dispatch, tabs } from "../state";

const tab = (id: string, title: string, extra: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/kettle`, title, pinned: false, private: false, agent: false, lastActive: 1, ...extra });
const product = (name: string, price: string, more: Record<string, unknown> = {}) => ({ "@type": "Product", name, offers: { price, priceCurrency: "GBP", availability: "https://schema.org/InStock" }, ...more });
const SAID: Record<string, { ld?: unknown; lists?: [string, string][] }> = {
  tarn: { ld: product("Tarn kettle", "49.50", { brand: "Tarn" }), lists: [["Colour", "<b>Black</b>"], ["Lid", "Hinged"]] },
  fell: { ld: product("Fell kettle", "39"), lists: [["Color", "White"], ["Make", "Fell"]] },
  moor: { ld: product("Moor kettle", "29"), lists: [["Colour", "White"]] },
  news: { ld: { "@type": "NewsArticle", headline: "Kettles are back" } },
  secret: { ld: product("Secret kettle", "1") }, hush: { ld: product("Hush kettle", "2") },
};
let root: HTMLDivElement;
const wasMode = mode.peek();
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const settle = (ms = 60) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"].cmp-choose, [role="dialog"].cmp');
const button = (label: string) => [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label);
const press = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); }); await settle(); };
const list = () => [...(dialog()?.querySelectorAll<HTMLElement>(".cmp-tabs > li") ?? [])].map((li) => [li.querySelector(".cmp-title")?.textContent, li.querySelector("input")?.checked]);
const table = () => [...(dialog()?.querySelectorAll("tr") ?? [])].map((tr) => [...tr.children].map((c) => (c.querySelector(".cmp-label, .cmp-name") ?? c.querySelector(".cmp-value") ?? c).textContent));
const said = () => dialog()?.querySelector('[role="status"]')?.textContent;
const load = (...ids: string[]) => { pages.value = { ...pages.peek(), ...Object.fromEntries(ids.map((id) => [id, { wvId: `wv-${id}`, loading: false, loadStart: 1, loadCompletion: 1 }])) }; };
const start = async (list: Tab[], activeId: string) => {
  await act(async () => { await dispatch({ type: "replace", state: { ...tabs.peek(), tabs: list, activeId } }); });
  await settle();
};
const openFromMenu = async () => {
  await press(document.querySelector<HTMLElement>('.br-bar button[aria-label="More"]'));
  const row = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === label);
  await press(row("More…"));
  const it = row("Compare pages…");
  if (it) await press(it);
  // The ticks come once the open pages were looked at.
  for (let i = 0; i < 40 && it && (!dialog() || said() === "Looking at your open pages…"); i++) await settle(30);
  return !!it;
};

beforeEach(async () => {
  await init();
  mode.value = "native";
  comparing.value = null; toasts.value = []; Object.assign(copied, { text: "", html: "" });
  ensurePage.mockReset(); evalIn.mockReset();
  evalIn.mockImplementation(async (id, script) => {
    const s = SAID[id], url = tabs.peek().tabs.find((t) => t.id === id)?.url;
    if (script.includes("ld+json") && script.includes("itemscope")) return s ? { url, title: id, h1: "", ld: s.ld ? [JSON.stringify(s.ld)] : [], micro: [], meta: {}, lists: s.lists ? [{ name: "", rows: s.lists }] : [] } : null;
    return script.includes("treegrid") ? { url, tables: [], more: 0 } : null;
  });
  await boot({ wipePrivate: false });
  pages.value = {};
  load("tarn", "fell", "moor", "news", "secret", "hush", "bot");
  root = document.createElement("div"); document.body.append(root);
  await act(() => { render(h(Main, {}), root); });
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); pages.value = {}; mode.value = wasMode; comparing.value = null; document.body.innerHTML = ""; });

const ALL = () => [tab("tarn", "Tarn"), tab("news", "News"), tab("fell", "Fell"), tab("bot", "Agent's", { agent: true }), tab("secret", "Secret", { private: true }), tab("moor", "Moor", { sleeping: true })];

it("opens from More… with the pages of the same kind ticked, and lines them up", async () => {
  await start(ALL(), "tarn");
  expect(await openFromMenu()).toBe(true);
  expect(list()).toEqual([["Tarn", true], ["News", false], ["Fell", true], ["Moor", undefined]]);
  expect(dialog()?.textContent).toContain("Private tabs are left out.");
  expect((document.activeElement as HTMLInputElement).type).toBe("checkbox");
  await press(button("Compare 2 pages"));
  expect(table()).toEqual([["Page", "Tarn kettle", "Fell kettle"], ["Price", "£49.50", "£39"], ["Brand", "Tarn", "Fell"], ["Availability", "In stock", "In stock"], ["Colour", "<b>Black</b>", "White"]]);
  expect(dialog()?.querySelector("td b")).toBeNull();
  expect(said()).toBe("3 rows differ between the pages.");
  expect(document.activeElement?.className).toBe("cmp-scroll");
  // Neither the agent's tab nor the private one was read.
  expect(evalIn.mock.calls.some(([id]) => id === "bot" || id === "secret" || id === "moor")).toBe(false);

  await press(must(dialog()).querySelector<HTMLElement>(".cmp-more button"));
  expect(table().at(-1)).toEqual(["Lid", "Hinged", "Not stated"]);
  const only = [...must(dialog()).querySelectorAll<HTMLInputElement>(".cmp-bar input")];
  await press(only[0]);
  expect(table().map((r) => r[0])).toEqual(["Page", "Price", "Brand", "Colour"]);
  expect(dialog()?.querySelector("td")?.title).toBe("From the data this page gives search engines.");
  await press(only[1]);
  expect([...must(dialog()).querySelectorAll(".cmp-from")].map((x) => x.textContent)).toContain("List on the page, as “Make”");

  await press(button("Copy for a spreadsheet"));
  expect(copied.text.split("\n").map((l) => l.split("\t")[0])).toEqual(["Fact", "Price", "Brand", "Colour", "Web address"]);
  expect(copied.html).toContain("&lt;b&gt;Black&lt;/b&gt;");
  expect(said()).toBe("Copied 3 rows for a spreadsheet. 2 rows not shown here were left out.");
  await press(button("Copy as text"));
  expect(copied.text).toContain("Price\n- Tarn kettle: £49.50\n- Fell kettle: £39");
});

it("opens a tab that is asleep without leaving the one in front, and adds it", async () => {
  await start(ALL(), "tarn");
  await openFromMenu();
  ensurePage.mockImplementation(async (t) => { load(t.id); });
  await press(button("Open Moor to compare"));
  await settle(120);
  expect(tabs.peek().activeId).toBe("tarn");
  expect(list().at(-1)).toEqual(["Moor", true]);
  await press(button("Compare 3 pages"));
  expect(table()[1]).toEqual(["Price", "£49.50", "£39", "£29"]);
});

it("opens the sleeping pages of the front one's group in one press", async () => {
  await start([tab("tarn", "Tarn", { group: "g" }), tab("fell", "Fell", { group: "g", sleeping: true }), tab("moor", "Moor", { group: "g", sleeping: true }), tab("news", "News", { sleeping: true })], "tarn");
  await openFromMenu();
  ensurePage.mockImplementation(async (t) => { load(t.id); });
  await press(button("Open the other 2 in this group to compare"));
  await settle(120);
  expect(list()).toEqual([["Tarn", true], ["Fell", true], ["Moor", true], ["News", undefined]]);
  expect(button("Open the other 2 in this group to compare")).toBeUndefined();
});

it("goes to a page, takes one out, and goes back to the ticks when only one is left", async () => {
  await start([tab("tarn", "Tarn"), tab("fell", "Fell"), tab("moor", "Moor")], "tarn");
  await openFromMenu();
  await press(button("Compare 3 pages"));
  await press(button("Take Tarn kettle out"));
  expect(table()[0]).toEqual(["Page", "Fell kettle", "Moor kettle"]);
  expect(said()).toBe("Tarn kettle was taken out.");
  // A tab that closes meanwhile leaves too.
  await act(async () => { await dispatch({ type: "close", id: "moor" } as never); });
  await settle();
  expect(list()).toEqual([["Tarn", false], ["Fell", true]]);
  expect(said()).toBe("1 page was closed and taken out.");
  expect(button("Compare")?.disabled).toBe(true);
  await press(must(dialog()).querySelector<HTMLInputElement>("input:not(:checked)"));
  await press(button("Compare 2 pages"));
  expect(table()[0]).toEqual(["Page", "Tarn kettle", "Fell kettle"]);
  await press(must(dialog()).querySelectorAll<HTMLElement>(".cmp-go")[1]);
  expect(dialog()).toBeNull();
  expect(tabs.peek().activeId).toBe("fell");
});

it("says so for a page it could not read, and reads it again", async () => {
  await start([tab("tarn", "Tarn"), tab("shut", "Shut")], "tarn");
  load("shut");
  await openFromMenu();
  await press(must(dialog()).querySelector<HTMLInputElement>("input:not(:checked)"));
  await press(button("Compare 2 pages"));
  expect(dialog()?.textContent).toContain("Mini couldn’t read this page.");
  expect(table()[1]?.[2]).toBe("Not read");
  SAID.shut = { ld: product("Shut kettle", "9") };
  await press(button("Read Shut again"));
  await settle();
  expect(table()[1]).toEqual(["Price", "£49.50", "£9"]);
  delete SAID.shut;
});

it("compares private tabs only with each other, and is not offered for one page alone", async () => {
  await start([...ALL(), tab("hush", "Hush", { private: true })], "secret");
  expect(await openFromMenu()).toBe(true);
  expect(list()).toEqual([["Secret", true], ["Hush", true]]);
  await press(button("Compare 2 pages"));
  expect(table()[1]).toEqual(["Price", "£1", "£2"]);
  expect(evalIn.mock.calls.every(([id]) => id === "secret" || id === "hush")).toBe(true);
  await press(button("Close"));
  await start([tab("tarn", "Tarn"), tab("secret", "Secret", { private: true })], "tarn");
  expect(await openFromMenu()).toBe(false);
  expect(dialog()).toBeNull();
});
