// @vitest-environment happy-dom
// The charts as a person meets them in the app: a first one that is there already, another added, a bar pressed to see its rows and the
// way back, the keyboard, moving, removing with Undo, a condition of the table, and an answer kept as a chart.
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
const MONEY = `Date,Category,Who,Amount
03/03/2026,Food,Ann,$12.50
04/03/2026,Travel,Lin,$80.00
11/03/2026,Food,Lin,$20.25
02/04/2026,Rent,Ann,$700.00
09/04/2026,Food,Ann,$31.00
15/04/2026,Travel,Ann,$45.50
06/05/2026,Rent,Lin,$710.00
12/05/2026,Food,Ann,$8.75
20/05/2026,Travel,Lin,$12.00
`;
let root: HTMLDivElement;
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const one = (sel: string) => document.querySelector<HTMLElement>(sel);
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const words = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); }); await wait(); };
const named = (name: string | RegExp) => all("button").find((b) => { const n = b.getAttribute("aria-label") ?? words(b); return typeof name === "string" ? n === name || words(b) === name : name.test(n); });
const key = async (k: string) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await wait(); };
const desk = () => everyPlace()[0].desk;
const names = () => all(".ch-card .ch-name").map(words);
const table = (n = 0) => [...all(".ch-card")[n].querySelectorAll("tbody tr")].map((r) => [...r.children].map(words));
const open = async () => {
  host.put("money.csv", MONEY);
  host.params = { path: "money.csv" };
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await wait(60);
  await act(async () => { desk().setLook("charts"); });
  await wait();
};
beforeEach(() => { Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 900 }); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); forgetPlaces(); host.files.clear(); host.kv.clear(); host.toasts = []; host.params = {}; });

describe("the charts", () => {
  it("begin with one, whose bars show their rows and lead back", async () => {
    await open();
    expect(names()).toEqual(["Amount by Category"]);
    expect(table()).toEqual([["Rent", "$1,410.00"], ["Travel", "$137.50"], ["Food", "$72.50"]]);
    await press(one('.ch-fill[data-at="2:0"]'));
    expect(desk().view()?.look.kind).toBe("table");
    expect(desk().view()?.only).toEqual([{ column: 1, is: "any", values: ["Food"] }]);
    expect(desk().view()?.rows).toEqual([0, 2, 4, 7]);
    await press(named("Back to the charts"));
    expect([desk().view()?.look.kind, desk().view()?.only]).toEqual(["charts", []]);
    expect(document.activeElement).toBe(one(".ch-box"));
  });

  it("are read and pressed with the keyboard", async () => {
    await open();
    one(".ch-box")?.focus();
    await key("ArrowRight"); await key("ArrowRight");
    expect(words(one(".ch-tip"))).toContain("Travel");
    expect(words(one('.ch-plot [role="status"]'))).toBe("Travel: $137.50, 3 rows");
    await key("Enter");
    expect(desk().view()?.rows).toEqual([1, 5, 8]);
  });

  it("are added, moved, removed and put back", async () => {
    await open();
    const offered = all(".ch-offer-t").map(words);
    await press(all(".ch-offer")[0]);
    expect(names()).toEqual(["Amount by Category", offered[0]]);
    named(/^Move Amount by Category/)?.focus();
    await key("ArrowDown");
    expect(names()).toEqual([offered[0], "Amount by Category"]);
    expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Move Amount by Category\. 2 of 2/);
    await press(named("More for Amount by Category"));
    await press(all('[role="menuitem"]').find((m) => words(m) === "Remove"));
    expect(names()).toEqual([offered[0]]);
    const sets = desk().view()?.look.sets.charts as { list: unknown[] };
    expect(sets.list).toHaveLength(1);
    expect(host.toasts.at(-1)).toEqual({ text: "Removed Amount by Category", action: "Undo" });
    await act(async () => { host.press(); });
    await wait();
    expect(names()).toEqual([offered[0], "Amount by Category"]);
  });

  it("are carried to another place with the pointer", async () => {
    await open();
    await press(all(".ch-offer")[0]);
    const was = names(), send = (el: EventTarget, type: string, x: number) => act(async () => { el.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, pointerType: "mouse", clientX: x, clientY: 0 })); });
    document.elementFromPoint = () => all(".ch-card")[0].querySelector(".ch-plot");
    await send(all(".ch-hold")[1].querySelector(".ch-name") as HTMLElement, "pointerdown", 0);
    await send(window, "pointermove", 40);
    expect(one(".cal-ghost")).not.toBeNull();
    await send(window, "pointerup", 40);
    await wait();
    expect(names()).toEqual([was[1], was[0]]);
  });

  it("follow the conditions and the cells of the table, and one of all rows does not follow the conditions", async () => {
    await open();
    await act(async () => { desk().setOnly([{ column: 2, is: "any", values: ["Ann"] }]); });
    await wait();
    expect(table()).toEqual([["Rent", "$700.00"], ["Food", "$52.25"], ["Travel", "$45.50"]]);
    await act(async () => { desk().type(3, 3, "$800.00"); });
    await wait();
    expect(table()[0]).toEqual(["Rent", "$800.00"]);
    await press(named("Change what Amount by Category shows"));
    await act(async () => { all('.ch-choices input[type="checkbox"]').at(-1)?.click(); });
    await wait();
    expect(table()[0]).toEqual(["Rent", "$1,510.00"]);
  });

  it("change with plain choices, of which only those that make sense are there", async () => {
    await open();
    await press(named("Change what Amount by Category shows"));
    const kinds = () => all('.ch-kinds [role="radio"]').map(words), pick = (k: string) => press(all('.ch-kinds [role="radio"]').find((b) => words(b) === k));
    expect(kinds()).toEqual(["Columns", "Bars", "Donut", "Figure"]);
    await pick("Donut");
    expect(table().map((r) => r[2])).toEqual(["87%", "8%", "4%"]);
    await pick("Figure");
    expect(words(one(".ch-svg .hero"))).toBe("$730.75");
    expect(words(one(".ch-svg"))).toMatch(/6% less.*than Apr 2026: \$776\.50/);
    expect(kinds()).toContain("Line");
    await pick("Line");
    expect([one(".ch-svg")?.dataset.kind, names()[0]]).toEqual(["line", "Amount by month"]);
    await press(all('.ch-sizes [role="radio"]').find((b) => words(b) === "Tall"));
    expect(one(".ch-box")?.style.height).toBe("360px");
  });

  it("keep an answer's question", async () => {
    await open();
    await act(async () => { desk().setLook("table"); desk().start({ measure: { of: "rows" }, by: { column: 2 }, only: [], order: "most" }); });
    await wait();
    await press(named("Keep as a chart"));
    await act(async () => { desk().putAway(); desk().setLook("charts"); });
    await wait();
    expect(names()).toEqual(["Amount by Category", "Number of rows by Who"]);
    expect(table(1)).toEqual([["Ann", "5"], ["Lin", "4"]]);
  });
});
