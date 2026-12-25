import { describe, expect, it } from "vitest";
import { missing, missingSaid, readTables, withTable } from "../src/core/openTables";

const pasted = { name: "pasted", file: "" }, sales = { name: "sales", file: "Sales 2026.csv" };

describe("tables that were open in Play", () => {
  it("keeps the newest first and each name once", () => {
    expect(withTable([pasted, sales], sales)).toEqual([sales, pasted]);
    expect(withTable([{ ...sales, file: "old/sales.csv" }], sales)).toEqual([sales]);
    let many = readTables([]);
    for (let i = 0; i < 50; i++) many = withTable(many, { name: `t${i}`, file: "" });
    expect(many).toHaveLength(30); expect(many[0]?.name).toBe("t49");
  });
  it("reads nothing out of what makes no sense", () => {
    for (const v of [null, 5, "x", {}, [null, 5, {}, { name: "" , file: "" }, { name: "a" }]]) expect(readTables(v)).toEqual([]);
  });
  it("knows which one a script stopped for, and says what to do", () => {
    expect(missing("pasted is not defined", [sales, pasted])).toEqual(pasted);
    expect(missing("sale is not defined", [sales, pasted])).toBeNull();
    expect(missing("Cannot read length of nothing", [pasted])).toBeNull();
    expect(missingSaid(pasted)).toBe("Your pasted table was open as pasted, and closed with Moldable. Copy it and paste it here again, then run the script.");
    expect(missingSaid(sales)).toBe("Sales 2026.csv was open as sales, and closed with Moldable. Open it again, then run the script.");
  });
});
