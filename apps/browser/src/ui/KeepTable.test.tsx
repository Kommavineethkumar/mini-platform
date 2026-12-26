// "Keep it up to date in Tables": the tick in "Get a table from this page", what is asked of the worker and what each answer comes to, and
// the panel of a table that is kept (WatchTable.tsx).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { computed, signal } from "@preact/signals";
import type { ShownWatch } from "../watch/worker";

const PAGE = "https://shop.example/prices";
const tabs = signal({ tabs: [{ id: "a", url: PAGE, title: "The tea shop" }], activeId: "a" });
const { evalIn, toast, openView, openTab } = vi.hoisted(() => ({ evalIn: vi.fn(), toast: vi.fn(), openView: vi.fn(), openTab: vi.fn() }));
let sent: { action: string; input: unknown }[] = [], answers: Record<string, (i: unknown) => unknown> = {}, look: (() => void) | undefined;
vi.mock("../state", () => ({ tabs, activeTab: computed(() => tabs.value.tabs.find((t) => t.id === tabs.value.activeId)) }));
vi.mock("../pages", () => ({ pages: signal({ a: { wvId: "w1", loading: false, loadCompletion: 1 } }), evalIn }));
vi.mock("../live", () => ({ quietToast: toast }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {}, activate: vi.fn(), openTab, openToolTab: vi.fn() }));
vi.mock("../mini", () => ({ standalone: true, mini: {
  app: { id: "dev.mini.browser" }, context: { workspace: "personal" }, settings: {}, intents: { send: vi.fn() }, ui: { openView, toastError: vi.fn() }, notify: { dnd: async () => ({}) },
  activeInterval: (fn: () => void) => { look = fn; return () => { look = undefined; }; },
  cap: async (c: string, op: string, a: any) => (c === "storage.kv" && op === "get" ? { value: kv[a.key] } : c === "storage.kv" && op === "compareExchangeMany" ? (Object.assign(kv, a.entries), { swapped: true }) : {}),
  call: async (action: string, input: unknown) => { sent.push({ action, input }); return answers[action]?.(input) ?? {}; },
} }));
let kv: Record<string, unknown> = {};

const { PageTablesDialog } = await import("./PageTablesDialog");
const { saidWords, WatchTable } = await import("./WatchTable");
const { tablesTab } = await import("../pageTables");
const { tableAsk, watched } = await import("../watchPages");

const row = (cells: string[], head = 0) => ({ s: head ? 0 : 1, h: head, c: cells.map((c) => [c, 1, 1, head, 0]) });
const table = { name: "Prices", own: 1, seen: 9, rows: [row(["Item", "Price", "Stock"], 1), row(["Tea", "3.50", "yes"]), row(["Cake", "4.00", "no"])] };
let root: HTMLElement;
const text = () => document.body.textContent ?? "";
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name) as HTMLButtonElement;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const press = async (name: string) => { await act(async () => { button(name).click(); }); await settle(); };
const tick = async (label: string) => { await act(async () => { ([...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((b) => b.closest("label")?.textContent?.startsWith(label)) as HTMLInputElement).click(); }); };
const open = async () => { await act(async () => { tablesTab.value = "a"; render(h(PageTablesDialog, {}), root); }); await settle(); };
const KEEP = "Keep it up to date in Tables", keeps = () => sent.filter((s) => s.action === "browser.table.keep.v1").map((s) => s.input);
beforeEach(() => {
  sent = []; kv = {}; toast.mockReset(); openView.mockReset(); openTab.mockReset(); look = undefined;
  answers = { "tables.files.v1": () => ({ files: [] }), "browser.table.keep.v1": () => ({ path: "Prices.csv", key: ["Item"] }), "browser.watch.list.v1": () => ({ watches: watched.peek() }) };
  watched.value = [];
  evalIn.mockReset().mockResolvedValue({ url: PAGE, tables: [table], more: 0 });
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(async () => { await act(async () => { tablesTab.value = null; tableAsk.value = null; render(null, root); }); root.remove(); document.body.innerHTML = ""; });

it("turns the panel into one press: the ticked columns, the page and how often", async () => {
  await open();
  expect(button("Make the table")).toBeUndefined();
  await tick("Stock"); await tick(KEEP);
  expect(button("Copy for a spreadsheet")).toBeUndefined();
  const pace = document.querySelector<HTMLSelectElement>("select") as HTMLSelectElement;
  expect(pace.value).toBe("1440");
  await act(async () => { pace.value = "60"; pace.dispatchEvent(new Event("change", { bubbles: true })); });
  await press("Make the table");
  expect(keeps()).toEqual([{ url: PAGE, title: "The tea shop", tabId: "a", take: [0, 1], every: "60m", table: { name: "Prices", columns: ["Item", "Price", "Stock"], header: true, at: 0, rows: 2, says: [["Tea", "3.50", "yes"], ["Cake", "4.00", "no"]] } }]);
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.tables", view: "main", params: { path: "Prices.csv" } });
  expect([tablesTab.value, toast.mock.calls]).toEqual([null, []]);
});

it("says why it could not be set up, and lets the person try something else", async () => {
  answers["browser.table.keep.v1"] = () => ({ path: "", words: "Mini opens the page by itself, without your sign-in, and this table isn’t there then." });
  await open(); await tick(KEEP); await press("Make the table");
  expect(document.querySelector(".pt-said")?.textContent).toContain("without your sign-in");
  expect(openView).not.toHaveBeenCalled();
  await tick(KEEP);
  expect(button("Open in Tables")).toBeTruthy();
  answers["browser.table.keep.v1"] = () => { throw Object.assign(new Error("Mini never keeps pages from this site, so it cannot watch them."), { code: "forbidden" }); };
  await tick(KEEP); await press("Make the table");
  expect(text()).toContain("Mini never keeps pages from this site");
});

it("asks for a folder before it looks at the page, and goes on by itself when there is one", async () => {
  answers["tables.files.v1"] = () => ({ files: [], why: "noFolder" });
  await open(); await tick(KEEP); await press("Make the table");
  expect(keeps()).toEqual([]);
  expect(look).toBeUndefined();
  await press("Set up a folder");
  expect(openView.mock.calls[0]?.[0]).toMatchObject({ view: "settings", params: { focus: "folder" } });
  await act(async () => { look?.(); }); await settle();
  expect(keeps()).toEqual([]);
  answers["tables.files.v1"] = () => ({ files: [] });
  await act(async () => { look?.(); }); await settle();
  expect(keeps()).toHaveLength(1);
  expect(tablesTab.value).toBeNull();
});

it("says that the site shows the person something else, and is not offered in a private tab or on a page of their own network", async () => {
  answers["browser.table.keep.v1"] = () => ({ path: "Prices.csv", differs: true });
  await open(); await tick(KEEP); await press("Make the table");
  expect(toast.mock.calls[0]?.[0]).toContain("without your sign-in");
  await act(async () => { tablesTab.value = null; render(null, root); });
  tabs.value = { tabs: [{ id: "a", url: "http://192.168.1.4/x", title: "Router" }], activeId: "a" };
  evalIn.mockResolvedValue({ url: "http://192.168.1.4/x", tables: [table], more: 0 });
  await open();
  expect(text()).toContain("Mini found one table.");
  expect(text()).not.toContain(KEEP);
  tabs.value = { tabs: [{ id: "a", url: PAGE, title: "The tea shop" }], activeId: "a" };
});

const NOW = Date.now();
const kept = (file: object = {}): ShownWatch => ({ id: "w_tea1", url: PAGE, title: "The tea shop", ask: "", rule: { kind: "change" }, every: 1440, once: false, tell: "summary", allowModel: false, owner: { kind: "person" }, status: "on", createdAt: 1, updatedAt: 1, until: NOW + 9e9, nextAt: 1, fails: 0, matches: 0, means: "", when: "every day", checkedSays: "Checked 5 min ago", table: { name: "Prices", columns: ["Item", "Price", "Stock"], header: true, at: 0, rows: 2, says: [] }, file: { v: 1, path: "shop/Prices.csv", key: ["Item"], since: 1, zone: "UTC", at: NOW, ...file } }) as unknown as ShownWatch;
const panel = async (w: ShownWatch) => { await act(async () => { watched.value = [w]; tableAsk.value = w.id; render(h(WatchTable, {}), root); }); };

it("shows the file of a table that is kept already", async () => {
  watched.value = [kept()];
  await open();
  expect(text()).toContain("Prices.csv in Tables follows this table.");
  expect(text()).not.toContain(KEEP);
  await press("Open");
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.tables", view: "main", params: { path: "shop/Prices.csv" } });
});

it("has a panel with what changed last, how often, and a way to stop", async () => {
  await panel(kept({ changedAt: NOW, said: { changed: 2, added: 1, gone: 0, back: 0, kept: 1 } }));
  expect(text()).toMatch(/Changed today at .*: 2 rows changed, 1 new, 1 cell left as you wrote it\./);
  expect(text()).toContain("Rows go by“Item”. A row with another one is a new row.");
  const pace = document.querySelector<HTMLSelectElement>("select") as HTMLSelectElement;
  await act(async () => { pace.value = "10080"; pace.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
  expect(sent.find((s) => s.action === "browser.watch.edit.v1")?.input).toEqual({ id: "w_tea1", every: "10080m" });
  answers["browser.watch.remove.v1"] = () => ({ removed: true });
  await press("Stop");
  expect(toast.mock.calls.at(-1)?.[0]).toBe("Prices.csv stays as it is now.");
  expect(tableAsk.value).toBeNull();
});

it("says why it is paused, and goes on when the person says that the page is right", async () => {
  const held = { words: "The table on the page has no column “Price” any more. It has “Cost” now.", wait: false, anyway: true, since: 1 };
  kv["browser.watch.table.w_tea1"] = kept({ held }).file;
  await panel(kept({ held }));
  expect(text()).toContain("Paused. The table on the page has no column “Price” any more. It has “Cost” now.");
  await press("Open the page");
  expect(openTab).not.toHaveBeenCalled(); // it is open: that tab comes to the front
  await panel(kept({ held }));
  answers["tables.page.update.v1"] = () => ({ path: "shop/Prices.csv", at: "2026-12-24 16:58", changed: 1, added: 0, gone: 0, back: 0, kept: 0 });
  await press("Go on with the page as it is now");
  expect(sent.find((s) => s.action === "tables.page.update.v1")?.input).toEqual({ id: "w_tea1", anyway: true });
  expect(kv["browser.watch.table.w_tea1"]).toMatchObject({ said: { changed: 1 } });
  expect(kv["browser.watch.table.w_tea1"]).not.toHaveProperty("held");
});

it("lets the person show where a file is that was renamed, and says when it is another one", async () => {
  const held = { words: "Prices.csv is not where it was. It may have been moved, renamed or deleted.", wait: false, lost: true, since: 1 };
  kv["browser.watch.table.w_tea1"] = kept({ held }).file;
  answers["tables.files.v1"] = () => ({ files: [{ path: "Teas.csv", name: "Teas.csv", folder: "" }, { path: "May/Tea prices.csv", name: "Tea prices.csv", folder: "May" }] });
  answers["tables.page.update.v1"] = (i) => ((i as { file: string }).file === "Teas.csv" ? { path: "", why: "file", words: "Teas.csv does not hold the rows of this table." } : { path: "May/Tea prices.csv", at: "2026-12-24 16:58", changed: 1, added: 0, gone: 0, back: 0, kept: 0 });
  await panel(kept({ held }));
  const pick = async (name: string) => { await press("Choose the file…"); await act(async () => { ([...document.querySelectorAll(".wl-row")].find((b) => b.textContent?.startsWith(name)) as HTMLButtonElement).click(); }); await settle(); };
  await pick("Teas.csv");
  expect(document.querySelector('.wt-held [role="alert"]')?.textContent).toBe("Teas.csv does not hold the rows of this table.");
  expect(kv["browser.watch.table.w_tea1"]).toMatchObject({ path: "shop/Prices.csv", held: { lost: true } });
  await pick("Tea prices.csv");
  expect(sent.filter((s) => s.action === "tables.page.update.v1").at(-1)?.input).toEqual({ id: "w_tea1", file: "May/Tea prices.csv" });
  expect(kv["browser.watch.table.w_tea1"]).toMatchObject({ path: "May/Tea prices.csv" });
  expect(kv["browser.watch.table.w_tea1"]).not.toHaveProperty("held");
  expect(toast.mock.calls.at(-1)?.[0]).toBe("“The tea shop” goes on in Tea prices.csv.");
});

it("puts what changed in words", () => {
  expect(saidWords({}, NOW)).toBe("Nothing has changed on the page yet.");
  expect(saidWords({ changedAt: NOW, said: { changed: 1, added: 0, gone: 2, back: 1, kept: 0 } }, NOW)).toMatch(/: 1 row changed, 2 not on the page any more, 1 back\.$/);
});
