import { describe, expect, it } from "vitest";
import { THRESHOLDS, factsOf, isTrackedToolId } from "../src/core/run-health";
import { evaluateRules } from "../src/core/run-health-rules";
import { REPORT_KINDS, REPORT_KIND_WORDS, cleanNote, isReportKind, reportScopeOf, reportsOf } from "../src/core/run-health-reports";
import type { Conversation, Run, Step } from "../src/core/types";
import { REPORT_ISSUE, SELF_NOTE_TOOLS } from "../src/core/virtual-names";

const conv = { id: "c1", bot: true } as unknown as Conversation;
const step = (o: Partial<Step> = {}) => ({ kind: "tool", action: "files.read.v1", title: "t", status: "ok", startedAt: 1, ...o }) as unknown as Step;
const report = (o: Partial<Step> = {}) =>
  step({ action: REPORT_ISSUE, virtualKind: "report", input: { kind: "tool_broken", note: "it failed" }, ...o });
const run = (steps: Step[]) =>
  ({ id: "r1", conversationId: "c1", title: "t", status: "done", startedAt: 1000, endedAt: 4000, steps, segments: [{ type: "text", text: "ok" }] }) as unknown as Run;

describe("cleanNote", () => {
  it("drops control characters, folds white space and trims", () => {
    expect(cleanNote("  The  \n tool\tfailed \u0007 twice ")).toBe("The tool failed twice");
  });
  it("drops a bidi override", () => {
    expect(cleanNote("pay \u202Egnp.exe\u202C now")).toBe("pay gnp.exe now");
  });
  it("drops zero-width and byte-order-mark characters", () => {
    expect(cleanNote("a\u200Bb\u200Dc\uFEFFd")).toBe("abcd");
  });
  it("gives an empty string for a note of format characters only", () => {
    expect(cleanNote("\u202E\u200B")).toBe("");
  });
  it("still folds a line separator and a no-break space to one space", () => {
    expect(cleanNote("one\u2028two\u00A0three")).toBe("one two three");
  });
  it("gives an empty string for anything but a string", () => {
    for (const v of [undefined, 5, {}, null, ["x"]]) expect(cleanNote(v)).toBe("");
  });
  it("cuts to 280 characters, and a note of exactly 280 is unchanged", () => {
    expect(cleanNote("a".repeat(300))).toHaveLength(280);
    expect(cleanNote("b".repeat(280))).toBe("b".repeat(280));
  });
  it("cuts by code point, never leaving half a pair", () => {
    const out = cleanNote("\u{1F600}".repeat(281));
    expect([...out].length).toBe(280);
    expect(out).toBe([...out].join(""));
  });
  it("keeps markup as text: escaping is the renderer's job", () => {
    expect(cleanNote("<b>x</b>")).toBe("<b>x</b>");
  });
});

describe("report kinds", () => {
  it("are the spec's closed list in order", () => {
    expect([...REPORT_KINDS]).toEqual(["missing_context", "tool_broken", "instruction_unclear", "blocked", "other"]);
    expect(isReportKind("blocked")).toBe(true);
    expect(isReportKind("bogus")).toBe(false);
    expect(isReportKind(undefined)).toBe(false);
  });
});

describe("reportsOf", () => {
  it("returns only valid report steps, oldest first, with their step ids", () => {
    const out = reportsOf(run([
      report({ id: "s1", input: { kind: "blocked", note: "no  access" } }),
      step({ id: "s2", virtualKind: "fanout" }),
      step({ id: "s3", input: { kind: "bogus", note: "x" } }),
      report({ id: "s4", input: null }),
      report({ id: "s5", input: { kind: "bogus", note: "x" } }),
      report({ id: "s6", input: { kind: "other", note: "later" } }),
    ]));
    expect(out).toEqual([
      { kind: "blocked", note: "no access", stepId: "s1" },
      { kind: "other", note: "later", stepId: "s6" },
    ]);
  });
  it("cleans a stored note again on read", () => {
    expect(reportsOf({ steps: [{ id: "s1", virtualKind: "report", input: { kind: "other", note: "hi\u202Eevil" } }] })).toEqual([
      { kind: "other", note: "hievil", stepId: "s1" },
    ]);
  });
  it("is empty for a run with no steps", () => {
    expect(reportsOf({})).toEqual([]);
  });
});

describe("reportScopeOf", () => {
  it("is bots by default, off with run health off, all only when chats are on", () => {
    expect(reportScopeOf(undefined)).toBe("bots");
    expect(reportScopeOf({ runHealth: false, reportIssueChats: true })).toBe("off");
    expect(reportScopeOf({ runHealth: true, reportIssueChats: true })).toBe("all");
    expect(reportScopeOf({ reportIssueChats: false })).toBe("bots");
  });
});

describe("limits and registration", () => {
  it("keeps the starting values in THRESHOLDS", () => {
    expect(THRESHOLDS.reportsPerRun).toBe(3);
    expect(THRESHOLDS.reportNoteChars).toBe(280);
  });
  it("is a self note and never a tracked tool id", () => {
    expect(SELF_NOTE_TOOLS.has("report_issue")).toBe(true);
    expect(isTrackedToolId("report_issue")).toBe(false);
  });
});

describe("a report never changes a stamp", () => {
  it("leaves the facts and the signals exactly as they were, even for three identical reports", () => {
    const work = [step({ status: "error" }), step({ action: "web.fetch.v1" })];
    const plain = run(work);
    const reported = run([...work, report(), report(), report()]);
    expect(factsOf(reported, conv)).toEqual(factsOf(plain, conv));
    expect(factsOf(reported, conv).loopTool).toBeUndefined();
    expect(evaluateRules(factsOf(reported, conv), [])).toEqual(evaluateRules(factsOf(plain, conv), []));
  });

  it("has a plain-language summary word for every kind, never the note", () => {
    expect(Object.keys(REPORT_KIND_WORDS).sort()).toEqual([...REPORT_KINDS].sort());
    expect(REPORT_KIND_WORDS.tool_broken).toBe("a tool is broken");
    for (const kind of REPORT_KINDS) expect(REPORT_KIND_WORDS[kind]).toMatch(/^[a-z ]+$/);
  });
});
