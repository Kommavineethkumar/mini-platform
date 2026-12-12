// The Fleet's one-word label per bot, and its counts: a bot whose triggers are all switched off is Paused, a bot with
// no trigger at all runs On demand, and only a bot with a trigger on is counted as running by itself.
import { describe, expect, it } from "vitest";
import { botRuntimeOf } from "../src/core/bot-engine";
import type { BotTrigger, Conversation } from "../src/core/types";
import { botStateLine, runtimeStanding } from "../src/ui/bot";
import { fleetStats, fleetSubline, fleetTone } from "../src/ui/bots/Fleet";

const trigger = (enabled: boolean): BotTrigger => ({ id: `t-${enabled}`, kind: "schedule", label: "Daily", enabled, scheduleHint: "Every day at 09:00" });
const bot = (extra: Partial<Conversation> = {}, deadLetters = 0) =>
  botRuntimeOf({ id: "b", title: "Scout", updatedAt: 1, botRole: "Researcher", ...extra } as Conversation, deadLetters);

describe("fleetTone", () => {
  it("calls a bot with a trigger on, and nothing wrong, ready", () => {
    expect(fleetTone(bot({ botTriggers: [trigger(true)] }))).toEqual({ tone: "ok", label: "Ready" });
  });

  it("calls a bot whose triggers are all switched off paused, never ready", () => {
    expect(fleetTone(bot({ botTriggers: [trigger(false)] }))).toEqual({ tone: "warn", label: "Paused: its triggers are off" });
  });

  it("says a bot with no trigger runs on demand", () => {
    expect(fleetTone(bot())).toEqual({ tone: "", label: "On demand" });
  });

  it("puts what is wrong ahead of paused", () => {
    expect(fleetTone(bot({ botTriggers: [trigger(false)], botHealth: { circuitOpen: true, consecutiveFailures: 5 } as Conversation["botHealth"] })).label).toBe("Stopped after repeated failures");
    expect(fleetTone(bot({ botTriggers: [trigger(false)] }, 2)).label).toBe("2 failed runs wait for a retry");
    expect(fleetTone(bot({ botTriggers: [trigger(true)], botHealth: { consecutiveFailures: 1 } as Conversation["botHealth"] })).label).toBe("Last run failed");
  });
});

describe("fleetStats", () => {
  it("counts only bots with a trigger on as running by themselves", () => {
    const list = [bot({ botTriggers: [trigger(true)] }), bot({ botTriggers: [trigger(false)] }), bot()];
    const stats = Object.fromEntries(fleetStats(list).map(([k, v]) => [k, v]));
    expect(stats).toMatchObject({ Bots: 3, "Running by themselves": 1, Paused: 1, "On demand": 1 });
  });

  it("marks paused, open circuits and dead letters only when there are some", () => {
    const tones = (list: ReturnType<typeof bot>[]) => Object.fromEntries(fleetStats(list).map(([k, , t]) => [k, t]));
    expect(tones([bot({ botTriggers: [trigger(true)] })])).toMatchObject({ Paused: undefined, "Stopped after failures": undefined, "Failed runs waiting": undefined });
    expect(tones([bot({ botTriggers: [trigger(false)] }, 1)])).toMatchObject({ Paused: "warn", "Failed runs waiting": "danger" });
  });
});

describe("fleetSubline", () => {
  const sub = (consecutiveFailures: number, deadLetterCount: number, triggerCount = 1) =>
    fleetSubline({ role: "Researcher", triggerCount, consecutiveFailures, deadLetterCount });

  it("says failed runs, in the words of the chip, never dead letters", () => {
    expect(sub(0, 2)).toMatch(/2 failed runs wait for a retry$/);
    expect(sub(0, 1)).toMatch(/1 failed run waits for a retry$/);
    for (const d of [0, 1, 2]) expect(sub(0, d)).not.toContain("dead letter");
  });

  it("reads the failures and trigger count as before", () => {
    expect(sub(3, 2)).toBe("Researcher · 1 trigger on · 3 failures in a row · 2 failed runs wait for a retry");
    expect(sub(0, 0, 2)).toBe("Researcher · 2 triggers on");
  });

  it("matches the chip for a bot whose only trouble is dead letters", () => {
    const b = bot({ botTriggers: [trigger(true)] }, 2);
    expect(fleetSubline(b)).toContain(botStateLine(runtimeStanding(b)));
  });
});
