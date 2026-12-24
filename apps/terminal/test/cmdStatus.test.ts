import { describe, expect, it } from "vitest";
import { cmdPill, commandAlert, elapsed, outputText, took, withTimes } from "../src/cmdStatus";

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

describe("a command read back from the screen", () => {
  it("takes its times from the host, and gives none without them", () => {
    const ran = { since: 90_000, took: 0, exit: 0, readBack: "end" as const };
    expect(withTimes(ran, { cmdFrom: 10_000, cmdTo: 40_000 })).toEqual({ since: 10_000, took: 30_000, exit: 0 });
    expect(withTimes(ran, { cmdFrom: 10_000 })).toBe(ran);
    expect(withTimes({ since: 90_000, readBack: "start" }, { cmdFrom: 10_000 })).toEqual({ since: 10_000 });
    expect(withTimes({ since: 90_000 }, { cmdFrom: 10_000 })).toEqual({ since: 90_000 });
    expect(cmdPill(ran, 100_000).text).toBe("Done");
    expect(cmdPill({ since: 90_000, readBack: "start" }, 100_000).text).toBe("Running");
    expect(commandAlert(ran, 0, 990_000, false, "zsh")).toBeNull();
  });
});

describe("last command's output", () => {
  it("keeps the lines, without trailing spaces or blank edges", () => {
    expect(outputText(["", "a  ", "", "b", "   ", ""])).toBe("a\n\nb");
    expect(outputText(["", " "])).toBe("");
  });
});

describe("long command alert", () => {
  it("alerts only for a long command you were not watching", () => {
    expect(commandAlert({ since: 0 }, 0, 10_000, false, "zsh")).toBeNull();
    expect(commandAlert({ since: 0 }, 0, 60_000, true, "zsh")).toBeNull();
    expect(commandAlert({ since: 0 }, null, 60_000, false, "zsh")).toBeNull();
    expect(commandAlert({ since: 0 }, 1, 65_000, false, "zsh")).toMatchObject({ name: "command.finished", data: { exit: 1, took: "1m 5s" }, fallback: { priority: "high" } });
  });
});
