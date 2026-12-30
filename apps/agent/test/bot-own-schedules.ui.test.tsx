// @vitest-environment happy-dom
// A bot's own schedules, which Mini's host fires: they stop and come back with the bot, and a person can change one.
import { expect, it } from "vitest";
import type { BotTrigger, Conversation } from "../src/core/types";
import { studioHarness } from "./studioHarness";

const h = studioHarness();
const trigger = (o: Partial<BotTrigger> = {}): BotTrigger => ({ id: "trg_1", kind: "schedule", label: "Morning check", enabled: true, scheduleHint: "Weekdays at 09:00", prompt: "Look at the inbox", ...o });

it("tells the host when a bot is archived, and again when Undo brings it back; a plain chat asks the host nothing", async () => {
  // what the host is told: whether the bot was put away at the time its schedules were registered
  const told: boolean[] = [];
  let read = (): boolean => false, refuse = false;
  const { c, data, scout } = await h.setup({ invoke: (action, input) => {
    if (action === "agent.bot.work.v1" && input.op === "schedules") {
      told.push(read());
      if (refuse) return { status: "ok", output: { schedules: [], failed: [{ error: "too many" }] } };
    }
    return { status: "ok", output: {} };
  } });
  read = () => !!(data.get(`conv:${scout}`) as Conversation).archived;
  await h.patchBot(c, data, scout, { botTriggers: [trigger()] });
  told.length = 0;
  await c.archive(scout, true);
  expect(told).toEqual([true]);
  await c.archive(scout, false);
  expect(told).toEqual([true, false]);
  expect(c.state.error).toBeFalsy();
  refuse = true;
  await c.archive(scout, true);
  expect(c.state.error).toBeFalsy();
  await c.archive(scout, false);
  expect(c.state.error).toContain("did not take its schedules");
  await c.store.saveConversation({ id: "conv_plain", title: "Plain", createdAt: 1, updatedAt: 1, items: [], history: [] });
  told.length = 0;
  await c.archive("conv_plain", true);
  expect(told).toEqual([]);
});
