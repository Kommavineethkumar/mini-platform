import { expect, it } from "vitest";
import { columnRows } from "../src/core/columns";
import { groupsOf } from "../src/core/groups";
import { csvText } from "../src/core/tableText";
import { Session } from "../src/core/session";

const tableOf = async (v: unknown[]) => {
  const spec = await new Session().views.viewsFor(v).find((d) => d.title === "Table")?.build(v);
  return spec?.kind === "table" ? spec : { columns: [], rows: [] };
};

it("a file with thirty columns shows and saves all of them", async () => {
  const names = Array.from({ length: 30 }, (_, k) => `c${k}`);
  const t = await tableOf([Object.fromEntries(names.map((c, k) => [c, k]))]);
  expect(t.columns).toEqual(names);
  expect(csvText(t.columns, t.rows).split("\r\n")[1]).toMatch(/,29$/);
});

it("a field that only a late record has is a column", async () => {
  const rows = Array.from({ length: 60 }, (_, i) => (i === 57 ? { id: i, refund: 5 } : { id: i }));
  const t = await tableOf(rows);
  expect(t.columns).toEqual(["id", "refund"]);
  expect(csvText(t.columns, t.rows)).toContain("57,5\r\n");
});

it("a record without a field has an empty cell for it, whatever the field is called", async () => {
  const rows: Record<string, unknown>[] = [{ n: 1, constructor: "Ada" }, { n: 2 }, { n: 3, constructor: undefined }], t = await tableOf(rows);
  expect(t.rows.map((r) => r.cells)).toEqual([["1", "Ada"], ["2", ""], ["3", "undefined"]]);
  expect(csvText(t.columns, t.rows)).toContain("2,\r\n");
  expect(columnRows(rows, { isWhen: () => false, whenKey: String, whenSaid: String, said: String })[1]?.cells[2]).toBe("1 of 3");
});

it("Groups goes by the words before the years, as the sheet has them", () => {
  const rows = Array.from({ length: 8 }, (_, i) => ({ 2024: i, 2025: i * 2, Region: i % 2 ? "North" : "South", Price: 1 }));
  expect(groupsOf(rows, () => false)?.columns.filter((c) => c.startsWith("Sum"))).toEqual(["Sum of Price", "Sum of 2024", "Sum of 2025"]);
});
