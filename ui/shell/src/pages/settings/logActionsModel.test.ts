import { describe, expect, it } from "vitest";
import { copiedMessage, copyText, parseLogs } from "./logActionsModel";

describe("log actions", () => {
  it("reads the host reply defensively", () => {
    expect(parseLogs(null)).toEqual({ dir: "", files: [], lines: [] });
    const r = parseLogs({ dir: "/l", files: [{ name: "mini.log", bytes: 5 }, { nope: 1 }], lines: ["a", 3, "b"] });
    expect(r).toEqual({ dir: "/l", files: [{ name: "mini.log", bytes: 5 }], lines: ["a", "b"] });
  });
  it("puts a header above the lines", () => {
    const t = copyText({ dir: "/l", files: [], lines: ["a", "b"] }, "0.9.0");
    expect(t).toBe("Mini log, last 2 lines (Mini 0.9.0). Secrets are removed.\na\nb\n");
  });
  it("says so when there is nothing", () => {
    expect(copiedMessage({ dir: "", files: [], lines: [] })).toBe("There are no log lines yet.");
    expect(copiedMessage({ dir: "", files: [], lines: ["x", "y"] })).toBe("Copied the last 2 lines.");
    expect(copiedMessage({ dir: "", files: [], lines: ["x"] })).toBe("Copied the last 1 line.");
  });
});
