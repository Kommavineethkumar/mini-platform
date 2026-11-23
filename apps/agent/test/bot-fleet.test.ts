// The Fleet's one-word label per bot, and its counts: a bot whose triggers are all switched off is Paused, a bot with
// no trigger at all runs On demand, and only a bot with a trigger on is counted as running by itself.
import { describe, expect, it } from "vitest";
import { botRuntimeOf } from "../src/core/bot-engine";
import type { BotTrigger, Conversation } from "../src/core/types";
import { fleetStats, fleetTone } from "../src/ui/bots/Fleet";

const trigger = (enabled: boolean): BotTrigger => ({ id: `t-${enabled}`, kind: "schedule", label: "Daily", enabled, scheduleHint: "Every day at 09:00" });
const bot = (extra: Partial<Conversation> = {}, deadLetters = 0) =>
  botRuntimeOf({ id: "b", title: "Scout", updatedAt: 1, botRole: "Researcher", ...extra } as Conversation, deadLetters);

describe("fleetTone", () => {
  it("calls a bot with a trigger on, and nothing wrong, healthy", () => {
    expect(fleetTone(bot({ botTriggers: [trigger(true)] }))).toEqual({ tone: "ok", label: "Healthy" });
  });

  it("calls a bot whose triggers are all switched off paused, never healthy", () => {
    expect(fleetTone(bot({ botTriggers: [trigger(false)] }))).toEqual({ tone: "warn", label: "Paused" });
  });

  it("says a bot with no trigger runs on demand", () => {
    expect(fleetTone(bot())).toEqual({ tone: "", label: "On demand" });
  });

  it("puts what is wrong ahead of paused", () => {
    expect(fleetTone(bot({ botTriggers: [trigger(false)], botHealth: { circuitOpen: true, consecutiveFailures: 5 } as Conversation["botHealth"] })).label).toBe("Circuit open");
    expect(fleetTone(bot({ botTriggers: [trigger(false)] }, 2)).label).toBe("Needs attention");
    expect(fleetTone(bot({ botTriggers: [trigger(true)], botHealth: { consecutiveFailures: 1 } as Conversation["botHealth"] })).label).toBe("Recovering");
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
    expect(tones([bot({ botTriggers: [trigger(true)] })])).toMatchObject({ Paused: undefined, "Circuits open": undefined, "Dead letters": undefined });
    expect(tones([bot({ botTriggers: [trigger(false)] }, 1)])).toMatchObject({ Paused: "warn", "Dead letters": "danger" });
  });
});
