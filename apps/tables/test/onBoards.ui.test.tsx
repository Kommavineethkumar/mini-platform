// @vitest-environment happy-dom
// Which Canvas boards the open table is on, and laying it out on one (src/onBoards.tsx): the rows under the file's name and in More, what
// Canvas is opened with, and the files and answers that get no row.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { book, openBook, TestGrid } from "./book";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", () => ({ get mini() { return fx.host.mini; } }));
vi.mock("../src/parts", async (load) => {
  const real = await load<typeof import("../src/parts")>();
  return { ...real, Grid: TestGrid, openTable: (b: Uint8Array, n: string, o?: object) => (n.endsWith(".xlsx") ? openBook(b) : real.openTable(b, n, o)) };
});
const { App } = await import("../src/App");
const { everyPlace, forgetPlaces } = await import("../src/api");

const ACTION = "canvas.copies.where.v1", PLAN = { title: "Launch plan", frame: "Orders", back: { go: "f:1", ws: "ws-a" } }, TRIP = { title: "Trip", back: { board: "canvas.copy.b1" } };
const host = new FakeHost();
fx.host = host;
let root: HTMLDivElement, clock = 0;
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const names = () => rows().map((b) => b.querySelector(".t")?.firstChild?.textContent);
const press = async (b: HTMLElement | null | undefined) => { if (!b) throw new Error(`nothing to press among ${names()}`); await act(async () => { b.click(); }); await wait(); };
const row = (name: string) => rows()[names().indexOf(name)];
const menu = async (which: "More" | "file") => { await press(root.querySelector<HTMLElement>(which === "More" ? '.tbar button[aria-label="More"]' : ".tbar button.file")); return names(); };
const open = async (path: string) => { host.params = { path }; await act(async () => { render(<App />, root); }); await wait(); await wait(); };
const asked = () => host.asked.filter((a) => a.action === ACTION).map((a) => a.input);

beforeEach(() => {
  host.reset(); forgetPlaces();
  host.offered = [ACTION]; host.answer = () => ({ on: true, boards: [] });
  host.put("money/a.csv", "Item,Cost\npear,10\n"); host.put("b.xlsx", book({ One: [["x"], ["1"]] }));
  clock = Date.now(); vi.spyOn(Date, "now").mockImplementation(() => clock);
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { act(() => render(null, root)); for (const p of everyPlace()) p.desk.flush(); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); vi.restoreAllMocks(); await wait(1); });

it("on no board: one row in More, which opens Canvas on the preview of this file, and says when it goes as last saved", async () => {
  await open("money/a.csv");
  expect(asked()).toEqual([{ kind: "table", ref: "money/a.csv" }]);
  expect((await menu("file")).join()).not.toContain("On the board");
  await press(root.querySelector<HTMLElement>(".tbar button.file"));
  expect(await menu("More")).toContain("Lay out on a board…");
  expect(row("Lay out on a board…")?.textContent).not.toContain("last saved");
  await press(row("Lay out on a board…"));
  expect(host.sent).toEqual([{ intent: "canvas.open", data: { layOut: { kind: "table", id: "money/a.csv", at: clock } } }]);
  const cell = document.querySelector<HTMLInputElement>('[data-cell="0:0"]');
  if (!cell) throw new Error("no cell");
  await act(async () => { cell.value = "fig"; cell.dispatchEvent(new Event("input", { bubbles: true })); cell.dispatchEvent(new Event("change", { bubbles: true })); });
  await wait();
  await menu("More");
  expect(row("Lay out on a board…")?.textContent).toContain("As it was last saved");
});

it("on two: each under the file's name, at its frame, and More opens the newest", async () => {
  host.answer = () => ({ on: true, boards: [PLAN, TRIP] });
  await open("money/a.csv");
  expect((await menu("file")).slice(0, 3)).toEqual(["a.csv", "On the board Launch plan", "On the board Trip"]);
  expect(row("On the board Launch plan")?.textContent).toContain("In the frame “Orders”");
  await press(row("On the board Trip"));
  expect(await menu("More")).not.toContain("Lay out on a board…");
  await press(row("Open its board"));
  expect(host.sent).toEqual([{ intent: "canvas.open", data: TRIP.back }, { intent: "canvas.open", data: PLAN.back }]);
});

it("no row for an Excel file, with Canvas's switch off, without Canvas or for a strange answer; asked again once the person is back", async () => {
  await open("b.xlsx");
  expect(await menu("More")).toContain("Save a copy…");
  expect([asked(), names().includes("Lay out on a board…")]).toEqual([[], false]);
  await press(row("Close file"));
  for (const answer of [{ on: false, boards: [PLAN] }, null, { boards: [] }]) {
    host.answer = () => answer;
    clock += 5000;
    await act(async () => { await host.hand({ path: "money/a.csv" }); });
    await act(async () => { for (const cb of [...host.active]) cb(true); });
    await wait();
    expect(await menu("More")).not.toContain("Lay out on a board…");
    await press(root.querySelector<HTMLElement>('.tbar button[aria-label="More"]'));
  }
  const before = asked().length;
  expect(before).toBeGreaterThanOrEqual(3);
  host.answer = () => ({ on: true, boards: [] });
  clock += 5000;
  await act(async () => { for (const cb of [...host.active]) cb(true); window.dispatchEvent(new Event("focus")); });
  await wait();
  expect(asked()).toHaveLength(before + 1);
  expect(await menu("More")).toContain("Lay out on a board…");
  host.offered = [];
  clock += 5000;
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await wait();
  expect(asked()).toHaveLength(before + 1);
  expect(names()).not.toContain("Lay out on a board…");
});

it("may ask Canvas for that alone", () => {
  expect(manifest.capabilities.find((c) => c.id === "actions.invoke")).toMatchObject({ actions: [ACTION] });
  // Opening something of another app is for the view over the team's apps, and says so.
  expect(manifest.capabilities.find((c) => c.id === "shell.views")?.reason).toContain("a view over several of your team's apps");
});
