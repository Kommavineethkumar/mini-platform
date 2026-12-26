// @vitest-environment happy-dom
// Dates in a table: the day first, the clock only when there is one, and the whole value a hover away.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { shownDate } from "../src/core/shownDate";
import { rowsWith } from "../src/core/tableText";
import { TableView } from "../src/ui/BasicViews";

const root = document.createElement("div");
afterEach(() => { act(() => render(null, root)); });

it("says the day, and the time where there is one", () => {
  expect(shownDate("2026-01-05T00:00:00.000Z")).toBe("2026-01-05");
  // A day made in this zone is that day, whatever London says.
  expect(shownDate(new Date(2026, 0, 5).toISOString())).toBe("2026-01-05");
  expect(shownDate(new Date(2026, 0, 5, 18, 30, 12).toISOString())).toBe("2026-01-05 18:30");
});

it("leaves any other text as it is", () => {
  for (const t of ["2026-01-05", "2026-13-45T00:00:00.000Z", "at 2026-01-05T00:00:00.000Z", "Oslo", ""]) expect(shownDate(t)).toBeNull();
});

it("shows it in a cell with the whole value as its tooltip, and finds it by either", () => {
  const iso = new Date(2026, 0, 5, 18, 30).toISOString(), row = { cells: ["Ada", iso], value: { at: iso } };
  act(() => render(<TableView kind="table" columns={["who", "at"]} rows={[row]} onInspect={() => {}} />, root));
  const cell = root.querySelector<HTMLElement>("tbody td:last-child span");
  expect(cell?.textContent).toBe("2026-01-05 18:30");
  expect(cell?.title).toBe(iso);
  expect(rowsWith([row], "2026-01-05 18:30")).toHaveLength(1);
  expect(rowsWith([row], iso.slice(0, 13))).toHaveLength(1);
  expect(rowsWith([row], "1999")).toHaveLength(0);
});
