import { describe, expect, it } from "vitest";
import { BOT_CLEARABLE_FIELDS, BOT_FIELDS, BOT_LIST_FIELDS, BOT_PACK_FIELDS, BOT_STUDIO_FIELDS, BOT_TASK_FIELDS, BOT_THREAD_FIELDS } from "../src/core/bot-fields";
import { convSummary } from "../src/core/store";
import type { Conversation } from "../src/core/types";

const sorted = (list: readonly string[]) => [...list].sort();

// The lists as they were written out by hand in five files before the table existed. Each derived list must hold
// exactly what its hand-written one held, so moving to the table changed nothing a bot stores, sends or shows.
describe("the lists read off the bot field table", () => {
  it("Bot Studio saves what it saved", () => {
    expect(sorted(BOT_STUDIO_FIELDS)).toEqual(sorted([
      "botRole", "botInstructions", "botMode", "botModel", "botTriageModel", "botScheduleHint", "botAllowedActions", "botMailAllow",
      "botWorkRules", "botLooks", "botPersona", "botFallbackModel", "botThinking", "botMaxSteps", "botTokenBudget", "botMaxRunsPerHour",
      "botCircuitThreshold", "botSkills", "botTriggers", "botHandoffs",
      // added with the table: who the bot is to the person meeting it
      "botIdentity",
    ]));
  });

  it("a pack carries what it carried", () => {
    expect(sorted(BOT_PACK_FIELDS)).toEqual(sorted([
      "botRole", "botInstructions", "botMode", "botModel", "botTriageModel", "botFallbackModel", "botThinking", "botPersona",
      "botMaxSteps", "botTokenBudget", "botMaxRunsPerHour", "botCircuitThreshold", "botAllowedActions", "botSkills",
      "botScheduleHint", "botTriggers", "botHandoffs", "botOutputSchema", "botTestCases",
    ]));
  });

  it("a mail thread's chat takes what it took, and a task's chat that and whether it may assign", () => {
    const thread = [
      "botRole", "botInstructions", "botMode", "botModel", "botTriageModel", "botAllowedActions", "botPersona", "botFallbackModel",
      "botThinking", "botMaxSteps", "botTokenBudget", "botCircuitThreshold", "botSkills",
    ];
    expect(sorted(BOT_THREAD_FIELDS)).toEqual(sorted(thread));
    expect(sorted(BOT_TASK_FIELDS)).toEqual(sorted([...thread, "botMayAssign"]));
  });

  it("an update removes what it removed", () => {
    expect(sorted(BOT_CLEARABLE_FIELDS)).toEqual(sorted([
      "botPersona", "botFallbackModel", "botThinking", "botMaxSteps", "botTokenBudget", "botMaxRunsPerHour", "botCircuitThreshold",
      "botSkills", "botTriggers", "botHandoffs", "botHealth", "botOutputSchema", "botTestCases",
      "botIdentity", "botLooks",
    ]));
  });

  it("never lets a thread or a task inherit what makes a bot run on its own, or a pack carry what the engine writes", () => {
    for (const k of ["botTriggers", "botHandoffs", "botScheduleHint", "botMaxRunsPerHour", "botMailAllow", "botLooks"] as const) expect(BOT_TASK_FIELDS).not.toContain(k);
    for (const k of ["botHealth", "botMailAllow", "botWorkRules", "botAcceptsFrom", "botTakesWork", "botLooks"] as const) expect(BOT_PACK_FIELDS).not.toContain(k);
  });
});

describe("a bot's row in the chat list", () => {
  it("carries every setting the table marks for the list", () => {
    // One value of the right shape per listed setting. A setting newly marked for the list and not given a value here
    // does not compile, and one the summary forgets fails below.
    const listed: Required<Pick<Conversation, (typeof BOT_LIST_FIELDS)[number]>> = {
      botRole: "Reviewer",
      botMode: "ask",
      botModel: "model-a",
      botTriageModel: "model-b",
      botPersona: "skeptical",
      botAllowedActions: ["notes.create.v1"],
      botScheduleHint: "every weekday at 09:00",
      botHealth: { consecutiveFailures: 0, circuitOpen: false, totalRuns: 3, successRuns: 3, failedRuns: 0 },
      botIdentity: { tagline: "Reads your pull requests", look: { hue: 210 } },
      botLooks: { v: 1, level: "tell", model: "p::m", apps: ["notes"], days: "every", from: 480, to: 1080, startedAt: 1 },
    };
    const summary = convSummary({ id: "b", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [], ...listed });
    expect(Object.keys(BOT_FIELDS)).toEqual(expect.arrayContaining([...BOT_LIST_FIELDS]));
    for (const k of BOT_LIST_FIELDS) expect(summary[k], k).toBeDefined();
  });
});
