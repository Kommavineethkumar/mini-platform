import { describe, expect, it } from "vitest";
import type { ActivityEvent } from "@mini/types";
import { csvCell, fileName, plainLine, sheetTime, toReport, toTable, type ExportWords } from "./exportFile";

const T = new Date(2026, 11, 26, 14, 5, 9).getTime();
let n = 0;
const ev = (ago: number, summary: string, o: Partial<ActivityEvent> = {}): ActivityEvent => ({ id: `e${++n}`, at: T - ago, actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, task: "r1", appId: "dev.mini.notes", kind: "action.invoke", summary, result: "ok", detail: {}, ...o });
const words: ExportWords = { names: { "dev.mini.notes": "Notes" }, line: (e) => e.summary, title: (s) => (s.task ? "Plan the trip" : "You in Notes"), workspace: () => "Home, or so" };

describe("Activity as a spreadsheet", () => {
  it("has a row for each event, and quotes what needs it", () => {
    const t = toTable([ev(0, 'Say "hi", twice', { context: { workspace: "w" } as ActivityEvent["context"] })], words);
    expect(t.startsWith("\uFEFFTime,Who,App,What,Result,Workspace,Task\r\n")).toBe(true);
    expect(t).toContain('2026-12-26 14:05:09,Agent,Notes,"Say ""hi"", twice",Done,"Home, or so",r1\r\n');
  });
  it("never lets words from the log run as a formula", () => {
    expect(csvCell('=HYPERLINK("http://x","y")')).toBe('"\'=HYPERLINK(""http://x"",""y"")"');
    for (const v of ["+1", "-1", "@SUM(A1)", "\tx"]) expect(csvCell(v).replace(/^"/, "")[0]).toBe("'");
    expect(csvCell("a - b")).toBe("a - b");
  });
  it("names files by the day", () => { expect([fileName("csv", T), sheetTime(T)]).toEqual(["mini-activity-20261226.csv", "2026-12-26 14:05:09"]); });
});

describe("Activity as a report", () => {
  it("sums up, says what went wrong, then tells each day's jobs", () => {
    const you: Partial<ActivityEvent> = { actor: { kind: "user" }, task: undefined };
    const r = toReport([ev(0, "Write"), ev(60_000, "Read", { result: "error" }), ev(120_000, "Write"), ev(86_400_000, "Pin a note", you)], words, { filters: "Notes", capped: false, now: T });
    expect(r).toContain("Only: Notes");
    expect(r).toContain("- 4 things happened, in 1 agent task and 1 other job.\n- 1 did not work.");
    expect(r).toMatch(/## What did not go through\n\n- Today .+: Read \(Agent, Notes\)\. Failed\./);
    expect(r).toMatch(/### Today\n\n- .+: \*\*Plan the trip\*\* \(3 steps, 2 min, 1 did not work\)\. Write 2 times; Read\.\n\n### Yesterday\n\n- .+: Pin a note \(You, Notes\)/);
  });
  it("lets nothing from the log become a link or a heading, and says when it is not everything", () => {
    expect(plainLine("# [x](http://y)\n![z]")).toBe("\\# \\[x\\](http://y) \\!\\[z\\]");
    expect(toReport([ev(0, "a")], words, { filters: "", capped: true, now: T })).toContain("There is more in Mini.");
  });
});
