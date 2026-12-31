// @vitest-environment happy-dom
// Reader's More menu with many Labs on: their rows wait in named groups, and a few stand as they always did (menuGroups.tsx).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { ROWS_FLAT, RowGroups, type RowGroup } from "../src/menuGroups";

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => act(() => render(null, root)));
const row = (name: string, run = () => {}) => <button type="button" role="menuitem" onClick={run}>{name}</button>;
const names = () => [...root.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent?.trim());
const group = (id: string, rows: RowGroup["rows"]): RowGroup => ({ id, label: id.toUpperCase(), icon: "list", rows });
const show = (groups: RowGroup[]) => act(() => render(<div role="menu"><RowGroups groups={groups} /></div>, root));

it("shows a few rows as they are, with no names over them", async () => {
  await show([group("write", [row("Fill in"), row("Draw"), null]), group("study", [false, row("Study")]), group("find", [undefined, row("Tables"), row("Terms")])]);
  expect(names()).toEqual(["Fill in", "Draw", "Study", "Tables", "Terms"]);
  expect(names()).toHaveLength(ROWS_FLAT);
});

it("puts more of them in their groups: one opens at a time, each row runs, and a group of one is that row", async () => {
  const run = vi.fn();
  await show([group("write", [row("Fill in", run), row("Cover"), row("Draw")]), group("study", [row("Study")]), group("find", [row("Tables"), row("Terms")])]);
  expect(names()).toEqual(["WRITE", "Study", "FIND"]);
  const head = (name: string) => [...root.querySelectorAll<HTMLElement>("[aria-expanded]")].find((el) => el.textContent?.trim() === name)!;
  await act(() => { head("WRITE").click(); });
  expect(names()).toEqual(["WRITE", "Fill in", "Cover", "Draw", "Study", "FIND"]);
  await act(() => { [...root.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent === "Fill in")!.click(); });
  expect(run).toHaveBeenCalledOnce();
  await act(() => { head("FIND").click(); });
  expect(names()).toEqual(["WRITE", "Study", "FIND", "Tables", "Terms"]);
});
