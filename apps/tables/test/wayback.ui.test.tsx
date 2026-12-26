// @vitest-environment happy-dom
// From a figure to its rows and back, with other sheets, conditions and answers in the way: what is put back belongs to the sheet it came
// from, and what the person changed meanwhile stays. Then: a table taken out under a long name, and the most the More menu can hold.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", async (load) => ({ ...(await load<typeof import("@mini/sdk")>()), get mini() { return fx.host.mini; } }));
const { App } = await import("../src/App");
const { Bar } = await import("../src/Bar");
const { everyPlace, forgetPlaces } = await import("../src/api");

const host = new FakeHost();
fx.host = host;
const A = "Kind,Who,Amount,Km\nFood,Ann,5,1\nRent,Lin,700,4\nFood,Lin,20,2\nTravel,Ann,80,90\nRent,Ann,650,3\nFood,Ann,9,7\n", B = "Task,State\nCall,Open\nWrite,Done\nSend,Open\n";
let root: HTMLDivElement;
const wait = (ms = 25) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)], words = (el?: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); }); await wait(); };
const named = (name: string) => all("button, [role=menuitem]").find((b) => (b.getAttribute("aria-label") ?? words(b)).startsWith(name));
const desk = () => everyPlace()[0].desk, view = () => { const v = desk().view(); if (!v) throw new Error("no sheet"); return v; };
const run = async (go: () => unknown) => { await act(async () => { await go(); }); await wait(); };
const toast = async () => { await act(async () => { host.press(); }); await wait(); };
const lines = () => all("tbody .sum-lt").map(words), cell = (name: string, c: number) => document.querySelector(`[data-r="${lines().indexOf(name)}"][data-c="${c}"]`);
beforeEach(async () => {
  host.put("a.csv", A); host.put("b.csv", B);
  host.params = { path: "a.csv" };
  root = document.createElement("div"); document.body.append(root);
  await act(async () => { render(<App />, root); });
  await wait(60);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); forgetPlaces(); host.reset(); });

describe("the way back", () => {
  it("to the summary goes to its own file, and leaves conditions that were changed since", async () => {
    await run(() => { desk().setChoices("summary", { rows: [{ col: "Kind" }], across: null, show: [{ of: "sum", on: { col: "Amount" } }] }); desk().setLook("summary"); });
    await press(cell("Food", 1));
    expect(view().only).toEqual([{ column: 0, is: "any", values: ["Food"] }]);
    await run(() => desk().open("b.csv"));
    await toast();
    expect([desk().front?.name, view().look.kind, view().only]).toEqual(["a.csv", "summary", []]);
    await press(cell("Food", 1));
    await run(() => desk().setOnly([{ column: 1, is: "any", values: ["Lin"] }]));
    await toast();
    expect([view().look.kind, view().only]).toEqual(["summary", [{ column: 1, is: "any", values: ["Lin"] }]]);
    expect(desk().files.find((f) => f.name === "b.csv")?.sheets.get(0)?.look.kind).toBe("table");
  });
  it("to the charts does not take back words typed since", async () => {
    await run(() => desk().setLook("charts"));
    await press(document.querySelector(".ch-fill[data-at]"));
    expect(named("Back to the charts")).toBeTruthy();
    await run(() => desk().setWords("ann"));
    await press(named("Back to the charts"));
    expect([view().look.kind, view().only, view().words]).toEqual(["charts", [], "ann"]);
  });
  it("shows a chart that was kept on the sheet it is on", async () => {
    await run(() => desk().start({ measure: { of: "rows" }, by: { column: 1 }, only: [{ column: 0, is: "any", values: ["Food"] }], order: "most" }));
    await press(named("Keep as a chart"));
    await run(() => desk().open("b.csv"));
    await toast();
    expect([desk().front?.name, view().look.kind]).toEqual(["a.csv", "charts"]);
    expect(desk().files.find((f) => f.name === "b.csv")?.sheets.get(0)?.look.kind).toBe("table");
    expect(words(document.querySelectorAll(".ch-card")[1])).toContain("Only where Kind is Food");
  });
});

describe("a figure of a summary over an answer", () => {
  it("never shows other rows than it was made of", async () => {
    // The two highest are Rent. With a condition for Ann it would be the two highest of Ann's.
    await run(() => { desk().start({ measure: { of: "rows" }, pick: { column: 2, down: true, top: 2 }, only: [] }); desk().choose("all"); });
    await run(() => { desk().setChoices("summary", { rows: [{ col: "Who" }], across: null, show: [{ of: "sum", on: { col: "Amount" } }] }); desk().setLook("summary"); });
    expect(words(cell("Ann", 1))).toBe("650");
    await press(cell("Ann", 1));
    expect([view().look.kind, view().rows]).toEqual(["table", [1, 4]]);
  });
});

describe("a dot or a bar of a chart of all rows", () => {
  it("brings its row into the table when the conditions hide it", async () => {
    await run(() => { desk().setChoices("charts", { list: [{ id: "x", kind: "dots", all: true, q: { measure: { of: "rows" }, only: [] }, dots: { x: { col: "Amount" }, y: { col: "Km" } } }] }); desk().setOnly([{ column: 0, is: "any", values: ["Travel"] }]); desk().setLook("charts"); });
    const box = document.querySelector<HTMLElement>(".ch-box");
    for (const key of ["ArrowRight", "ArrowRight", "Enter"]) await run(() => box?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
    expect([view().look.kind, view().rows]).toEqual(["table", [1, 3]]);
  });
});

describe("the bar's More", () => {
  it("has ten rows at most, whatever is there to do", async () => {
    const f = desk().front; if (!f) throw new Error("no file");
    const nothing = () => {};
    for (const [back, again, share, board, app] of Array.from({ length: 32 }, (_, i) => [1, 2, 4, 8, 16].map((b) => !!(i & b)))) {
      const box = document.createElement("div"); document.body.append(box);
      const edits = Object.create(f.edits, { canUndo: { value: back }, canRedo: { value: again } }), file = Object.create(f, { edits: { value: edits } });
      const d = Object.create(desk(), { view: { value: () => view() }, canType: { value: () => true } });
      await act(async () => { render(<Bar desk={d} file={file} unsaved={3} canSave onBoards={board ? [] : null} words="" onWords={nothing} finding={false} onFinding={nothing} findRef={{ current: null }} onLeaveFind={nothing} onSave={nothing} onCopy={nothing} onHome={nothing} onNew={nothing} onTidy={nothing} onClose={nothing} onUndo={nothing} onRedo={nothing} onBring={nothing} onOut={nothing} {...(share ? { shareWith: "Team" } : {})} onShare={nothing} onPut={nothing} {...(app ? { onMakeApp: nothing } : {})} />, box); });
      await act(async () => { box.querySelector<HTMLElement>('[aria-label="More"]')?.click(); });
      const n = all('[role="menuitem"]').length;
      expect(n).toBeGreaterThan(4); expect([back, again, share, board, app, n <= 10]).toEqual([back, again, share, board, app, true]);
      await act(async () => { render(null, box); }); box.remove(); document.getElementById("mini-overlay-root")?.replaceChildren();
    }
  });
});

describe("taking a table out", () => {
  it("saves under the name it offers, however long the table's own is", async () => {
    const long = "表".repeat(80);
    host.put(`${long}.csv`, A);
    await run(() => desk().open(`${long}.csv`));
    await press(named("More")); await press(named("Export or print"));
    await press(all('[role="radio"]').find((b) => words(b) === "Its summary"));
    await press(all("button").find((b) => words(b) === "Save file")); await wait(80);
    expect(words(document.querySelector('[role="dialog"]'))).not.toContain("too long");
    expect(host.names().filter((n) => n.endsWith("summary.xlsx"))).toHaveLength(1);
  });
});
describe("an answer as a file", () => {
  it("has a name that fits, in letters that take two bytes each", async () => {
    const long = "Продажи ".repeat(8).trim();
    host.put(`${long}.csv`, A.replace("Amount", "Сумма за каждый отдельный заказ, как в отчёте склада"));
    await run(() => desk().open(`${long}.csv`));
    await run(() => desk().start({ measure: { of: "sum", column: 2 }, by: { column: 0 }, only: [], order: "most" }));
    await run(() => desk().saveAnswer());
    expect(host.names().filter((n) => n.startsWith("Продажи") && n !== `${long}.csv`)).toHaveLength(1);
  });
});
describe("a summary with one very long name", () => {
  it("gives the name its share of the width, and the table a width of its own", async () => {
    await run(() => desk().type(0, 0, "Food and everything that goes with it ".repeat(10)));
    await run(() => desk().setLook("summary"));
    const table = document.querySelector<HTMLElement>(".sum-table");
    expect(table?.style.width).toMatch(/^calc\(min\(var\(--name\) \+ var\(--sp-6\), var\(--name-most\)\) \+ [\d.]+ch \+ \d+ \* var\(--sp-6\)\)$/);
  });
});
