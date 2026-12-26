// @vitest-environment happy-dom
// The cards as a person meets them in the app, and where they stand: beside each other, under headings, moved, and 200,000 of them.
import { writeFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeHost } from "./host";
import { across, heightOf, near, planOf, scrollFor, spotOf, step } from "../src/views/cards/layout";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", async (load) => ({ ...(await load<typeof import("@mini/sdk")>()), get mini() { return fx.host.mini; } }));
const { App } = await import("../src/App");
const { everyPlace, forgetPlaces } = await import("../src/api");

const host = new FakeHost();
fx.host = host;
const PLAN = `Product,Status,Kind,Price,Stock
Oak table,In stock,Furniture,$420.00,4
Desk lamp,Sold out,Light,$39.90,0
Reading chair,In stock,Furniture,$310.50,2
Floor lamp,On order,Light,$129.00,
Pine shelf with room for forty books and a drawer,In stock,Furniture,$88.10,11
Wool rug,Sold out,Textile,$199.00,0
Linen curtain,In stock,Textile,$64.00,23
`;
let root: HTMLDivElement, files = 0;
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const one = (sel: string) => document.querySelector<HTMLElement>(sel);
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const words = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.click(); }); await wait(); };
const named = (name: string) => all("button").find((b) => (b.getAttribute("aria-label") ?? words(b)) === name || words(b) === name);
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await wait(); };
const desk = () => everyPlace()[0].desk;
const cell = (row: number, col = 1) => desk().view()?.shown.text(row, col);
const card = (row: number) => one(`[data-row="${row}"]`);
const at = () => Number(document.activeElement?.getAttribute("data-row") ?? -1);
const look = (name: string) => { if (process.env.LOOK_AT) writeFileSync(`${process.env.LOOK_AT}/${name}.body.html`, root.innerHTML + (document.getElementById("mini-overlay-root")?.innerHTML ?? "")); };

const open = async (csv: string, choices?: Record<string, unknown>) => {
  const name = `goods${++files}.csv`;
  host.put(name, csv);
  host.params = { path: name };
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await wait(60);
  for (let i = 0; i < 200 && desk().front?.status !== "ready"; i++) await wait(50);
  await act(async () => { if (choices) desk().setChoices("cards", choices); desk().setLook("cards"); });
  await wait();
};
beforeEach(() => { for (const [k, v] of [["clientWidth", 1200], ["clientHeight", 600]] as const) Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get: () => v }); });
afterEach(async () => { if (!files) return; await act(async () => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); forgetPlaces(); host.files.clear(); host.kv.clear(); host.toasts = []; host.params = {}; });

describe("where the cards stand", () => {
  const n = (k: number, from = 0) => Array.from({ length: k }, (_, i) => from + i);
  it("counts lines, finds what is near, and goes from card to card over headings", () => {
    const p = planOf([{ rows: n(7) }, { rows: [] }, { rows: n(100, 7), shut: true }, { rows: n(5, 107) }], 3, 100, 40);
    expect(p.blocks.map((b) => [b.top, b.height])).toEqual([[0, 340], [340, 40], [380, 40], [420, 240]]);
    expect(near(p, p.blocks[0], 0, 100, 0)).toEqual([0, 1]);
    expect(near(p, p.blocks[3], 0, 100, 0)).toEqual([0, 0]);
    expect([spotOf(p, 109), spotOf(p, 50)]).toEqual([{ block: 3, at: 2 }, null]);
    expect(step(p, { block: 0, at: 6 }, 1, 0)).toEqual({ block: 3, at: 0 });
    expect(step(p, { block: 0, at: 5 }, 0, 1)).toEqual({ block: 0, at: 6 });
    expect(step(p, { block: 0, at: 6 }, 0, 1)).toEqual({ block: 3, at: 0 });
    expect(step(p, { block: 3, at: 1 }, 0, -1)).toEqual({ block: 0, at: 6 });
    expect([step(p, { block: 3, at: 4 }, 1, 0), step(p, { block: 0, at: 0 }, 0, -1)]).toEqual([null, null]);
    expect([scrollFor(p, { block: 3, at: 4 }, 0, 300, 40), scrollFor(p, { block: 0, at: 1 }, 200, 300, 40), scrollFor(p, { block: 0, at: 1 }, 0, 300, 40)]).toEqual([360, 0, null]);
  });
  it("is quick with 200,000 rows, and never narrower than one card", () => {
    const from = performance.now(), p = planOf([{ rows: n(200_000) }], 5, 150, 0);
    for (let top = 0; top < p.height; top += p.height / 50) expect(near(p, p.blocks[0], top, top + 800)[1] - near(p, p.blocks[0], top, top + 800)[0]).toBeLessThan(12);
    expect(performance.now() - from).toBeLessThan(200);
    expect([across(340, "large"), across(340, "small"), across(1200, "medium")]).toEqual([1, 1, 4]);
    expect(heightOf("medium", { show: [1, 2], figure: 3, tells: true })).toBe(20 + 34 + 24 + 32 + 6 + 42);
  });
});

describe("a table as cards", () => {
  it("has a card for each row with its fields, the colour of its edge in words too, and a large figure", async () => {
    await open(PLAN, { figure: { col: "Price" } });
    expect(all(".rc")).toHaveLength(7);
    expect(card(0)?.getAttribute("aria-label")).toBe("Oak table, Price $420.00, Status In stock, Kind Furniture, Stock 4");
    expect([words(card(0)?.querySelector(".rc-sort")), words(card(0)?.querySelector(".rc-fig"))]).toEqual(["In stock", "$420.00Price"]);
    look("cards");
    await act(async () => { card(0)?.focus(); });
    await key("ArrowRight");
    expect(at()).toBe(1);
    await key("ArrowDown");
    expect(at()).toBe(5);
    await key("End");
    expect(at()).toBe(6);
    // The order of the table is theirs.
    await act(async () => { desk().setSort({ column: 3, down: false }); });
    await wait();
    expect(words(one(".rc-t"))).toBe("Desk lamp");
  });

  it("puts rows under headings, where moving a card changes its cell", async () => {
    await open(PLAN, { group: { col: "Status" }, figure: { col: "Price" } });
    expect(all(".cg-group").map((g) => g.getAttribute("aria-label"))).toEqual(["In stock, 4 rows", "Sold out, 2 rows", "On order, 1 row"]);
    expect(words(one(".cg-sum"))).toBe("$882.60 Price");
    look("groups");
    await act(async () => { card(1)?.focus(); });
    await key("ArrowRight", { altKey: true });
    expect([cell(1), at()]).toEqual(["On order", 1]);
    await key("ArrowUp");
    await key("ArrowUp");
    expect(at()).toBe(5);
    await act(async () => { await desk().undo(); });
    await wait();
    expect(cell(1)).toBe("Sold out");
    await press(one('[data-head="0"]'));
    expect([one('[data-head="0"]')?.getAttribute("aria-expanded"), all(".rc").length]).toEqual(["false", 3]);
    await act(async () => { card(3)?.focus(); });
    await key("F10", { shiftKey: true });
    await press(named("Move to…"));
    await press(all('[role="menuitem"]').find((x) => words(x) === "Sold out"));
    expect([cell(3), at()]).toEqual(["Sold out", 3]);
  });

  it("shows what the person chooses, and keeps it with the file", async () => {
    await open(PLAN);
    await press(all(".vb button").find((x) => words(x) === "Cards"));
    look("choices");
    await press(all('[role="radio"]').find((x) => words(x) === "Large"));
    const box = all("label").find((x) => words(x) === "Stock")?.querySelector("input");
    await act(async () => { box?.click(); });
    await wait();
    expect([one(".cg")?.dataset.size, card(0)?.getAttribute("aria-label")]).toEqual(["large", "Oak table, Status In stock, Kind Furniture, Price $420.00"]);
    expect(desk().view()?.look.sets.cards).toEqual({ size: "large", show: [{ col: "Kind" }, { col: "Price" }] });
    look("large");
    // Under many values the rest stand together, and say which one they have.
    await act(async () => { desk().setChoices("cards", { group: { col: "Product" } }); });
    await wait();
    expect(all(".cg-group")).toHaveLength(7);
  });

  it("draws only what is near of 200,000 rows, and goes to the last one", async () => {
    await open(`Task,Status\n${Array.from({ length: 200_000 }, (_, i) => `Task ${i},${["Open", "Done", "Late"][i % 3]}`).join("\n")}\n`);
    expect(all(".rc").length).toBeLessThan(60);
    await act(async () => { card(0)?.focus(); });
    await key("End");
    expect([at(), all(".rc").length < 60]).toEqual([199_999, true]);
    await key("ArrowUp");
    expect(at()).toBe(199_995);
  }, 60_000);
});
