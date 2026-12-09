import { describe, expect, it } from "vitest";
import {
  accountCounts, accountHeadline, addEntry, ANSWER_WINDOW_MS, dndCounts, dndDiff, dndForEarlyEnd, dndForStart, entryAction, minutesText,
  noticeVerdict, QUIET_MAX, requestFrom, requestStateOf, requestVerdict, type QuietAccount, type QuietEntry,
} from "./quietHourModel";

const names: Record<string, string> = { "dev.mini.agent": "Agent", "dev.mini.mail": "Mail" };
const appName = (id: string) => names[id] ?? id;
const agentAsk = (task?: string) => ({ actor: { kind: "agent" as const, runId: "r1", appId: "dev.mini.agent" }, task });

const entry = (over: Partial<QuietEntry>): QuietEntry => ({ id: "x", kind: "notice", outcome: "held", from: "Mini", text: "t", at: 0, ...over });
const account = (over: Partial<QuietAccount>): QuietAccount => ({ startedAt: 0, endedAt: 60 * 60_000, plannedEnd: 60 * 60_000, endedBy: "time", entries: [], dropped: 0, dndHeld: [], requestState: {}, ...over });

describe("quiet hour: what comes through", () => {
  it("holds a notice unless it answers your own click or key press from just before", () => {
    expect(noticeVerdict(null, 10_000)).toEqual({ outcome: "held" });
    expect(noticeVerdict(10_000 - ANSWER_WINDOW_MS - 1, 10_000)).toEqual({ outcome: "held" });
    const v = noticeVerdict(9_000, 10_000);
    expect(v.outcome).toBe("through");
    expect(v.why).toMatch(/just done/);
    // A clock that went backwards is not an answer.
    expect(noticeVerdict(11_000, 10_000).outcome).toBe("held");
  });

  it("lets a request through only when it holds up a task whose app is working, and says which", () => {
    const working = new Set(["dev.mini.agent"]);
    const v = requestVerdict(agentAsk("t1"), working, appName);
    expect(v.outcome).toBe("through");
    expect(v.why).toBe("It holds up a task that is running in Agent, which cannot go on without your answer.");
    expect(requestVerdict(agentAsk(undefined), working, appName).outcome).toBe("held");
    expect(requestVerdict(agentAsk("t1"), new Set(), appName).outcome).toBe("held");
    expect(requestVerdict({ actor: { kind: "external", agentId: "a", name: "Claude Desktop" }, task: "t1" }, working, appName).outcome).toBe("held");
  });

  it("names who asked", () => {
    expect(requestFrom(agentAsk("t"), appName)).toBe("Agent");
    expect(requestFrom({ actor: { kind: "app", appId: "dev.mini.mail" } }, appName)).toBe("Mail");
    expect(requestFrom({ actor: { kind: "external", agentId: "a", name: "Claude Desktop" } }, appName)).toBe("Claude Desktop");
    expect(requestFrom({ actor: { kind: "system" } }, appName)).toBe("Mini");
  });

  it("keeps the newest entries and counts what it dropped", () => {
    let list: QuietEntry[] = [];
    let dropped = 0;
    for (let i = 0; i < QUIET_MAX + 3; i++) ({ list, dropped } = addEntry(list, entry({ id: `e${i}` }), dropped));
    expect(list).toHaveLength(QUIET_MAX);
    expect(dropped).toBe(3);
    expect(list[0]!.id).toBe("e3");
  });
});

describe("quiet hour: Do Not Disturb", () => {
  it("turns it on for the hour unless it is already on for at least as long", () => {
    expect(dndForStart({ kind: "off" }, 0, 3_600_000)).toEqual({ ms: 3_600_000 });
    expect(dndForStart({ kind: "on" }, 0, 3_600_000)).toBeNull();
    expect(dndForStart({ kind: "timed", until: 4_000_000 }, 0, 3_600_000)).toBeNull();
    expect(dndForStart({ kind: "timed", until: 1_000_000 }, 0, 3_600_000)).toEqual({ ms: 3_600_000 });
  });

  it("puts it back as it stood when the hour ends early", () => {
    expect(dndForEarlyEnd({ kind: "off" }, 100)).toEqual({ on: false });
    expect(dndForEarlyEnd({ kind: "on" }, 100)).toBeNull();
    expect(dndForEarlyEnd({ kind: "timed", until: 500 }, 100)).toEqual({ on: true, ms: 400 });
    expect(dndForEarlyEnd({ kind: "timed", until: 50 }, 100)).toEqual({ on: false });
  });

  it("counts what the host held over the hour, never going negative after a restart", () => {
    const before = dndCounts([{ appId: "a", name: "Mail", dropped: { dnd: 4, interval: 9 } }, { appId: "b", name: "News", dropped: { dnd: 10 } }]);
    const after = dndCounts([{ appId: "a", name: "Mail", dropped: { dnd: 7 } }, { appId: "b", name: "News", dropped: { dnd: 2 } }, { appId: "c", name: "Cal", dropped: {} }]);
    expect(dndDiff(before, after)).toEqual([{ appId: "a", name: "Mail", n: 3 }, { appId: "b", name: "News", n: 2 }]);
  });
});

describe("quiet hour: the account", () => {
  it("says plainly when nothing arrived", () => {
    expect(accountHeadline(account({}))).toBe("1 hour quiet. Nothing arrived, so nothing was held back.");
  });

  it("starts with a capital when the hour ended within its first minute", () => {
    const a = account({});
    expect(accountHeadline({ ...a, endedAt: a.startedAt + 20_000 })).toBe("Less than a minute quiet. Nothing arrived, so nothing was held back.");
  });

  it("counts what was held, what came through and what still waits", () => {
    const a = account({
      endedAt: 25 * 60_000,
      entries: [
        entry({ id: "1", outcome: "held" }),
        entry({ id: "2", kind: "request", outcome: "held", requestId: "q1" }),
        entry({ id: "3", kind: "request", outcome: "through", requestId: "q2", why: "w" }),
      ],
      requestState: { q1: "waiting", q2: "approved" },
      dndHeld: [{ appId: "m", name: "Mail", n: 2 }],
    });
    expect(accountCounts(a)).toEqual({ held: 2, through: 1, waiting: 1, dnd: 2 });
    expect(accountHeadline(a)).toBe("25 minutes quiet. Mini held back 2 things, and Do Not Disturb held 2 alerts from apps. 1 thing came through, each with its reason below. 1 request is still waiting for your answer.");
  });

  it("reads a request's fate from the host's record", () => {
    expect(requestStateOf(undefined, true)).toBe("waiting");
    expect(requestStateOf(undefined, false)).toBe("gone");
    expect(requestStateOf({ status: "expired", kind: "action" }, false)).toBe("expired");
    expect(requestStateOf({ status: "denied", decision: "deny", kind: "action" }, false)).toBe("denied");
    expect(requestStateOf({ status: "allowed", decision: "allow_once", kind: "action" }, false)).toBe("approved");
    expect(requestStateOf({ status: "allowed", decision: "answer", kind: "question" }, false)).toBe("answered");
  });

  it("offers a held notice's action only while it is still good", () => {
    const run = () => {};
    expect(entryAction({}, 0)).toBeNull();
    expect(entryAction({ action: "Undo", onAction: run, actionUntil: 10 }, 5)).toEqual({ live: true });
    expect(entryAction({ action: "Undo", onAction: run, actionUntil: 10 }, 11)).toEqual({ live: false, why: "Undo ran out while you were quiet." });
  });

  it("writes lengths of time in words", () => {
    expect(minutesText(20_000)).toBe("less than a minute");
    expect(minutesText(60_000)).toBe("1 minute");
    expect(minutesText(90 * 60_000)).toBe("1 hour 30 minutes");
  });
});
