// @vitest-environment happy-dom
// The layout of the table as a person meets it in the app: hidden and brought back with Undo, grouped, with figures and colours, kept
// on this device by the names of the columns, and never a change to the file.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", async (load) => ({ ...(await load<typeof import("@mini/sdk")>()), get mini() { return fx.host.mini; } }));
const { App } = await import("../src/App");
const { everyPlace, forgetPlaces } = await import("../src/api");
const { layoutIn, layoutTo, widthsIn, widthsTo } = await import("../src/gridLook");

const host = new FakeHost();
fx.host = host;
const ORDERS = `Order,Customer,City,Status,Day,Units,Amount,Margin
1001,Harbor Books,Lisbon,Paid,03/03/2026,12,$240.00,$61.50
1002,Fern & Co,Porto,Open,05/03/2026,3,$75.50,-$8.20
1003,Harbor Books,Lisbon,Paid,09/03/2026,20,$410.00,$120.00
1004,Mill Lane Bakery,Lisbon,Late,12/03/2026,7,$133.70,$22.10
1005,Studio North,Porto,Open,17/03/2026,1,$19.90,$4.00
1006,Fern & Co,Porto,Paid,21/03/2026,9,$199.00,$38.75
1007,Studio North,Braga,Late,24/03/2026,15,$305.25,-$12.40
1008,Mill Lane Bakery,Lisbon,Paid,30/03/2026,5,$98.00,$17.35
`;
let root: HTMLDivElement, width = 0;
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const one = (sel: string) => document.querySelector<HTMLElement>(sel);
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const words = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.click(); }); await wait(); };
const item = (name: string, inside = ".mini-menu ") => all(`${inside}button`).find((b) => words(b).startsWith(name));
/** A figure under each column, by its first letter. */
const figures = (of: string) => [...of].map((c) => (["sum", "average", "different", "filled"] as const).find((t) => t[0] === c));
const desk = () => everyPlace()[0].desk;
const heads = () => all('.tb-head [role="columnheader"] .tb-tx').map(words);
const start = async (wide = 1100) => {
  width = wide;
  host.params = { path: "orders.csv" };
  root = document.createElement("div"); document.body.append(root);
  await act(async () => { render(<App />, root); });
  await wait(60);
};
const stop = async () => { await act(async () => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); };
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 560 });
  host.put("orders.csv", ORDERS);
});
// What waits to be kept is written now, and not into the next test.
afterEach(async () => { await act(async () => { for (const p of everyPlace()) p.desk.flush(); }); await wait(); await stop(); forgetPlaces(); host.files.clear(); host.kv.clear(); host.toasts = []; host.params = {}; vi.restoreAllMocks(); });
/** For looking at it without a browser (see the brief of whoever draws): only when a folder is named. */
const draw = async (name: string) => { const dir = process.env.DRAW; if (!dir) return; const fs = await import("node:fs"); fs.writeFileSync(`${dir}/${name}.body.html`, `<div id="app">${root.innerHTML}</div>${document.getElementById("mini-overlay-root")?.outerHTML ?? ""}`); };

it("hides a column from its menu, says so, brings it back with Undo, and changes nothing in the file", async () => {
  await start();
  await press(one('[data-menu="2"]'));
  if (!item("Hide column")) await press(item("Layout"));
  expect(all('.mini-menu [role="menuitem"]').length).toBeLessThanOrEqual(18);
  await draw("menu");
  await press(item("Hide column"));
  expect(heads()).not.toContain("City");
  expect(words(one(".tb-foot"))).toContain("1 column hidden");
  expect(desk().unsaved(desk().files[0])).toBe(0);
  expect(host.toasts.at(-1)).toMatchObject({ text: "City is hidden" });
  await press(item("1 column hidden", ".tb-foot "));
  await press(item("Show all 8 columns"));
  expect(heads()).toContain("City");
});

it("keeps the layout for the next time, by the names of the columns", async () => {
  await start();
  await act(async () => { desk().layOut({ shown: [1, 0, 3, 4, 5, 6, 7], freeze: 1, groups: [3], totals: figures("     ss") }); });
  await wait();
  expect(heads().slice(0, 2)).toEqual(["Customer", "Order"]);
  expect(all(".tb-body .tb-group .tb-group-name").map(words).sort()).toEqual(["Late", "Open", "Paid"]);
  expect(words(one('[data-foot="5"]'))).toContain("$1,481.35");
  await act(async () => { desk().flush(); });
  await wait(60); await stop(); forgetPlaces();
  await start();
  expect(heads().slice(0, 2)).toEqual(["Customer", "Order"]);
  expect(all(".tb-body .tb-group").length).toBe(3);
});

it("is a rich table with all of it on", async () => {
  await start();
  await act(async () => { desk().layOut({ freeze: 1, groups: [2], totals: figures(" d f ass"), rules: [
    { id: "a", col: 3, by: "value", hue: 0, sign: "flag", when: { is: "text", text: "Late" } }, { id: "b", col: 6, by: "bars", hue: 1 }, { id: "c", col: 5, by: "scale", hue: 2 }, { id: "d", col: 7, by: "value", hue: 3, sign: "down", when: { is: "under", n: 0 } }] }); desk().setSort({ column: 3, down: false, also: [{ column: 6, down: true }] }); });
  await wait();
  await draw("rich");
  expect(all(".tb-row .tb-sign").length).toBe(4);
  await press(item("Layout", ".tb-foot "));
  await draw("layout");
  await press(item("Colour rules"));
  expect(all(".tb-rule").length).toBe(4);
  await draw("rules");
  await press(all(".tb-rule-open")[3]);
  await draw("rule");
  await press(item("Remove"));
  expect(all(".tb-row .tb-sign").length).toBe(2);
  expect(host.toasts.at(-1)).toMatchObject({ text: "Colour rule removed" });
  await act(async () => { desk().layOut({ height: "tall", groups: undefined }); });
  await wait();
  await draw("tall");
  await stop(); await start(360);
  await draw("small");
});

it("goes between places and names", () => {
  const sheet = { columns: ["A", "B", "A", "C"].map((name) => ({ name, kind: "number" as const, adds: true, look: { prefix: "", suffix: "", decimals: 0, percent: false } })) };
  const l = { shown: [2, 0, 3], freeze: 2, height: "tall" as const, totals: [undefined, undefined, "sum" as const], groups: [1], shut: ["x"], rules: [{ id: "r", col: 2, by: "bars" as const, hue: 4 }] };
  expect(layoutIn(sheet, layoutTo(sheet, l))).toEqual(l);
  expect(layoutTo(sheet, { shown: [0, 1, 2, 3] })).toEqual({ order: undefined, hide: undefined });
  expect(layoutIn(sheet, { order: "no", totals: [{ col: "Z", of: "sum" }], rules: [{ id: 1 }], freeze: 9, height: "huge" })).toEqual({ freeze: 3 });
  expect(widthsIn(sheet, widthsTo(sheet, [undefined, 90, 120.4]))).toEqual([undefined, 90, 120]);
});

it("draws and opens a cell another way under the column it belongs to, wherever that stands", async () => {
  await start();
  await act(async () => { desk().setChoices("cells", {}); desk().layOut({ shown: [6, 0, 5], groups: [2] }); });
  await wait();
  const cell = one(".tb-body .tb-row:not(.tb-group) .tb-cell"), row = Number(cell?.closest("[data-row]")?.getAttribute("data-row"));
  expect(cell?.getAttribute("data-col")).toBe("6");
  expect(words(cell)).toBe(desk().view()?.shown.text(row, 6));
});
