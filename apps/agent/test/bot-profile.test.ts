// A bot's profile in words: who it is, what it can do, what makes it run and how it is doing, each line read from the
// bot's own record and nothing the record cannot prove.
import { describe, expect, it } from "vitest";
import type { BotTrigger, Conversation, Run } from "../src/core/types";
import type { BotRoutine } from "../src/ui/bot";
import { botProfile, triggerWords } from "../src/ui/bots/profile";

type View = Parameters<typeof botProfile>[0];

const NOW = Date.UTC(2026, 10, 23, 12, 0, 0);
const view = (sessions: Record<string, unknown> = {}, runs: Record<string, Partial<Run>> = {}): View => ({ sessions, runs, deadLetters: [] }) as unknown as View;
const bot = (extra: Partial<Conversation> = {}): Conversation =>
  ({ id: "b", title: "Scout", bot: true, botRole: "Release researcher", createdAt: 1, updatedAt: 1, items: [], history: [], lastStatus: "done", ...extra }) as Conversation;
const trigger = (extra: Partial<BotTrigger>): BotTrigger => ({ id: "t1", kind: "schedule", label: "Daily", enabled: true, ...extra });
const routine = (extra: Partial<BotRoutine> = {}): BotRoutine => ({ id: "r1", label: "Morning check", enabled: true, ...extra });
const profile = (extra: Partial<Conversation> = {}, o: Parameters<typeof botProfile>[2] = {}) => botProfile(view(), bot(extra), { now: NOW, ...o });

describe("triggerWords", () => {
  it("says a schedule as its own hint, with the time zone it is kept in", () => {
    expect(triggerWords(trigger({ scheduleHint: "weekdays at 09:00" }))).toBe("Weekdays at 09:00");
    expect(triggerWords(trigger({ scheduleHint: "Every 15 minutes", timeZone: "Asia/Kolkata" }))).toBe("Every 15 minutes (Asia/Kolkata)");
  });

  it("falls back to the trigger's label when a schedule has no hint, and to plain words when it has neither", () => {
    expect(triggerWords(trigger({ label: "Monday digest" }))).toBe("On a schedule: Monday digest");
    expect(triggerWords(trigger({ label: "  " }))).toBe("On a schedule");
  });

  it("names the event or webhook topic when there is one", () => {
    expect(triggerWords(trigger({ kind: "event", eventTopic: "mail.received" }))).toBe("When the event mail.received happens");
    expect(triggerWords(trigger({ kind: "event" }))).toBe("When an app sends it an event");
    expect(triggerWords(trigger({ kind: "webhook", eventTopic: "deploy.finished" }))).toBe("When its webhook is called with deploy.finished");
    expect(triggerWords(trigger({ kind: "webhook" }))).toBe("When its webhook is called");
  });

  it("has words for a check-in and for a mention", () => {
    expect(triggerWords(trigger({ kind: "heartbeat" }))).toBe("On a regular check-in");
    expect(triggerWords(trigger({ kind: "mention" }))).toBe("When it is mentioned");
  });
});

describe("botProfile", () => {
  it("is the bot's name, its tagline and its about", () => {
    const p = profile({ botIdentity: { tagline: "Finds what changed", about: "  Reads the release notes every morning.  " } });
    expect(p.name).toBe("Scout");
    expect(p.tagline).toBe("Finds what changed");
    expect(p.about).toBe("Reads the release notes every morning.");
  });

  it("lets the role stand in for a missing tagline, and has no about when none was written", () => {
    const p = profile();
    expect(p.tagline).toBe("Release researcher");
    expect(p.about).toBeUndefined();
    expect(profile({ botRole: undefined, title: " " })).toMatchObject({ name: "This bot", tagline: "Assistant" });
  });

  it("says what it may do in plain words, one line for each mode", () => {
    expect(profile({ botMode: "read" }).can[0]).toBe("Looks and reports. It never changes anything.");
    expect(profile({ botMode: "ask" }).can[0]).toBe("Asks you before it changes anything.");
    expect(profile().can[0]).toBe("Asks you before it changes anything.");
    expect(profile({ botMode: "full" }).can[0]).toBe("Acts without asking first.");
  });

  it("names the apps it may use, or says any app", () => {
    expect(profile({ botAllowedActions: ["notes.*", "teamboard.*"] }).can[1]).toBe("Works in Notes and Team Board.");
    expect(profile({ botAllowedActions: ["notes.*"] }).can[1]).toBe("Works in Notes.");
    expect(profile({ botAllowedActions: ["notes.*", "teamboard.*", "files.*"] }).can[1]).toBe("Works in Notes, Team Board and Files.");
    expect(profile().can[1]).toBe("Works in any app.");
  });

  it("names its skills only when it has some", () => {
    expect(profile().can).toHaveLength(2);
    expect(profile({ botSkills: ["release-notes"] }).can[2]).toBe("Uses the skill release-notes.");
    expect(profile({ botSkills: ["release-notes", "triage"] }).can[2]).toBe("Uses the skills release-notes and triage.");
  });

  it("lists what makes it run: the triggers that are on, then the routines that are on", () => {
    const p = profile(
      { botTriggers: [trigger({ scheduleHint: "Weekdays at 09:00" }), trigger({ id: "t2", kind: "mention" }), trigger({ id: "t3", kind: "webhook", enabled: false })] },
      { routines: [routine({ describe: "Every 15 minutes" }), routine({ id: "r2", label: "Friday wrap-up" }), routine({ id: "r3", enabled: false, describe: "Daily 07:00" })] },
    );
    expect(p.runs).toEqual(["Weekdays at 09:00", "When it is mentioned", "Every 15 minutes", "Friday wrap-up"]);
  });

  it("says once what two triggers or routines say alike", () => {
    const p = profile(
      { botTriggers: [trigger({ scheduleHint: "Weekdays at 09:00" }), trigger({ id: "t2", scheduleHint: "weekdays at 09:00" })] },
      { routines: [routine({ describe: "Weekdays at 09:00" }), routine({ id: "r2", describe: "Every 15 minutes" })] },
    );
    expect(p.runs).toEqual(["Weekdays at 09:00", "Every 15 minutes"]);
  });

  it("says a bot with nothing set up runs only when it is messaged", () => {
    expect(profile().runs).toEqual(["Only when you message it."]);
  });

  it("says so when everything that would run it is switched off", () => {
    expect(profile({ botTriggers: [trigger({ enabled: false })] }).runs).toEqual(["Only when you message it. What would run it by itself is switched off."]);
    expect(profile({}, { routines: [routine({ enabled: false })] }).runs).toEqual(["Only when you message it. What would run it by itself is switched off."]);
  });

  it("leads how it is doing with the same state line its chat shows", () => {
    expect(profile({ lastStatus: undefined }).doing).toEqual(["No runs yet"]);
    expect(profile({ lastStatus: "error" }).doing[0]).toBe("Last run failed");
    const working = botProfile(view({ b: { running: true, runId: "r", queue: [] } }, { r: { status: "running", steps: [] } }), bot(), { now: NOW });
    expect(working.doing[0]).toMatch(/^(Working|Thinking)/);
  });

  it("counts its runs from its health record, and says when it last ran", () => {
    const p = profile({ botHealth: { consecutiveFailures: 0, totalRuns: 12, successRuns: 11, failedRuns: 1, lastRunAt: NOW - 2 * 3_600_000 } });
    expect(p.doing).toEqual(["Ready", "12 runs so far: 11 finished, 1 failed.", "Last ran 2 h ago."]);
    expect(profile({ botHealth: { consecutiveFailures: 0, totalRuns: 1, successRuns: 1, failedRuns: 0 } }).doing).toEqual(["Ready", "1 run so far: 1 finished, 0 failed."]);
  });

  it("says how many runs failed in a row, and that it stopped itself", () => {
    const failing = profile({ lastStatus: "error", botHealth: { consecutiveFailures: 3, totalRuns: 5, successRuns: 2, failedRuns: 3 } });
    expect(failing.doing).toContain("3 failures in a row.");
    expect(failing.doing).not.toContain("The last 3 runs failed.");
    const stopped = profile({ lastStatus: "error", botHealth: { consecutiveFailures: 5, circuitOpen: true, circuitReason: "5 failures in a row", totalRuns: 5, successRuns: 0, failedRuns: 5 } });
    expect(stopped.doing[0]).toBe("Stopped after repeated failures");
    expect(stopped.doing).toContain("5 failures in a row.");
    expect(stopped.doing.some((l) => l.includes("It stopped itself"))).toBe(false);
    const secret = profile({ lastStatus: "error", botHealth: { consecutiveFailures: 5, circuitOpen: true, circuitReason: "SECRET-REASON-TEXT", totalRuns: 5, successRuns: 0, failedRuns: 5 } });
    expect(secret.doing.some((l) => l.includes("SECRET-REASON-TEXT"))).toBe(false);
    const one = profile({ botHealth: { consecutiveFailures: 1, totalRuns: 2, successRuns: 1, failedRuns: 1 } }).doing;
    expect(one).toContain("1 failure in a row.");
    expect(one).not.toContain("The last run failed.");
    const noCount = profile({ botHealth: { consecutiveFailures: 0, circuitOpen: true, totalRuns: 2, successRuns: 2, failedRuns: 0 } }).doing;
    expect(noCount.some((l) => l.includes("in a row"))).toBe(false);
  });

  it("does not count a health record that has no runs", () => {
    expect(profile({ botHealth: { consecutiveFailures: 0, totalRuns: 0, successRuns: 0, failedRuns: 0 } }).doing).toEqual(["Ready"]);
  });
});
