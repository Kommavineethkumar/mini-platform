// @vitest-environment node
// Run health failure alerts, the pure part: what is new, what is throttled, what the text says (no store, no host).
import { describe, expect, it } from "vitest";
import { MAX_DEAD_LETTERS } from "../src/core/bot-engine";
import { THRESHOLDS } from "../src/core/run-health";
import {
  ALERT_KINDS, alertBotKey, alertText, ALERT_DEVICE_KEY, botAlertStateOf, deviceAlertStateOf, isUnattendedFailure, needsAPerson,
  planBotAlert, planDevice, type AlertCandidate, type BotAlertState, type DeviceAlertState,
} from "../src/core/run-health-alerts";
import { isNewerValue } from "../src/core/run-health-records";
import type { DeadLetterEntry, Run } from "../src/core/types";

const H = 3_600_000;
const now = 10 * H;
const bot = { id: "b1", title: "Scout" };

describe("alert THRESHOLDS", () => {
  it("holds the ten alert constants", () => {
    expect(THRESHOLDS).toMatchObject({
      alertIssueMs: 21_600_000, alertBotMs: 3_600_000, alertDeviceMax: 4, alertDeviceMs: 3_600_000,
      alertDeadLettersKept: 200, alertRunsKept: 10, alertTitleChars: 40,
      alertBudgetMs: 2_000, alertSweepBudgetMs: 10_000, alertShowMs: 30_000,
    });
  });
  it("remembers at least as many dead letters as the bot engine keeps", () => {
    expect(THRESHOLDS.alertDeadLettersKept).toBeGreaterThanOrEqual(MAX_DEAD_LETTERS);
  });
});

describe("isUnattendedFailure", () => {
  const failed = (extra: Partial<Run>) => ({ status: "error", ...extra }) as Run;
  it.each(["trigger:t1", "event:e1", "mail:m1", "task:k1", "handoff:h1", "queued:q1", "schedule", "event", "webhook", "heartbeat", "mention", "trigger"])(
    "is true for an errored run started by %s", (triggerSource) => {
      expect(isUnattendedFailure(failed({ triggerSource }))).toBe(true);
    });
  it.each([undefined, "replay:r1", "deadletter:d1", "test", "", "event:", "triggered", "anything else"])(
    "is false when the source is %j (a person's, or unknown)", (triggerSource) => {
      expect(isUnattendedFailure(failed({ triggerSource }))).toBe(false);
    });
  it.each(["done", "stopped", "interrupted", "waiting"])("is false for a %s run", (status) => {
    expect(isUnattendedFailure({ status, triggerSource: "schedule" } as Run)).toBe(false);
  });
  it("is false for dry, ephemeral and sub-agent runs", () => {
    expect(isUnattendedFailure(failed({ triggerSource: "schedule", dryRun: true }))).toBe(false);
    expect(isUnattendedFailure(failed({ triggerSource: "schedule", ephemeral: true }))).toBe(false);
    expect(isUnattendedFailure(failed({ triggerSource: "schedule", parentRunId: "p1" }))).toBe(false);
  });
});

describe("needsAPerson", () => {
  const entry = (e: Partial<DeadLetterEntry>) => e as DeadLetterEntry;
  it("is true for a failed run kept for a retry, and for a retry that ended without proof", () => {
    expect(needsAPerson(entry({ status: "pending", attempts: 1 }))).toBe(true);
    expect(needsAPerson(entry({ status: "retrying", attempts: 1, outcomeUnknown: { at: 1, error: "x" } }))).toBe(true);
  });
  it("is false for a held entry, a retry in progress, and closed entries", () => {
    expect(needsAPerson(entry({ status: "pending", attempts: 0 }))).toBe(false);
    expect(needsAPerson(entry({ status: "retrying", attempts: 1 }))).toBe(false);
    expect(needsAPerson(entry({ status: "resolved", attempts: 1 }))).toBe(false);
    expect(needsAPerson(entry({ status: "discarded", attempts: 1 }))).toBe(false);
  });
});

describe("planBotAlert", () => {
  it("treats the first look as a baseline", () => {
    const r = planBotAlert(undefined, bot, { circuitAt: 500, deadLetterIds: ["d1", "d2"] }, now);
    expect(r.candidate).toBeUndefined();
    expect(r.next.circuitAt).toBe(500);
    expect(r.next.deadLetters).toEqual(["d1", "d2"]);
  });

  it("still alerts for a failed run on the first look", () => {
    const r = planBotAlert(undefined, bot, { deadLetterIds: [], failedRunId: "r1" }, now);
    expect(r.candidate).toEqual({ kind: "run_failed", botId: "b1", botTitle: "Scout" });
    expect(r.next.runs).toEqual(["r1"]);
  });

  it("alerts once for a new circuit opening, and not again for the same one", () => {
    const state: BotAlertState = { v: 1, circuitAt: 500, deadLetters: [], runs: [], sent: {} };
    const seen = { circuitAt: 900, deadLetterIds: [] };
    const first = planBotAlert(state, bot, seen, now);
    expect(first.candidate?.kind).toBe("circuit_opened");
    expect(planBotAlert(first.next, bot, seen, now + 7 * H).candidate).toBeUndefined();
  });

  it("keeps the remembered circuit when the circuit has closed", () => {
    const state: BotAlertState = { v: 1, circuitAt: 900, deadLetters: [], runs: [], sent: {} };
    const r = planBotAlert(state, bot, { circuitAt: undefined, deadLetterIds: [] }, now);
    expect(r.next.circuitAt).toBe(900);
    expect(r.candidate).toBeUndefined();
  });

  it("alerts once for new dead letters, however many, and not for ones already seen", () => {
    const state: BotAlertState = { v: 1, deadLetters: ["d1"], runs: [], sent: {} };
    const r = planBotAlert(state, bot, { deadLetterIds: ["d1", "d2", "d3"] }, now);
    expect(r.candidate?.kind).toBe("dead_letter");
    expect(r.next.deadLetters).toEqual(["d1", "d2", "d3"]);
    expect(planBotAlert(r.next, bot, { deadLetterIds: ["d1", "d2", "d3"] }, now + 7 * H).candidate).toBeUndefined();
  });

  it("remembers up to alertDeadLettersKept ids, newest kept, so 60 pending ids alert once", () => {
    const ids = Array.from({ length: 60 }, (_, i) => `d${i}`);
    const state: BotAlertState = { v: 1, deadLetters: [], runs: [], sent: {} };
    const a = planBotAlert(state, bot, { deadLetterIds: ids }, now);
    expect(a.candidate?.kind).toBe("dead_letter");
    expect(planBotAlert(a.next, bot, { deadLetterIds: ids }, now + 7 * H).candidate).toBeUndefined();
    const many = Array.from({ length: THRESHOLDS.alertDeadLettersKept + 5 }, (_, i) => `x${i}`);
    const b = planBotAlert(state, bot, { deadLetterIds: many }, now);
    expect(b.next.deadLetters).toHaveLength(THRESHOLDS.alertDeadLettersKept);
    expect(b.next.deadLetters.at(-1)).toBe(`x${many.length - 1}`);
  });

  it("gives one candidate per look, the most urgent, and records all three as seen", () => {
    const state: BotAlertState = { v: 1, circuitAt: 1, deadLetters: [], runs: [], sent: {} };
    const r = planBotAlert(state, bot, { circuitAt: 2, deadLetterIds: ["d1"], failedRunId: "r1" }, now);
    expect(r.candidate?.kind).toBe("circuit_opened");
    expect(r.next).toMatchObject({ circuitAt: 2, deadLetters: ["d1"], runs: ["r1"] });
  });

  it("throttles per kind: a circuit alert 5 h ago suppresses, 7 h ago does not", () => {
    const at = (ago: number): BotAlertState => ({ v: 1, circuitAt: 1, deadLetters: [], runs: [], sent: { circuit_opened: now - ago }, lastSentAt: now - ago });
    const seen = { circuitAt: 2, deadLetterIds: [] };
    const held = planBotAlert(at(5 * H), bot, seen, now);
    expect(held.candidate).toBeUndefined();
    expect(held.next.circuitAt).toBe(2);
    expect(planBotAlert(held.next, bot, seen, now + 1).candidate).toBeUndefined();
    expect(planBotAlert(at(7 * H), bot, seen, now).candidate?.kind).toBe("circuit_opened");
  });

  it("throttles per bot: an alert within the hour suppresses a different, less urgent kind", () => {
    const at = (ago: number): BotAlertState => ({ v: 1, circuitAt: 1, deadLetters: [], runs: [], sent: { circuit_opened: now - ago }, lastSentAt: now - ago });
    const seen = { circuitAt: 1, deadLetterIds: ["d1"] };
    expect(planBotAlert(at(30 * 60_000), bot, seen, now).candidate).toBeUndefined();
    expect(planBotAlert(at(61 * 60_000), bot, seen, now).candidate?.kind).toBe("dead_letter");
    const failedRun = { circuitAt: 1, deadLetterIds: [], failedRunId: "r9" };
    expect(planBotAlert(at(30 * 60_000), bot, failedRun, now).candidate).toBeUndefined();
  });

  it("lets the circuit opening through the per-bot hour: a failed run alert 30 minutes ago does not hide it", () => {
    const lessUrgent = (kind: "run_failed" | "dead_letter"): BotAlertState => ({ v: 1, circuitAt: 1, deadLetters: [], runs: [], sent: { [kind]: now - 30 * 60_000 }, lastSentAt: now - 30 * 60_000 });
    const seen = { circuitAt: 2, deadLetterIds: [] };
    for (const kind of ["run_failed", "dead_letter"] as const) {
      const r = planBotAlert(lessUrgent(kind), bot, seen, now);
      expect(r.candidate?.kind).toBe("circuit_opened");
      expect(r.next.sent.circuit_opened).toBe(now);
    }
  });

  it("still keeps the circuit alert to one per 6 h, and the per-bot hour after it", () => {
    const sentNow = planBotAlert({ v: 1, circuitAt: 1, deadLetters: [], runs: [], sent: { run_failed: now - 1000 }, lastSentAt: now - 1000 }, bot, { circuitAt: 2, deadLetterIds: [] }, now).next;
    expect(planBotAlert(sentNow, bot, { circuitAt: 3, deadLetterIds: [] }, now + 30 * 60_000).candidate).toBeUndefined();
    expect(planBotAlert(sentNow, bot, { circuitAt: 2, deadLetterIds: [], failedRunId: "r2" }, now + 30 * 60_000).candidate).toBeUndefined();
  });

  it("remembers failed run ids, newest kept, and never alerts twice for one", () => {
    let state: BotAlertState | undefined;
    for (let i = 0; i < THRESHOLDS.alertRunsKept + 3; i++) {
      state = planBotAlert(state, bot, { deadLetterIds: [], failedRunId: `r${i}` }, now + i * 7 * H).next;
    }
    expect(state?.runs).toHaveLength(THRESHOLDS.alertRunsKept);
    expect(state?.runs.at(-1)).toBe(`r${THRESHOLDS.alertRunsKept + 2}`);
    expect(planBotAlert(state, bot, { deadLetterIds: [], failedRunId: `r${THRESHOLDS.alertRunsKept + 2}` }, now + 99 * H).candidate).toBeUndefined();
  });

  it("does not change the state it was given", () => {
    const state: BotAlertState = { v: 1, deadLetters: ["d1"], runs: [], sent: {} };
    planBotAlert(state, bot, { deadLetterIds: ["d2"], failedRunId: "r1" }, now);
    expect(state).toEqual({ v: 1, deadLetters: ["d1"], runs: [], sent: {} });
  });
});

describe("planDevice", () => {
  it("allows from an empty state with the count asked", () => {
    expect(planDevice(undefined, 2, now)).toEqual({ next: { v: 1, sent: [now], suppressed: 0 }, allowed: true, count: 2 });
  });

  it("allows four in an hour, denies the fifth and counts it as suppressed", () => {
    let state: DeviceAlertState | undefined;
    for (let i = 0; i < 4; i++) {
      const r = planDevice(state, 1, now + i * 60_000);
      expect(r.allowed).toBe(true);
      state = r.next;
    }
    const fifth = planDevice(state, 1, now + 5 * 60_000);
    expect(fifth.allowed).toBe(false);
    expect(fifth.next.suppressed).toBe(1);
  });

  it("allows again once the oldest is over an hour old, reporting what was held back", () => {
    const state: DeviceAlertState = { v: 1, sent: [now, now + 1, now + 2, now + 3], suppressed: 1 };
    const r = planDevice(state, 1, now + H + 1);
    expect(r.allowed).toBe(true);
    expect(r.count).toBe(2);
    expect(r.next.suppressed).toBe(0);
    expect(r.next.sent).toEqual([now + 2, now + 3, now + H + 1]);
  });
});

describe("alertText", () => {
  const c = (kind: AlertCandidate["kind"], botTitle = "Scout"): AlertCandidate => ({ kind, botId: "b1", botTitle });
  it("uses a closed template for one candidate", () => {
    expect(alertText([c("circuit_opened")])).toBe("Scout stopped itself after repeated failures.");
    expect(alertText([c("dead_letter")])).toBe("Scout has a failed run waiting for a retry.");
    expect(alertText([c("run_failed")])).toBe("A run of Scout failed.");
  });
  it("counts two or more things, including ones held back earlier", () => {
    expect(alertText([c("circuit_opened"), c("run_failed")])).toBe("2 things need a look in Agent.");
    expect(alertText([c("run_failed")], 1)).toBe("2 things need a look in Agent.");
    expect(alertText([c("run_failed"), c("run_failed"), c("dead_letter")])).toBe("3 things need a look in Agent.");
  });
  it("clips a long title and collapses whitespace", () => {
    const text = alertText([c("circuit_opened", "x".repeat(100))]);
    expect(text).toBe(`${"x".repeat(THRESHOLDS.alertTitleChars - 1)}… stopped itself after repeated failures.`);
    expect(text.length).toBeLessThanOrEqual(80);
    expect(alertText([c("run_failed", " My \n\t bot  ")])).toBe("A run of My bot failed.");
  });
  it("is always text the host accepts: never half a character, never a control character, at most 80 characters as the host counts them", () => {
    const hostOk = (t: string) => Array.from(t).length <= 80 && !/\p{Cc}/u.test(t) && !/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(t);
    // A clip that lands inside an emoji must not leave a lone surrogate (it is not valid JSON text, and the host rejects the whole activity).
    for (const lead of [37, 38, 39, 40, 41]) {
      const text = alertText([c("circuit_opened", `${"a".repeat(lead)}${"😀".repeat(10)}`)]);
      expect(hostOk(text)).toBe(true);
      expect(text).toMatch(/ stopped itself after repeated failures\.$/);
    }
    // Control characters other than whitespace (NUL, DEL, C1) are not carried into the text.
    const dirty = alertText([c("run_failed", "Sc\u0000ou\u007ft\u0085\u009f")]);
    expect(dirty).toBe("A run of Scout failed.");
    expect(hostOk(dirty)).toBe(true);
    expect(alertText([c("circuit_opened", "\u0000\u007f")])).toBe("A bot stopped itself after repeated failures.");
  });
  it("falls back to a neutral name for an empty title", () => {
    expect(alertText([c("circuit_opened", "  \n ")])).toBe("A bot stopped itself after repeated failures.");
    expect(alertText([c("dead_letter", "")])).toBe("A bot has a failed run waiting for a retry.");
    expect(alertText([c("run_failed", "")])).toBe("A bot run failed.");
  });
});

describe("state validators", () => {
  it("accepts a valid record and refuses garbage", () => {
    const bot1: BotAlertState = { v: 1, circuitAt: 5, deadLetters: ["d"], runs: [], sent: { run_failed: 3 }, lastSentAt: 3 };
    expect(botAlertStateOf(bot1)).toEqual(bot1);
    for (const bad of [undefined, null, 7, "x", {}, { v: 1 }, { ...bot1, deadLetters: [1] }, { ...bot1, circuitAt: "5" }, { ...bot1, sent: null }]) {
      expect(botAlertStateOf(bad)).toBeUndefined();
    }
    const dev: DeviceAlertState = { v: 1, sent: [1, 2], suppressed: 0 };
    expect(deviceAlertStateOf(dev)).toEqual(dev);
    for (const bad of [undefined, null, {}, { v: 1, sent: ["a"], suppressed: 0 }, { v: 1, sent: [], suppressed: "0" }]) {
      expect(deviceAlertStateOf(bad)).toBeUndefined();
    }
  });
  it("leaves a newer version for the caller to report", () => {
    expect(botAlertStateOf({ v: 2, deadLetters: [], runs: [], sent: {} })).toBeUndefined();
    expect(isNewerValue({ v: 2 })).toBe(true);
    expect(deviceAlertStateOf({ v: 2, sent: [], suppressed: 0 })).toBeUndefined();
  });
});

describe("names", () => {
  it("lists the kinds most urgent first and names the storage keys", () => {
    expect(ALERT_KINDS).toEqual(["circuit_opened", "dead_letter", "run_failed"]);
    expect(alertBotKey("b1")).toBe("rh:alert:b1");
    expect(ALERT_DEVICE_KEY).toBe("rh:alert-device");
  });
});
