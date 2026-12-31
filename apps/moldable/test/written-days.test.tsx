// @vitest-environment happy-dom
// Days written as in a sheet from India or the United States: in the order of time, and drawn over it.
import { expect, it } from "vitest";
import { parseCsv } from "../src/core/dataFile";
import { Session } from "../src/core/session";
import { overTime } from "../src/core/views";
import { writtenDays } from "../src/core/writtenDays";
import { TableView } from "../src/ui/BasicViews";
import { click, mount } from "./ui-helpers";

const rows = parseCsv("Day,Sold\n15/01/2026,3\n02/03/2026,5\n28/12/2025,1\n");

it("reads which figure is the day from the whole column, and nothing that is no day", () => {
  expect(["15/01/2026", "02/03/2026"].map(writtenDays(["15/01/2026", "02/03/2026"]) ?? String)).toEqual(["2026-01-15 00:00", "2026-03-02 00:00"]);
  expect(["1/15/2026 2:05 PM"].map(writtenDays(["1/15/2026 2:05 PM"]) ?? String)).toEqual(["2026-01-15 14:05"]);
  for (const none of [["15/01/2026", "01/15/2026"], ["15/13/2026"], ["1/2/2026", "soon"], [1, 2], []]) expect(writtenDays(none)).toBeNull();
});

it("sorts, sums up and draws them in the order of time", async () => {
  const ui = mount(<TableView kind="table" columns={["Day"]} rows={rows.map((r) => ({ cells: [String(r.Day)], value: r }))} onInspect={() => {}} />);
  click(ui.byText("button", "Day"));
  expect(ui.qa("tbody tr").map((r) => r.textContent)).toEqual(["28/12/2025", "15/01/2026", "02/03/2026"]);
  ui.unmount();
  const log = ["2026-01-05T18:00", "2026-01-05T09:00", "2026-01-04 23:00"], times = mount(<TableView kind="table" columns={["At"]} rows={log.map((t) => ({ cells: [t], value: t }))} onInspect={() => {}} />);
  click(times.byText("button", "At"));
  expect(times.qa("tbody tr").map((r) => r.textContent)).toEqual(["2026-01-04 23:00", "2026-01-05T09:00", "2026-01-05T18:00"]);
  times.unmount();
  expect(overTime(rows)?.points.map((p) => p.label)).toEqual(["28/12/2025", "15/01/2026", "02/03/2026"]);
  const more = [...rows, ...rows], spec = await new Session().views.viewsFor(more).find((v) => v.title === "Columns")?.build(more);
  expect(spec?.kind === "table" && spec.rows[0]?.cells).toEqual(["Day", "Dates", "All", "28/12/2025", "", "02/03/2026", ""]);
});
