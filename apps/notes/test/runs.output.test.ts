// What a step answered, made readable: long text is cut whole lines first, and epoch-millisecond time fields read as dates.
import { describe, expect, it } from "vitest";
import { CLIP_LINES, clipText, fieldValue } from "../src/runs/Output";

describe("run output helpers", () => {
  it("cuts long text on whole lines and leaves short text alone", () => {
    expect(clipText("one\ntwo")).toBeNull();
    const long = Array.from({ length: CLIP_LINES + 3 }, (_, i) => `line ${i}`).join("\n");
    const cut = clipText(long);
    expect(cut?.split("\n")).toHaveLength(CLIP_LINES);
    expect(cut?.endsWith("…")).toBe(true);
  });

  it("reads a time field in epoch milliseconds as a date, and nothing else", () => {
    const ms = String(Date.UTC(2026, 11, 12, 8, 0));
    expect(fieldValue("created at", ms)).toBe(new Date(Number(ms)).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }));
    expect(fieldValue("updatedAt", ms)).not.toBe(ms);
    expect(fieldValue("id", ms)).toBe(ms);
    expect(fieldValue("created at", "yesterday")).toBe("yesterday");
    expect(fieldValue("chat", "1234567890123")).toBe("1234567890123");
  });
});
