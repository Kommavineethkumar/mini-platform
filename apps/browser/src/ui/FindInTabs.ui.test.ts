import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { openMenuGroup } from "../test-support/moreMenu";
import type { Tab } from "../core/types";

const findIn = vi.hoisted(() => vi.fn(async (_id: string, text: string) => ({ found: !!text, count: text ? 5 : 0 })));
const evalIn = vi.hoisted(() => vi.fn(async (_id: string, _script: string): Promise<unknown> => null));
vi.mock("../pages", async (orig) => ({ ...(await orig<typeof import("../pages")>()), startPageEffects: () => [], findIn, evalIn }));
vi.mock("../state", async (orig) => ({ ...(await orig<typeof import("../state")>()), refreshTabs: async () => {} }));

import { Main } from "./Main";
import { ready as init } from "../mini";
import { mode, pages } from "../pages";
import { boot, dispatch, tabs } from "../state";
import { toasts } from "../live";
import { findTabs } from "../findInTabs";

const tab = (id: string, title: string, extra: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/page`, title, pinned: false, private: false, agent: false, lastActive: 1, ...extra });
const PAGES: Record<string, string> = {
  rent: "Renting guide\nThe deposit is held by the scheme until you leave.\nAsk for the deposit in writing.",
  bank: "Bank rates\nNothing to see on this page.",
  law: "<b>Deposit</b> rules say a landlord has ten days to return the deposit.",
  secret: "deposit deposit deposit",
};
let root: HTMLDivElement;
const wasMode = mode.peek();
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const settle = (ms = 180) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"].fit');
const field = () => must(dialog()?.querySelector<HTMLInputElement>('input[role="combobox"]'));
const bar = () => root.querySelector<HTMLInputElement>('input[aria-label="Find in page"]');
const rows = () => [...(dialog()?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
const chosen = () => rows().filter((r) => r.getAttribute("aria-selected") === "true");
const key = (el: EventTarget, k: string, more: KeyboardEventInit = {}) => act(async () => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more });
  Object.defineProperty(e, "getModifierState", { value: () => false }); // the test DOM answers yes to AltGraph for any Alt
  el.dispatchEvent(e);
});
const type = async (el: HTMLInputElement, text: string) => { await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); await settle(30); };
const openByKey = () => key(window, "ƒ", { code: "KeyF", ctrlKey: true, altKey: true });

beforeEach(async () => {
  await init();
  mode.value = "native";
  findIn.mockClear(); evalIn.mockClear(); toasts.value = [];
  evalIn.mockImplementation(async (id, script) => (script.includes("Frame: ") ? { text: PAGES[id] ?? "" } : null));
  await boot({ wipePrivate: false });
  await dispatch({ type: "replace", state: { ...tabs.peek(), tabs: [tab("rent", "Renting guide"), tab("bank", "Bank rates"), tab("law", "Deposit rules"), tab("secret", "Secret", { private: true }), tab("nap", "Asleep", { sleeping: true })], activeId: "bank" } });
  pages.value = Object.fromEntries(["rent", "bank", "law", "secret"].map((id) => [id, { wvId: `wv-${id}`, loading: false, loadStart: 1, loadCompletion: 1 }]));
  root = document.createElement("div"); document.body.append(root);
  await act(() => { render(h(Main, {}), root); });
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); pages.value = {}; mode.value = wasMode; });

it("from the find bar: carries the word, lists each tab that has it, and goes to the pressed match with the find bar open on it", async () => {
  await key(window, "f", { ctrlKey: true });
  await type(must(bar()), "deposit");
  await act(() => { must([...root.querySelectorAll("button")].find((b) => b.textContent === "In all tabs")).click(); });
  await settle(); await settle(30);
  expect(field().value).toBe("deposit");
  expect(document.activeElement).toBe(field());
  expect(must(dialog()).querySelector(".fit-line")?.textContent).toBe("Found in 2 of 3 tabs.");
  const groups = [...must(dialog()).querySelectorAll('[role="group"]')];
  expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual(["Renting guide", "Deposit rules"]);
  expect(groups.map((g) => g.querySelector(".fit-meta")?.textContent)).toEqual(["rent.example · 2 matches", "law.example · 2 matches"]);
  expect([...must(groups[1]).querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["Deposit", "deposit"]);
  // Page text is words, never markup.
  expect(must(groups[1]).textContent).toContain("<b>Deposit</b>");
  expect(groups[1]?.querySelector("b")).toBeNull();
  expect(must(dialog()).textContent).toContain("1 tab was not searched, only its title, because it is asleep or not loaded yet.");
  expect(must(dialog()).textContent).toContain("Private tabs are never searched.");
  expect(must(dialog()).textContent).not.toContain("Secret");
  expect(evalIn.mock.calls.some(([id]) => id === "secret" || id === "nap")).toBe(false);

  findIn.mockClear();
  // The second passage of the first tab is its second match.
  await act(() => { must(rows()[1]).click(); });
  await settle();
  expect(dialog()).toBeNull();
  expect(tabs.peek().activeId).toBe("rent");
  expect(bar()?.value).toBe("deposit");
  expect(document.activeElement).toBe(bar());
  expect(findIn.mock.calls.filter(([id]) => id === "rent").map((c) => c[1])).toEqual(["", "deposit", "deposit"]);
  expect(root.querySelector(".find-count")?.textContent).toBe("2 of 5");
});

it("retires painted passages at an observed same-address reload and keeps another tab's result", async () => {
  await openByKey();
  await type(field(), "deposit");
  expect(rows()).toHaveLength(3);
  const old = must(rows()[0]);
  await act(() => { pages.value = { ...pages.peek(), rent: { ...pages.peek().rent, loadCompletion: 2 } }; });
  await settle();
  expect(rows()).toHaveLength(1);
  expect(rows()[0]?.getAttribute("aria-label")).toContain("Deposit rules");
  expect(dialog()?.textContent).not.toContain("Renting guide");
  await act(() => { old.click(); });
  expect(dialog()).not.toBeNull();
  expect(tabs.peek().activeId).toBe("bank");
  await key(field(), "Enter");
  await settle();
  expect(dialog()).toBeNull();
  expect(tabs.peek().activeId).toBe("law");
});

it("a sleeping title that became private cannot stay listed or be opened from its old row", async () => {
  await openByKey();
  await type(field(), "asleep");
  expect(rows()).toHaveLength(1);
  const old = must(rows()[0]);
  await act(() => { tabs.value = { ...tabs.peek(), tabs: tabs.peek().tabs.map((t) => t.id === "nap" ? { ...t, private: true } : t) }; });
  await settle();
  expect(rows()).toHaveLength(0);
  await act(() => { old.click(); });
  expect(dialog()).not.toBeNull();
  expect(tabs.peek().activeId).toBe("bank");
  expect(evalIn.mock.calls.some(([id]) => id === "nap")).toBe(false);
});

it("works from the keyboard: the shortcut opens it, arrows choose, Enter goes, and the choice wraps", async () => {
  await openByKey();
  expect(field().value).toBe("");
  expect(evalIn.mock.calls.some(([, s]) => s.includes("Frame: "))).toBe(false); // no word yet, so no page is read
  await type(field(), "deposit");
  expect(rows()).toHaveLength(3);
  expect(chosen()).toEqual([rows()[0]]);
  expect(field().getAttribute("aria-activedescendant")).toBe(rows()[0]?.id);
  await key(field(), "PageDown");
  expect(chosen()).toEqual([rows()[2]]);
  await key(field(), "ArrowDown");
  expect(chosen()).toEqual([rows()[0]]);
  await key(field(), "ArrowUp");
  expect(chosen()).toEqual([rows()[2]]);
  await key(field(), "Enter");
  await settle();
  expect(tabs.peek().activeId).toBe("law");
  expect(bar()?.value).toBe("deposit");
});

it("a tab that is asleep is found by its title only, and its find bar waits for the page it loads when pressed", async () => {
  await openByKey();
  await type(field(), "asleep");
  expect(must(dialog()).querySelector(".fit-line")?.textContent).toBe("Not found in the 3 tabs searched. 1 tab not loaded now has it in the title or address.");
  expect(rows().map((r) => r.querySelector(".fit-meta")?.textContent)).toEqual(["Not loaded"]);
  await key(field(), "Enter");
  await settle();
  expect(tabs.peek().activeId).toBe("nap");
  expect(bar()).toBeNull();
  await act(() => { pages.value = { ...pages.peek(), nap: { wvId: "wv-nap", loading: true, loadStart: 2 } }; });
  expect(bar()).toBeNull();
  await act(() => { pages.value = { ...pages.peek(), nap: { wvId: "wv-nap", loading: false, loadStart: 2, loadCompletion: 1 } }; });
  await settle();
  expect(bar()?.value).toBe("asleep");
  expect(findIn.mock.calls.filter(([id]) => id === "nap").map((c) => c[1])).toEqual(["", "asleep"]);
});

it("a match in the tab in front opens its find bar without switching", async () => {
  tabs.value = { ...tabs.peek(), activeId: "law" };
  await settle(20);
  await openByKey();
  await type(field(), "landlord");
  expect(rows()[0]?.textContent).toContain("This tab");
  await key(field(), "Enter");
  await settle();
  expect(tabs.peek().activeId).toBe("law");
  expect(bar()?.value).toBe("landlord");
  expect(document.activeElement).toBe(bar());
});

it("Escape goes back to where the person was, with the find bar still open", async () => {
  await key(window, "f", { ctrlKey: true });
  await type(must(bar()), "deposit");
  bar()?.focus();
  await openByKey();
  await settle(); await settle(30);
  await key(field(), "Escape");
  await settle();
  expect(dialog()).toBeNull();
  expect(findTabs.peek()).toBeNull();
  expect(tabs.peek().activeId).toBe("bank");
  expect(bar()?.value).toBe("deposit");
  expect(document.activeElement).toBe(bar());
});

it("says so when no tab has the word, when it is too short, and when the pressed tab has closed", async () => {
  await openByKey();
  await type(field(), "d");
  expect(must(dialog()).querySelector(".fit-line")?.textContent).toBe("Type at least 2 letters.");
  await type(field(), "zebra");
  expect(must(dialog()).querySelector(".fit-line")?.textContent).toBe("Not found in the 3 tabs searched.");
  await key(field(), "Enter");
  expect(dialog()).not.toBeNull();
  await type(field(), "deposit");
  const row = must(rows()[0]);
  await act(() => { tabs.value = { ...tabs.peek(), tabs: tabs.peek().tabs.filter((t) => t.id !== "rent") }; row.click(); });
  await settle();
  expect(toasts.value.map((t) => t.text)).toContain("That tab was closed.");
  expect(tabs.peek().activeId).toBe("bank");
});

it("is in the More menu, and in the web preview says plainly that other sites' pages cannot be read", async () => {
  mode.value = "iframe"; pages.value = {};
  evalIn.mockRejectedValue(Object.assign(new Error("another site"), { code: "unsupported_role" }));
  await act(() => { must(root.querySelector<HTMLButtonElement>('button[aria-label="More"]')).click(); });
  const item = (name: string) => must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.startsWith(name)));
  await act(() => { item("More…").click(); });
  await openMenuGroup("All your tabs");
  await act(() => { item("Find in all tabs…").click(); });
  await type(field(), "deposit");
  expect(must(dialog()).textContent).toContain("This web preview can't read other sites' pages, so 3 tabs were not searched.");
  expect(rows()).toHaveLength(0);
});
