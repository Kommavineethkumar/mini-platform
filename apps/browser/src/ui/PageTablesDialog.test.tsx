// "Get a table from this page", the panel: what it lists, what it hands over, and what it does when the page moves on.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { computed, signal } from "@preact/signals";

interface T { id: string; url: string; title?: string; private?: boolean; agent?: boolean }
const tabs = signal<{ tabs: T[]; activeId: string }>({ tabs: [], activeId: "a" });
const pages = signal<Record<string, Record<string, unknown>>>({});
const evalIn = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => vi.fn());
const saveBlob = vi.hoisted(() => vi.fn((_name: string, _data: string, _type: string) => true));
vi.mock("../state", () => ({ tabs, activeTab: computed(() => tabs.value.tabs.find((t) => t.id === tabs.value.activeId)) }));
vi.mock("../pages", () => ({ pages, evalIn }));
vi.mock("../live", () => ({ quietToast: toast }));
const send = vi.hoisted(() => vi.fn());
vi.mock("../mini", () => ({ mini: { context: { workspace: "personal" }, intents: { send } } }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../saveText", () => ({ saveBlob }));

const { PageTablesDialog } = await import("./PageTablesDialog");
const { canTakeTables, tablesTab } = await import("../pageTables");

const URL_A = "https://shop.example/prices";
const row = (cells: string[], head = 0) => ({ s: head ? 0 : 1, h: head, c: cells.map((c) => [c, 1, 1, head, 0]) });
const prices = { name: "Prices", own: 1, seen: 0, rows: [row(["Item", "Price", "Stock"], 1), ...Array.from({ length: 7 }, (_, i) => row([`Tea ${i}`, `-${i}.50`, i === 0 ? "=1+1" : "yes"]))] };
const hours = { name: "Hours", own: 1, seen: 900, rows: [row(["Day", "Open"], 1), row(["<b>Mon</b>", "9:00"])] };
const answer = (...tables: unknown[]) => ({ url: URL_A, tables, more: 0 });

let root: HTMLElement;
let copied: Record<string, string>;
const text = () => document.body.textContent ?? "";
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLButtonElement;
const press = (name: string) => act(async () => { button(name).click(); await Promise.resolve(); });
const tickOf = (name: string) => [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((b) => b.closest("label")?.textContent === name) as HTMLInputElement;
const flip = (el: HTMLInputElement) => act(async () => { el.click(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const open = async (id = "a") => { await act(async () => { tablesTab.value = id; render(h(PageTablesDialog, {}), root); }); await settle(); };

beforeEach(() => {
  tabs.value = { tabs: [{ id: "a", url: URL_A }, { id: "b", url: "https://other.example/" }], activeId: "a" };
  pages.value = { a: { wvId: "w1", loading: false, loadCompletion: 1 }, b: { wvId: "w2", loading: false } };
  evalIn.mockReset().mockResolvedValue(answer(prices, hours));
  toast.mockReset(); saveBlob.mockClear();
  root = document.createElement("div"); document.body.appendChild(root);
  copied = {};
  // The copy command, as a browser runs it: a "copy" event that the page may answer.
  document.execCommand = ((cmd: string) => {
    const e = new Event("copy", { cancelable: true }) as Event & { clipboardData?: unknown };
    e.clipboardData = { setData: (k: string, v: string) => { copied[k] = v; } };
    document.dispatchEvent(e);
    return cmd === "copy";
  }) as typeof document.execCommand;
});
afterEach(async () => { await act(async () => { tablesTab.value = null; render(null, root); }); root.remove(); document.body.innerHTML = ""; });

it("lists each table with its size and first rows, and opens on the one in sight with focus on it", async () => {
  await open();
  expect(text()).toContain("Mini found 2 tables. Choose one.");
  expect(text()).toContain("7 rows, 3 columns");
  const radios = [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
  expect(radios.map((r) => r.checked)).toEqual([false, true]);
  expect(document.activeElement).toBe(radios[1]);
  // Page text is text.
  expect(text()).toContain("<b>Mon</b>");
  expect(document.querySelector(".pt-preview b")).toBeNull();
});

it("copies the ticked columns for a spreadsheet as text and as cells", async () => {
  evalIn.mockResolvedValue(answer(prices));
  await open();
  expect(document.querySelector('input[type="radio"]')).toBeNull();
  await flip(tickOf("Price"));
  expect([...document.querySelectorAll(".pt-preview th")].map((x) => x.textContent)).toEqual(["Item", "Stock"]);
  await press("Copy for a spreadsheet");
  expect(copied["text/plain"]?.split("\n").slice(0, 3)).toEqual(["Item\tStock", "Tea 0\t'=1+1", "Tea 1\tyes"]);
  expect(copied["text/html"]).toContain("<th>Item</th><th>Stock</th>");
  expect(document.querySelector('[role="status"].pt-said')?.textContent).toBe("Copied 7 rows and 2 columns. Paste into a spreadsheet.");
  expect(document.querySelector("body > span")).toBeNull();
});

it("copies the text alone where the frame refuses both, and says when nothing could be copied", async () => {
  const writeText = vi.fn(async (_t: string) => {});
  const old = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  document.execCommand = () => false;
  try {
    await open();
    await press("Copy for a spreadsheet");
    expect(writeText).toHaveBeenCalledWith("Day\tOpen\n<b>Mon</b>\t9:00");
    writeText.mockRejectedValue(new Error("no"));
    await press("Copy as Markdown");
    expect(text()).toContain("Mini couldn't copy the table. Try again.");
  } finally { if (old) Object.defineProperty(navigator, "clipboard", old); else delete (navigator as { clipboard?: unknown }).clipboard; }
});

it("saves a CSV named after the table", async () => {
  evalIn.mockResolvedValue(answer(prices));
  await open();
  await press("Save as CSV");
  const [name, data, type] = saveBlob.mock.calls[0] ?? [];
  expect([name, type]).toEqual(["Prices.csv", "text/csv;charset=utf-8"]);
  expect(data?.startsWith("\ufeffItem,Price,Stock\r\nTea 0,-0.50,'=1+1\r\n")).toBe(true);
});

it("offers nothing to copy with every column unticked", async () => {
  await open();
  await flip(tickOf("Day")); await flip(tickOf("Open"));
  expect(text()).toContain("Tick at least one column.");
  expect(button("Copy for a spreadsheet").disabled).toBe(true);
});

it("takes the tables away when the page changes, and reads the new page only when asked", async () => {
  await open();
  await act(async () => { pages.value = { ...pages.value, a: { ...pages.value.a, loadCompletion: 2 } }; });
  expect(text()).toContain("This page has changed");
  expect(text()).not.toContain("Prices");
  expect(button("Copy for a spreadsheet")).toBeUndefined();
  expect(evalIn).toHaveBeenCalledTimes(1);
  evalIn.mockResolvedValue(answer(prices));
  await act(async () => { button("Read again").click(); await new Promise((r) => setTimeout(r, 5)); });
  expect(text()).toContain("Mini found one table.");
});

it("does not take an answer from another page than the one asked", async () => {
  evalIn.mockResolvedValue({ ...answer(prices), url: "https://shop.example/elsewhere" });
  await open();
  expect(text()).toContain("This page has changed");
  evalIn.mockImplementation(async () => { pages.value = { ...pages.value, a: { wvId: "w9", loading: false } }; return answer(prices); });
  await act(async () => { button("Read again").click(); await new Promise((r) => setTimeout(r, 5)); });
  expect(text()).toContain("This page has changed");
  expect(text()).not.toContain("Prices");
});

it("says when the page is closed, and closes when another tab comes to the front", async () => {
  await open();
  await act(async () => { tabs.value = { tabs: [{ id: "b", url: "https://other.example/" }], activeId: "b" }; });
  await settle();
  expect(text()).toContain("This page is closed");
  tabs.value = { tabs: [{ id: "a", url: URL_A }, { id: "b", url: "https://other.example/" }], activeId: "a" };
  await act(async () => { tablesTab.value = null; });
  await open();
  await act(async () => { tabs.value = { ...tabs.value, activeId: "b" }; });
  expect(tablesTab.value).toBeNull();
  expect(toast).toHaveBeenCalledWith("The tables were closed because another tab is in front.");
});

it("says plainly when there is no table, the page can't be read, or it is still loading", async () => {
  evalIn.mockResolvedValue(answer());
  await open();
  expect(text()).toContain("No tables on this page");
  evalIn.mockRejectedValue(new Error("boom"));
  await act(async () => { button("Look again").click(); await new Promise((r) => setTimeout(r, 5)); });
  expect(text()).toContain("Mini couldn't read this page");
  expect(text()).not.toContain("boom");
  pages.value = { ...pages.value, a: { wvId: "w1", loading: true } };
  evalIn.mockClear();
  await act(async () => { button("Try again").click(); await new Promise((r) => setTimeout(r, 5)); });
  expect(text()).toContain("This page is still loading");
  expect(evalIn).not.toHaveBeenCalled();
});

it("does not read a tab that an agent took over", async () => {
  tabs.value = { ...tabs.value, tabs: tabs.value.tabs.map((t) => ({ ...t, agent: true })) };
  await open();
  expect(evalIn).not.toHaveBeenCalled();
  expect(text()).toContain("Mini couldn't read this page");
});

it("is offered on web pages the person has open, private ones too, and never in an agent's tab", () => {
  const page = { loading: false, wvId: "w1" };
  expect(canTakeTables({ url: URL_A }, page, undefined)).toBe(true);
  expect(canTakeTables({ url: URL_A, private: true } as { url: string; agent?: boolean }, page, undefined)).toBe(true);
  expect(canTakeTables({ url: URL_A, agent: true }, page, undefined)).toBe(false);
  expect(canTakeTables({ url: "mini://newtab" }, page, undefined)).toBe(false);
  expect(canTakeTables({ url: URL_A }, { loading: false, failed: "no" }, undefined)).toBe(false);
  expect(canTakeTables({ url: URL_A }, page, { features: { page: { evalReturnsValues: false } } } as never)).toBe(false);
  expect(canTakeTables(null, undefined, undefined)).toBe(false);
});

it("Try again keeps the keyboard in the panel while it reads, and on the next button there is", async () => {
  let answered = (_v: unknown) => {};
  evalIn.mockReset().mockRejectedValue(new Error("no"));
  await open();
  expect(text()).toContain("Mini couldn't read this page");
  const again = button("Try again");
  again.focus();
  evalIn.mockImplementation(() => new Promise((done) => { answered = done; }));
  await press("Try again");
  expect(text()).toContain("Reading the tables on this page");
  expect(document.activeElement?.closest('[role="dialog"]')).not.toBeNull();
  await act(async () => { answered(answer()); });
  await settle();
  expect(document.activeElement).toBe(button("Look again"));
});

it("hands the ticked columns to Tables with where they were read, and closes", async () => {
  tabs.value = { ...tabs.value, tabs: [{ id: "a", url: `${URL_A}?token=1#x`, title: "Tea shop" }] };
  evalIn.mockResolvedValue({ ...answer(prices), url: `${URL_A}?token=1` });
  send.mockReset().mockResolvedValue({ ok: true, handler: "x", status: "opened" });
  await open();
  await flip(tickOf("Price"));
  await press("Open in Tables"); await settle();
  const { intent, data } = send.mock.calls[0]?.[0] ?? {};
  expect([intent, data.name, data.columns, data.rows[0]]).toEqual(["open.table", "Prices", ["Item", "Stock"], ["Tea 0", "=1+1"]]);
  expect(data.source).toEqual({ url: URL_A, title: "Tea shop", at: expect.any(Number) });
  expect(tablesTab.value).toBeNull();
});

it("says to add Tables when it is not here, says when a table is too big, and offers it nowhere in a private tab", async () => {
  send.mockReset().mockResolvedValue({ ok: false, handler: null, status: "none" });
  evalIn.mockResolvedValue(answer(prices));
  await open();
  await press("Open in Tables"); await settle();
  expect(text()).toContain("Add Tables from the Library");
  const { handedTable } = await import("../openInTables");
  const rows = Array.from({ length: 2000 }, () => ["\u20ac".repeat(600)]), big = { name: "Big", columns: ["a"], header: true, rows, numeric: [false], cut: { rows: true, cols: false, cells: false }, seen: 0 };
  expect(handedTable(big, big, { url: URL_A, title: "" }, 1)).toBeNull();
  expect(handedTable({ ...big, rows: rows.slice(0, 9) }, { ...big, rows: rows.slice(0, 9) }, { url: URL_A, title: "" }, 1)?.source.part).toBe(true);
  await act(async () => { tablesTab.value = null; render(null, root); });
  tabs.value = { ...tabs.value, tabs: [{ id: "a", url: URL_A, private: true }] };
  await open();
  expect(button("Save as CSV")).toBeTruthy();
  expect(button("Open in Tables")).toBeUndefined();
});
