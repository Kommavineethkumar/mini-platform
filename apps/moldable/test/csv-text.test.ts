import { describe, expect, it } from "vitest";
import { csvFields } from "../src/core/dataFile";
import { csvText, markdownText } from "../src/core/tableText";
import { table } from "../src/core/views";
import { fileName } from "../src/ui/chartPicture";

const spec = (rows: unknown[]) => table(rows) as Extract<ReturnType<typeof table>, { kind: "table" }>;

describe("a table as a CSV file", () => {
  it("keeps what a cell holds whole, and reads back as it was", () => {
    const long = "x".repeat(400);
    const t = spec([
      { name: 'Ada "the first"', note: "one, two\nthree", total: 1234.5, paid: true, day: new Date(Date.UTC(2026, 11, 24)), tags: ["a", "b"], extra: null, long },
      { name: " edges ", total: 0 },
    ]);
    const text = csvText(t.columns, t.rows), [head, first, second] = csvFields(text, ",");
    expect(head).toEqual(["name", "note", "total", "paid", "day", "tags", "extra", "long"]);
    expect(first).toEqual(['Ada "the first"', "one, two\nthree", "1234.5", "true", "2026-12-24T00:00:00.000Z", '["a","b"]', "", long]);
    expect(second?.slice(0, 3)).toEqual([" edges ", "", "0"]);
    expect(text.endsWith("\r\n")).toBe(true);
  });
  it("takes the cells as shown where a row is not a record, or will not be read", () => {
    const bad = { get a() { throw new Error("no"); } };
    expect(csvText(["Fact", "Value"], [{ cells: ["Rows", "1,070"], value: 1070 }])).toBe('Fact,Value\r\nRows,"1,070"\r\n');
    expect(csvText(["a"], [{ cells: ["shown"], value: bad }])).toBe("a\r\nshown\r\n");
  });
  it("takes what a column of the script's own shows, not the field it is named after", () => {
    const t = table([{ sold: 2, tags: ["a", "b"], left: null }], { sold: (r) => r.sold * 2, tags: (r) => r.tags.join(" "), left: (r) => r.left ?? "none" }) as ReturnType<typeof spec>;
    expect(csvText(t.columns, t.rows)).toBe("sold,tags,left\r\n4,a b,none\r\n");
    expect(markdownText(t.columns, t.rows)).toContain("| 4 | a b | none |");
  });
  it("is named after the pane", () => {
    expect(fileName("Orders: 2026", "Table", "csv")).toBe("Orders 2026.csv");
    expect(fileName("Array(60)", "Table", "csv")).toBe("Table.csv");
  });
});
