import { describe, expect, it } from "vitest";
import { dayOrder, makeDay, readDay } from "./day";

describe("days in a file", () => {
  it("reads the ways files write a day", () => {
    for (const t of ["2026-03-12", "2026/3/12", "20260312", "12.3.2026", "12 Mar 2026", "12-March-26", "March 12, 2026", "Thursday, March 12, 2026", "2026-03-12T09:30:00Z", "2026-03-12 09:30", "12th March 2026"]) expect([t, readDay(t, false)]).toEqual([t, "2026-03-12"]);
    expect(readDay("03/12/2026", true)).toBe("2026-12-03");
    expect(readDay("03/12/2026", false)).toBe("2026-03-12");
    expect(readDay("1/2/99", true)).toBe("1999-02-01");
  });
  it("refuses what is no day", () => {
    for (const t of ["", "soon", "2026-02-30", "31/31/2026", "0000-01-01", "12 Foo 2026", "=1+1", "9".repeat(5000)]) expect(readDay(t, true)).toBeNull();
    expect(makeDay(2028, 2, 29)).toBe("2028-02-29");
    expect(makeDay(2027, 2, 29)).toBeNull();
  });
  it("lets the column say which number is the day", () => {
    expect(dayOrder(["03/12/2026", "25/12/2026"])).toEqual({ dayFirst: true });
    expect(dayOrder(["03/12/2026", "12/25/2026"])).toEqual({ dayFirst: false });
    expect(dayOrder(["", "05/05/2026", "03/12/2026"])).toEqual({ dayFirst: null, unclear: "03/12/2026" });
    expect(dayOrder(["2026-01-01", "x"])).toEqual({ dayFirst: null });
  });
});
