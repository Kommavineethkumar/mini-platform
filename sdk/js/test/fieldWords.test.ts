// These are fictional field names and values; no team, records, reads or writes.
import { describe, expect, it } from "vitest";
import { fieldValue, short } from "../src/fieldWords";

describe("short field values", () => {
  const cut = "a".repeat(38), full = "a".repeat(37);
  it("does not cut a supplementary character in a short text field", () => {
    expect(fieldValue(`${cut}🌱tail`, "text")).toBe(`${cut}…`);
  });
  it("does not cut a supplementary character in a picked record's displayed name", () => {
    expect(fieldValue({ name: `${cut}🌱tail` }, "record")).toBe(`${cut}…`);
  });
  it("keeps a whole supplementary character when it fits the existing limit", () => {
    expect(fieldValue(`${full}🌱tail`, "text")).toBe(`${full}🌱…`);
    expect(fieldValue(`${cut}🌱`, "text")).toBe(`${cut}🌱`);
  });
  it("keeps ordinary normalization and the ellipsis budget", () => {
    expect(short("  one\n  two ", 8)).toBe("one two");
    expect(short("abc def ghi", 8)).toBe("abc def…");
  });
});
