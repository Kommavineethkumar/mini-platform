import { describe, expect, it } from "vitest";
import { MARKDOWN_ROWS, markdownText } from "../src/core/tableText";
import { table } from "../src/core/views";

const spec = (rows: unknown[]) => table(rows) as Extract<ReturnType<typeof table>, { kind: "table" }>;
const cell = (text: string) => markdownText(["a"], [{ cells: [text], value: null }]).split("\n")[2];

describe("a table as Markdown", () => {
  it("has a line for each row, and numbers down their right edge", () => {
    const t = spec([{ city: "Oslo", sold: 1234.5, note: null }, { city: "Rome", sold: 7 }]);
    expect(markdownText(t.columns, t.rows, [false, true, false])).toBe("| city | sold | note |\n| --- | ---: | --- |\n| Oslo | 1234.5 |  |\n| Rome | 7 |  |\n");
  });
  it("keeps a cell in its place, whatever is in it", () => {
    expect(cell("a|b")).toBe("| a\\|b |");
    expect(cell("a\\|b")).toBe("| a\\\\\\|b |");
    expect(cell("one\ntwo\r\nthree\rfour\n")).toBe("| one<br>two<br>three<br>four |");
    expect(markdownText(["x|y\nz"], []).split("\n")[0]).toBe("| x\\|y<br>z |");
  });
  it("shows what Markdown would take as its own, and leaves plain words plain", () => {
    expect(cell("*a* `b` <i> __init__ &lt; [x](y)")).toBe("| \\*a\\* \\`b\\` \\<i> \\_\\_init\\_\\_ \\&lt; [x\\](y) |");
    expect(cell("order_id, née_e, R&D, 5-6 [ok]")).toBe("| order_id, née_e, R&D, 5-6 [ok] |");
  });
  it("holds a long value whole, and stops at its most rows", () => {
    const long = "x".repeat(400);
    expect(markdownText(["n"], spec([{ n: long }]).rows)).toContain(long);
    const t = spec(Array.from({ length: MARKDOWN_ROWS + 5 }, (_, n) => ({ n })));
    expect(markdownText(t.columns, t.rows).trimEnd().split("\n")).toHaveLength(MARKDOWN_ROWS + 2);
  });
});
