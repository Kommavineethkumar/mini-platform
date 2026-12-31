import { expect, it } from "vitest";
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
