import { describe, expect, it } from "vitest";
import { dayOf, looksLikeDay, readDays } from "./days";

const one = (cell: string, dayFirst?: boolean) => readDays([cell], dayFirst).days[0];

describe("days in a table", () => {
  it("reads the ways other tools write a day", () => {
    for (const cell of ["2026-12-24", "2026/12/24", "20261224", "2026-12-24T09:40:00Z", "2026-12-24 09:40", "24.12.2026", "24.12.26", "24/12/2026", "24-12-26", "24 Dec 2026", "24-Dec-2026", "24th December 2026", "Dec 24, 2026", "December 24 2026", "Thu, 24 Dec 2026", "Thursday, December 24, 2026"]) expect(one(cell), cell).toBe("2026-12-24");
  });
  it("reads two digits of a year that has been as that year", () => {
    for (const cell of ["31/12/99", "31.12.99", "31 Dec 99"]) expect(one(cell), cell).toBe("1999-12-31");
    expect(one("31/12/69")).toBe("2069-12-31");
  });
  it("takes no day the calendar does not have, and nothing that is not a day", () => {
    expect(one("2026-02-30")).toBeNull();
    expect(looksLikeDay("2026-02-30")).toBe(true);
    for (const cell of ["", "15", "12.50", "24 Foo 2026", "=1+1", "__proto__", " ".repeat(100_000), "1/2", "0/0/0000"]) expect(one(cell), cell).toBeNull();
    expect(dayOf(2027, 2, 29)).toBeNull();
  });
  it("lets one cell settle which number is the day, for the whole column", () => {
    expect(readDays(["03/12/2026", "24/12/2026"])).toEqual({ days: ["2026-12-03", "2026-12-24"], dayFirst: true });
    expect(readDays(["03/12/2026", "12/24/2026"])).toEqual({ days: ["2026-03-12", "2026-12-24"], dayFirst: false });
  });
  it("asks when nothing settles it, and goes by the answer", () => {
    expect(readDays(["03/12/2026"], undefined, false)).toEqual({ days: ["2026-03-12"], dayFirst: false, unclear: { text: "03/12/2026", date: "2026-03-12" } });
    expect(readDays(["03/12/2026"], true)).toMatchObject({ days: ["2026-12-03"], unclear: { date: "2026-12-03" } });
    expect(readDays(["05/05/2026"]).unclear).toBeUndefined();
  });
});
