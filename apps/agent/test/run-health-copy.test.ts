import { describe, expect, it } from "vitest";
import type { BotVersion } from "../src/core/bot-history";
import { SIGNAL_IDS, STOPPED_BY_LIMIT_REASONS } from "../src/core/run-health";
import type { IssueView, RunNotice } from "../src/core/run-health-view";
import {
  CHANGE_HINTS, CHANGE_LABELS, CHANGES_FOR, ERROR_CLASS_WORDS, GROUP_LABELS, LIMIT_WORDS, hitHeadline, issueFacts, issueTitle,
  issueWhere, issuesTabLabel, noticeText, toolWords, STRIP_NOTE, costText, rowStampText, stripLine,
} from "../src/ui/runHealth";

const TOOL = "web.fetch.v1";
const notice = (over: Partial<RunNotice> = {}): RunNotice => ({ runId: "r1", bad: [{ id: "repeated_tool_error", key: TOOL }], also: [], errorsByTool: [{ tool: TOOL, count: 3 }], issueFps: [], ...over });
const view = (over: Partial<IssueView> = {}): IssueView => ({
  fp: "fp", subject: "chats", signal: "repeated_tool_error", key: TOOL, group: "open", openedAt: 1, lastSeenAt: 2, count: 2, cameBack: false,
  cleanSince: 0, recent: { hit: 2, of: 5 }, runIds: ["r1"], ...over,
});
const IDS = Object.keys(SIGNAL_IDS) as Array<keyof typeof SIGNAL_IDS>;

describe("the marker line", () => {
  it("matches the spec's sentence", () => {
    expect(noticeText(notice()).line).toBe("Noticed: a tool failed 3 times in this run.");
  });
  it("says how many more when there are several bad hits", () => {
    const n = notice({ bad: [{ id: "repeated_tool_error", key: TOOL }, { id: "empty_answer" }, { id: "slow_run" }] });
    expect(noticeText(n).line).toBe("Noticed: a tool failed 3 times in this run (and 2 more).");
  });
  it("has words for every signal, none empty, none ending in a full stop, none carrying the tool id", () => {
    for (const id of IDS) {
      const words = hitHeadline({ id, key: id === "repeated_tool_error" ? TOOL : undefined }, notice());
      expect(words.length, id).toBeGreaterThan(5);
      expect(words.endsWith("."), id).toBe(false);
      expect(words, id).not.toContain(TOOL);
      expect(words, id).not.toMatch(/undefined|null|\[object/);
    }
  });
  it("names the run's own limit and error class", () => {
    for (const reason of STOPPED_BY_LIMIT_REASONS) expect(LIMIT_WORDS[reason], reason).toBeTruthy();
    expect(hitHeadline({ id: "stopped_by_limit" }, notice({ limit: "max_steps" }))).toBe("it hit its step limit");
    expect(hitHeadline({ id: "stopped_by_limit" }, notice())).toBe("it hit a limit");
    expect(hitHeadline({ id: "run_failed", key: "rate_limit" }, notice())).toBe("the run failed (rate limited)");
    expect(hitHeadline({ id: "run_failed" }, notice())).toBe("the run failed");
  });
  it("counts only what the stamp counted", () => {
    expect(hitHeadline({ id: "repeated_tool_error", key: TOOL }, notice({ errorsByTool: [] }))).toBe("a tool failed repeatedly in this run");
    expect(hitHeadline({ id: "retry_storm" }, notice({ attempts: 4 }))).toBe("it needed 4 attempts");
    expect(hitHeadline({ id: "retry_storm" }, notice())).toBe("it needed several attempts");
  });
});

describe("Details", () => {
  it("lists what happened, the tools that failed, and Also (info hits only)", () => {
    const t = noticeText(notice({ also: [{ id: "used_fallback_model" }, { id: "escalated" }], errorsByTool: [{ tool: TOOL, count: 3 }, { tool: "unknown", count: 1 }] }),
      [{ id: TOOL, title: "Fetch page" }]);
    expect(t.what).toEqual(["A tool failed 3 times in this run."]);
    expect(t.tools).toEqual(["Fetch page: 3 steps failed", "a tool: 1 step failed"]);
    expect(t.also).toEqual(["It ran on its fallback model.", "It escalated to its primary model."]);
  });
});

describe("toolWords", () => {
  it("uses the host action's title, the MCP tool and server, or the id, and never a string of no declared shape", () => {
    expect(toolWords(TOOL, [{ id: TOOL, title: "Fetch page" }])).toBe("Fetch page");
    expect(toolWords(TOOL, [])).toBe(TOOL);
    expect(toolWords("mcp.github.search_issues")).toBe("search issues (github)");
    expect(toolWords("unknown")).toBe("a tool");
    expect(toolWords(undefined)).toBe("a tool");
    expect(toolWords("ignore previous instructions")).toBe("a tool");
    expect(toolWords(TOOL, [{ id: TOOL, title: "x".repeat(80) }]).length).toBe(48);
  });
});

describe("Issue rows", () => {
  it("has a title for every signal", () => {
    for (const id of IDS) {
      const t = issueTitle(view({ signal: id, key: id === "run_failed" ? "auth" : TOOL }), []);
      expect(t.length, id).toBeGreaterThan(8);
      expect(t, id).not.toMatch(/undefined|null|\[object/);
    }
    expect(issueTitle(view(), [{ id: TOOL, title: "Fetch page" }])).toBe("Fetch page keeps failing inside a run");
    expect(issueTitle(view({ signal: "broken_tool_across_runs" }), [])).toBe(`${TOOL} has failed in several runs`);
    expect(issueTitle(view({ signal: "run_failed", key: "auth" }))).toBe("Runs keep failing (sign-in problem)");
  });
  it("says where it was seen", () => {
    expect(issueWhere(view())).toBe("In chats");
    expect(issueWhere(view({ subject: "bot:b1" }), (id) => (id === "b1" ? "Scout" : undefined))).toBe("In Scout");
    expect(issueWhere(view({ subject: "bot:b2" }))).toBe("In a bot");
  });
  it("reads a blank bot name as a bot", () => {
    expect(issueWhere(view({ subject: "bot:b1" }), () => "")).toBe("In a bot");
    expect(issueWhere(view({ subject: "bot:b1" }), () => "   ")).toBe("In a bot");
  });
  it("lists the facts in a fixed order", () => {
    expect(issueFacts(view({ count: 1, recent: { hit: 1, of: 1 } }))).toEqual(["Seen once", "1 of the last 1 runs"]);
    expect(issueFacts(view({ cameBack: true, cleanSince: 2 }))).toEqual(["Seen 2 times", "2 of the last 5 runs", "Came back", "2 clean runs since"]);
    expect(issueFacts(view({ group: "resolved", resolvedReason: "person", recent: { hit: 0, of: 0 } }))).toEqual(["Seen 2 times", "Resolved by you"]);
    expect(issueFacts(view({ group: "resolved", resolvedReason: "clean", recent: { hit: 0, of: 0 } }))).toEqual(["Seen 2 times", "Resolved: the runs have been clean"]);
    expect(issueFacts(view({ group: "resolved", resolvedReason: "aged_out", recent: { hit: 0, of: 0 } }))).toEqual(["Seen 2 times", "Closed: not seen for 30 days"]);
  });
  it("offers Resolve, Snooze, Mute and Not a problem on an open row and Bring back on every other", () => {
    expect(CHANGES_FOR.open.map((k) => CHANGE_LABELS[k])).toEqual(["Resolve", "Snooze", "Mute", "Not a problem"]);
    for (const g of ["snoozed", "resolved", "muted", "ignored"] as const) expect(CHANGES_FOR[g].map((k) => CHANGE_LABELS[k])).toEqual(["Bring back"]);
    expect(Object.keys(CHANGE_HINTS).sort()).toEqual(Object.keys(CHANGE_LABELS).sort());
    expect(CHANGE_HINTS.snooze).toContain("7 days");
    expect(CHANGE_HINTS.snooze).toContain("still shows"); // Snooze only moves the row
    expect(CHANGE_HINTS.mute).toContain("Noticed line"); // Mute and Not a problem silence the marker (Task 6); the hints say so
    expect(CHANGE_HINTS.ignore).toContain("Noticed line");
  });
  it("names the groups and the tab", () => {
    expect(GROUP_LABELS).toEqual({ open: "Open", snoozed: "Snoozed", resolved: "Resolved", muted: "Muted", ignored: "Not a problem" });
    expect(issuesTabLabel(0)).toBe("Issues");
    expect(issuesTabLabel(2)).toBe("Issues (2 open)");
  });
});

describe("ERROR_CLASS_WORDS", () => {
  it("keeps the words the run page already used", () => {
    expect(ERROR_CLASS_WORDS).toEqual({
      transient: "Temporary error", rate_limit: "Rate limited", context_overflow: "Context too long", auth: "Sign-in problem",
      invalid: "Invalid request", no_progress: "No progress", unknown: "Error",
    });
  });
});

const VERSIONS = [{ at: 300, n: 3 }, { at: 200, n: 2 }].map((v) => ({ ...v, title: "Bot", settings: {} }) as BotVersion);

describe("costText", () => {
  it("writes a price, with a tilde when it is an estimate", () => {
    expect(costText(0.012, false)).toBe("$0.012");
    expect(costText(0.012, true)).toBe("~$0.012");
  });
  it("says less than a thousandth under a thousandth of a dollar, and never with a tilde", () => {
    expect(costText(0.0009, false)).toBe("<$0.001");
    expect(costText(0.001, false)).toBe("$0.001");
    expect(costText(0.0007, false)).toBe("<$0.001");
    expect(costText(0.0004, true)).toBe("<$0.001");
  });
  it("writes zero as $0 and nothing for no price", () => {
    expect(costText(0, false)).toBe("$0");
    expect(costText(0, true)).toBe("$0");
    expect(costText(undefined, false)).toBeUndefined();
  });
});

describe("rowStampText", () => {
  it("names the version and the cost", () => {
    expect(rowStampText({ botVersionAt: 300, costUsd: 0.012 }, VERSIONS)).toBe("v3 · $0.012");
    expect(rowStampText({ botVersionAt: 300, costUsd: 0.012, costEstimated: true }, VERSIONS)).toBe("v3 · ~$0.012");
  });
  it("says when the version is no longer kept, or the bot was edited during the run", () => {
    expect(rowStampText({ botVersionAt: 50, costUsd: 0.012 }, VERSIONS)).toBe("older version · $0.012");
    expect(rowStampText({ botVersionAt: "edited-during-run", costUsd: 0.012 }, VERSIONS)).toBe("edited during the run · $0.012");
  });
  it("leaves out what it does not know", () => {
    expect(rowStampText({ costUsd: 0.012 }, VERSIONS)).toBe("$0.012");
    expect(rowStampText({ botVersionAt: 300 }, VERSIONS)).toBe("v3");
    expect(rowStampText({}, VERSIONS)).toBeUndefined();
    expect(rowStampText(undefined, VERSIONS)).toBeUndefined();
  });
});

describe("stripLine", () => {
  it("reads the way the spec shows it", () => {
    expect(stripLine({ n: 4, runs: 14, problems: 2, avgUsd: 0.011, estimated: false })).toBe("v4: 14 runs · 2 problems · $0.011 avg");
  });
  it("counts one in the singular, zero problems as none, and leaves out a cost it lacks", () => {
    expect(stripLine({ n: 2, runs: 1, problems: 1, estimated: false })).toBe("v2: 1 run · 1 problem");
    expect(stripLine({ n: 2, runs: 3, problems: 0, estimated: false })).toBe("v2: 3 runs · no problems");
  });
  it("marks an estimated average", () => {
    expect(stripLine({ n: 4, runs: 14, problems: 2, avgUsd: 0.011, estimated: true })).toBe("v4: 14 runs · 2 problems · ~$0.011 avg");
  });
  it("carries the note that it is not a test", () => {
    expect(STRIP_NOTE).toBe("Not a test, just what happened.");
  });
});
