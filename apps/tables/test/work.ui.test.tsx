// @vitest-environment happy-dom
// Working a column out as a person does it: from the "+" after the headings or a column's own menu, by words or by pressing, to the
// column in the table, with the real grid.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", () => ({ get mini() { return fx.host.mini; } }));
const { App } = await import("../src/App");
const { everyPlace, forgetPlaces } = await import("../src/api");

const host = new FakeHost();
fx.host = host;
let root: HTMLDivElement;
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const nameOf = (b: Element) => (b.getAttribute("aria-label") ?? b.textContent ?? "").replace(/\s+/g, " ").trim();
const press = async (words: string | RegExp) => {
  const is = (b: HTMLElement) => (typeof words === "string" ? nameOf(b) === words || b.querySelector(".t")?.textContent?.trim() === words : words.test(nameOf(b))), b = all("button, [role=menuitem], [role=option]").filter(is).at(-1);
  if (!b) throw new Error(`no button ${words} among: ${all("button, [role=menuitem], [role=option]").map(nameOf).join(" | ")}`);
  await act(async () => { b.click(); });
  await wait();
};
const fill = async (sel: string, text: string) => { const el = document.querySelector(sel) as HTMLInputElement; await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); await wait(); };
const headings = () => all('[role="columnheader"]').map((h) => h.textContent?.trim()).filter(Boolean);
const rows = () => all(".tb-row[data-v]").map((r) => [...r.querySelectorAll(".tb-cell")].map((c) => c.textContent)).filter((r) => r.some(Boolean));
const dialog = () => document.querySelector(".tb-work");

beforeEach(async () => {
  host.reset(); forgetPlaces();
  host.put("a.csv", "Item,Price,Stock\npear,1.10,3\nfig,0.10,3\n");
  host.params = { path: "a.csv" };
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => 900);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => 400);
  root = document.createElement("div"); document.body.append(root);
  await act(async () => { render(<App />, root); }); await wait(40);
});
afterEach(async () => { act(() => render(null, root)); for (const p of everyPlace()) p.desk.flush(); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); vi.restoreAllMocks(); await wait(1); });

it("goes from the + to a column in the table, and back with one Undo", async () => {
  await press("Add a column");
  expect(all('[role="menuitem"]').map(nameOf)).toEqual(["Empty column", "Work out a column…"]);
  await press("Work out a column…");
  expect(dialog()?.textContent).toContain("A CSV file keeps the results only. They follow your changes while it is open here.");
  await fill(".tb-work .tb-ask-line input", "price times stock");
  await fill(".tb-work-name input", "Total");
  await press("Add column");
  expect([dialog(), headings().some((h) => h?.includes("Total")), rows().map((r) => r.at(-1))]).toEqual([null, true, ["3.30", "0.30"]]);
  await press("More"); await press(/^Undo/);
  expect(headings().some((h) => h?.includes("Total"))).toBe(false);
});

it("still adds an empty column from there", async () => {
  await press("Add a column");
  await press("Empty column");
  expect(all('[role="columnheader"]').some((h) => h.querySelector("input"))).toBe(true);
  expect(everyPlace()[0]?.desk.view()?.shown.columns.map((c) => c.name)).toEqual(["Item", "Price", "Stock", "Column 4"]);
});

it("changes how a column is worked out from its own menu, in its place", async () => {
  await press("Add a column"); await press("Work out a column…");
  await fill(".tb-work .tb-ask-line input", "Total = price times stock");
  await press("Add column");
  await press("More for Total");
  const list = all('[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]');
  expect(list.length).toBeLessThanOrEqual(10);
  await press("Change how it is worked out…");
  await fill(".tb-work .tb-ask-line input", "stock times 2");
  await press("Change column");
  expect([headings().length, rows().map((r) => r.at(-1))]).toEqual([4, ["6", "6"]]);
});
