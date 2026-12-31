import { describe, expect, it } from "vitest";
import { hoursToCsv } from "../src/hoursCsv";

describe("hoursToCsv", () => {
  it("leads with the planning columns and quotes commas, quotes and newlines", () => {
    const csv = hoursToCsv([{ id: "a", intention: 'Draft, "v2"\nthen ship', date: "2026-12-17", startTime: "09:00" }]);
    expect(csv).toBe('\uFEFF"date","startTime","intention","id"\r\n"2026-12-17","09:00","Draft, ""v2""\nthen ship","a"');
  });
  it("keeps text that starts like a formula as text, but leaves numbers alone", () => {
    const csv = hoursToCsv([{ id: "b", intention: "=SUM(A1)", output: "-done", value: -3 }]);
    expect(csv.split("\r\n")[1]).toBe(`"'=SUM(A1)","'-done","b","-3"`);
  });
  it("fills missing fields with empty cells", () => {
    expect(hoursToCsv([{ id: "a" }, { id: "b", date: "2026-12-16" }]).split("\r\n").slice(1)).toEqual(['"","a"', '"2026-12-16","b"']);
  });
  it("names the project of an hour, in a column of its own only where one has any", () => {
    const rows = [{ id: "a", date: "2026-12-30", intention: "Write", projectId: "p1" }, { id: "b", date: "2026-12-31", intention: "Rest" }];
    expect(hoursToCsv(rows, (r) => (r.projectId === "p1" ? "New site" : undefined)).slice(1).split("\r\n")).toEqual(['"date","intention","project","id","projectId"', '"2026-12-30","Write","New site","a","p1"', '"2026-12-31","Rest","","b",""']);
    expect(hoursToCsv([rows[1]!], () => undefined)).not.toContain('"project"');
  });
});
