import { describe, expect, it } from "vitest";
import { cmdPill, elapsed, outputText, took } from "../src/cmdStatus";

describe("command status pill", () => {
  it("shows a running clock", () => {
    expect(elapsed(7_400)).toBe("0:07");
    expect(elapsed(125_000)).toBe("2:05");
    expect(elapsed(3_723_000)).toBe("1:02:03");
    expect(cmdPill({ since: 1_000 }, 13_000)).toMatchObject({ text: "Running 0:12", kind: "progress" });
  });
  it("says how a finished command ended and how long it took", () => {
    expect(took(400)).toBe("under 1s");
    expect(took(125_000)).toBe("2m 5s");
    expect(cmdPill({ since: 0, took: 3_000, exit: 0 }, 9_000)).toMatchObject({ text: "Done · 3s", kind: "ok" });
    const failed = cmdPill({ since: 0, took: 61_000, exit: 2 }, 0);
    expect(failed).toMatchObject({ text: "Failed · 1m 1s", kind: "danger" });
    expect(failed.tip).toContain("exit code 2");
    expect(cmdPill({ since: 0, took: 0, exit: null }, 0).kind).toBe("neutral");
  });
});

describe("last command's output", () => {
  it("keeps the lines, without trailing spaces or blank edges", () => {
    expect(outputText(["", "a  ", "", "b", "   ", ""])).toBe("a\n\nb");
    expect(outputText(["", " "])).toBe("");
  });
});
