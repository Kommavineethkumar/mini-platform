// @vitest-environment happy-dom
// The summary as a person meets it in the app: one that says something to begin with, a figure pressed and its rows shown, the way
// back, groups within groups, an order by a heading, and the keyboard.
import { mkdirSync, writeFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", async (load) => ({ ...(await load<typeof import("@mini/sdk")>()), get mini() { return fx.host.mini; } }));
const { App } = await import("../src/App");
const { everyPlace, forgetPlaces } = await import("../src/api");

const host = new FakeHost();
fx.host = host;
const KINDS = ["Travel", "Food", "Rent", "Travel", "Software"], SHOPS = ["Rail", "Cafe", "Office", "Hotel", "Cloud"];
const SPENT = `Date,Category,Shop,Amount,Paid\n${Array.from({ length: 60 }, (_, i) => `2026-0${1 + (i % 5)}-${String(1 + (i % 27)).padStart(2, "0")},${i === 7 ? "" : KINDS[(i * 7) % 5 === 3 && i % 2 ? 1 : ((i * 7) >> 2) % 5]},${SHOPS[(i * 3) % 5]},$${(i * 37.35 + 12).toFixed(2)},${i % 3 ? "yes" : "no"}`).join("\n")}\n`;
let root: HTMLDivElement, width = 1100;
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const one = (sel: string) => document.querySelector<HTMLElement>(sel);
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const words = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.click(); }); await wait(); };
const named = (name: string) => all("button").find((b) => (b.getAttribute("aria-label") ?? words(b)).startsWith(name));
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await wait(); };
const desk = () => everyPlace()[0].desk;
const names = () => all("tbody .sum-lt").map((e) => words(e)), heads = () => all("thead tr:last-child th").map((e) => words(e));
const at = (r: number, c: number) => one(`[data-r="${r}"][data-c="${c}"]`);
const choose = async (label: string, option: string) => { await press(all(".mini-listbox").find((b) => words(b.parentElement).startsWith(label) || b.getAttribute("aria-label")?.startsWith(label))); await press(all('[role="option"]').find((o) => words(o).startsWith(option))); };

const open = async (csv: string, wide = 1100) => {
  width = wide;
  host.put("spent.csv", csv);
  host.params = { path: "spent.csv" };
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await wait(60);
  await act(async () => { desk().setLook("summary"); });
  await wait();
};
/** The markup, for whoever wants to look at it drawn (LOOK is a folder). */
const drawn = (name: string) => { const to = process.env.LOOK; if (to) { mkdirSync(to, { recursive: true }); writeFileSync(`${to}/${name}.body.html`, `<div id="app">${root.innerHTML}</div>${one("#mini-overlay-root")?.outerHTML ?? ""}`); } };
beforeEach(() => { Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width }); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); forgetPlaces(); host.files.clear(); host.kv.clear(); host.toasts = []; host.params = {}; });

describe("the summary", () => {
  it("starts with one that says something, and a figure pressed shows its rows, with a way back", async () => {
    await open(SPENT);
    expect(heads()).toEqual(["Category", "Jan 2026", "Feb 2026", "Mar 2026", "Apr 2026", "May 2026", "Total"]);
    expect(names()).toHaveLength(5);
    expect(one("table")?.getAttribute("role")).toBe("grid");
    expect(one("tbody th")?.getAttribute("scope")).toBe("row");
    drawn("wide");
    const row = names().indexOf("Food"), cell = at(row, 2) as HTMLElement, shown = words(cell);
    await press(cell);
    expect(desk().view()?.look.kind).toBe("table");
    const v = desk().view();
    expect(v?.rows.length).toBeGreaterThan(0);
    expect(v?.rows.every((r) => v.shown.text(r, 1) === "Food" && v.shown.text(r, 0).startsWith("2026-02"))).toBe(true);
    const sum = (v?.rows ?? []).reduce((n, r) => n + Math.round(Number(v?.shown.text(r, 3).slice(1)) * 100), 0);
    expect(shown.replace(/[$,]/g, "")).toBe((sum / 100).toFixed(2));
    expect(host.toasts.at(-1)).toMatchObject({ action: "Back to the summary" });
    await act(async () => { host.press(); });
    await wait();
    expect([desk().view()?.look.kind, desk().view()?.only.length]).toEqual(["summary", 0]);
  });
  it("puts groups within groups, closes them, orders by a heading, and goes by the keyboard", async () => {
    await open(SPENT);
    await press(named("Rows by"));
    await choose("Then by", "Shop");
    drawn("choices");
    await key("Escape");
    expect(one("table")?.getAttribute("role")).toBe("treegrid");
    await press(named("Shade"));
    drawn("two");
    const many = names().length;
    expect(many).toBeGreaterThan(5);
    await press(at(0, 0));
    expect(names().length).toBeLessThan(many);
    expect(one("tbody tr")?.getAttribute("aria-expanded")).toBe("false");
    await press(named("Close all groups"));
    expect(names()).toHaveLength(5);
    await press(at(-1, 0));
    expect(names()).toEqual(["Food", "Rent", "Software", "Travel", "No Category"]);
    await press(at(-1, 6));
    expect(words(one('th[aria-sort="descending"]'))).toBe("Total");
    await act(async () => { at(0, 1)?.focus(); });
    await key("ArrowRight"); await key("ArrowDown");
    expect([document.activeElement?.getAttribute("data-r"), document.activeElement?.getAttribute("data-c")]).toEqual(["1", "2"]);
    await key("End", { ctrlKey: true });
    expect([document.activeElement?.getAttribute("data-r"), document.activeElement?.getAttribute("data-c")]).toEqual(["5", "6"]);
    expect(words(one(".sum-say"))).toMatch(/^Everything: Amount added up is \$[\d,.]+, from 60 rows$/);
    // Kept with the sheet's place, columns by their names.
    expect(desk().view()?.look.sets.summary).toMatchObject({ rows: [{ col: "Category" }, { col: "Shop" }], across: { col: "Date", every: "month" }, shade: true, sort: { across: null, down: true } });
  });
  it("shows parts and several figures, and stands in a narrow view", async () => {
    await open(SPENT, 340);
    drawn("narrow");
    await press(named("Show"));
    await choose("Shown as", "Part of its column");
    await press(named("Add a figure"));
    drawn("figures");
    await key("Escape");
    expect(words(at(names().length, 1))).toBe("100%");
    expect(all("thead tr")).toHaveLength(2);
  });
  it("goes out as a file beside the table, as the rows on screen or as the summary, and never over another", async () => {
    await open(SPENT);
    await act(async () => { desk().setLook("table"); desk().setOnly([{ column: 1, is: "any", values: ["Food"] }]); desk().setSort({ column: 3, down: true }); });
    await press(named("More"));
    expect(all('[role="menuitem"]').length).toBeLessThanOrEqual(10);
    await press(all('[role="menuitem"]').find((b) => words(b).startsWith("Export or print")));
    expect(words(one(".out-says"))).toMatch(/^\d+ rows and 5 columns, in the order on screen\. \d+ rows are left out, as on screen\.$/);
    drawn("out");
    await press(all("label").find((l) => words(l).startsWith("CSV"))?.querySelector("input"));
    host.put("spent summary.csv", "mine");
    await press(all('[role="radio"], [role="tab"]').find((b) => words(b) === "Its summary"));
    await press(named("Save file")); await wait(60);
    expect(host.text("spent summary.csv")).toBe("mine");
    expect(host.text("spent summary 2.csv")).toMatch(/^Category,Jan 2026,/);
    expect(host.toasts.at(-1)).toMatchObject({ text: "Saved as spent summary 2.csv", action: "Open it" });
    expect(one('[role="dialog"]')).toBeNull();
  });
  it("goes on paper: the pages are shown first, and the same ones are printed", async () => {
    await open(SPENT);
    await press(named("More"));
    await press(all('[role="menuitem"]').find((b) => words(b).startsWith("Export or print")));
    await press(all("label").find((l) => words(l).startsWith("Print or PDF"))?.querySelector("input"));
    await wait(80);
    const paper = () => all(".out-page-in").map((e) => e.shadowRoot?.querySelector("section")?.outerHTML ?? "");
    expect(paper()[0]).toContain("spent summary");
    expect(paper()[0]).toMatch(/<h1>spent summary<\/h1>.*Page 1 of 1/s);
    drawn("print");
    await press(all('[role="radio"]').find((b) => words(b) === "The table")); await wait(80);
    await press(all('[role="radio"]').find((b) => words(b) === "Landscape")); await wait(80);
    const seen = paper(), printed: string[] = [];
    expect(seen.length).toBeGreaterThan(1);
    const was = window.print;
    window.print = () => { window.dispatchEvent(new Event("beforeprint")); printed.push(...[...(one(".tables-print")?.shadowRoot?.querySelectorAll("section") ?? [])].map((x) => x.outerHTML)); expect(document.title).toBe("spent"); window.dispatchEvent(new Event("afterprint")); };
    try { await press(named("Print…")); await wait(40); } finally { window.print = was; }
    expect(printed.slice(0, seen.length)).toEqual(seen);
    expect(one(".tables-print")).toBeNull();
  });
  it("has words for a table without rows", async () => {
    await open("Name,Amount\n");
    expect(words(one(".center"))).toContain("There are no rows to put together yet.");
  });
});
