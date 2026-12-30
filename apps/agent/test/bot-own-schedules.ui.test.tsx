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

/** The schedules card of Scout's Automation tab, with these triggers saved. */
async function automation(...list: BotTrigger[]) {
  const v = await h.setup();
  await v.c.saveBotTriggers(v.scout, list);
  await v.c.open(v.scout);
  await h.open(v.c, v.scout, "triggers");
  const card = () => h.section("triggers", "Schedules") as HTMLElement;
  const kept = async () => (await v.c.store.getConversation(v.scout))?.botTriggers ?? [];
  const row = async (id: string) => (await v.c.store.listSchedules()).find((x) => x.id === id);
  return { ...v, card, kept, row, save: () => h.click(h.button("Save automation", h.panel("triggers"))) };
}
const edit = (card: HTMLElement, label: string) => h.click(card.querySelector(`[aria-label="Edit schedule: ${label}"]`));

it("changes a schedule in place: its name, when, what the bot is told and the zone, under the same id, and moves when it runs next", async () => {
  const v = await automation(trigger({ lastFiredAt: 5, fireCount: 2 }), trigger({ id: "trg_2", label: "Other", scheduleHint: "Every 30 minutes" }));
  const before = await v.row("trg_1"), other = await v.row("trg_2");
  await edit(v.card(), "Morning check");
  await h.type(h.field("Name", v.card()), "Evening check");
  await h.type(h.field("Time of day", v.card()), "17:30");
  await h.type(h.field<HTMLTextAreaElement>("What to tell the bot", v.card()), "Say what is still open");
  await h.choose(h.field<HTMLSelectElement>("Time zone", v.card()), "Asia/Tokyo");
  await h.settle();
  // nothing is saved until Save, and the next runs already say the new time
  expect((await v.kept())[0]).toMatchObject({ label: "Morning check", scheduleHint: "Weekdays at 09:00" });
  expect(v.card().querySelector(".bsx-next-list")?.textContent).toContain("5:30");
  await v.save();
  expect((await v.kept())[0]).toEqual({ id: "trg_1", kind: "schedule", label: "Evening check", enabled: true, scheduleHint: "Weekdays at 17:30", prompt: "Say what is still open", timeZone: "Asia/Tokyo", lastFiredAt: 5, fireCount: 2 });
  const row = await v.row("trg_1");
  expect(row).toMatchObject({ expression: "30 17 * * 1-5", timeZone: "Asia/Tokyo", prompt: "Say what is still open" });
  expect(row?.nextRunAt).not.toBe(before?.nextRunAt);
  expect(new Date(row?.nextRunAt ?? 0).toISOString()).toContain("T08:30");
  expect(await v.row("trg_2")).toEqual(other);
});

it("takes a time the form has no kind for in words, and refuses one Mini cannot keep", async () => {
  const v = await automation(trigger({ label: "Weekdays at 09:00" }));
  await edit(v.card(), "Weekdays at 09:00");
  await h.click(h.button("In words", v.card()) ?? [...v.card().querySelectorAll("[role=radio]")].find((x) => x.textContent === "In words"));
  expect(h.field("When", v.card()).value).toBe("Weekdays at 09:00");
  await h.type(h.field("When", v.card()), "when it feels right");
  expect(v.card().textContent).toContain("Mini can't keep this time, so it would not run.");
  await v.save();
  expect(h.panel("triggers").textContent).toContain("Mini can't keep the new time of “Weekdays at 09:00”.");
  expect((await v.kept())[0]?.scheduleHint).toBe("Weekdays at 09:00");
  await h.type(h.field("When", v.card()), "First Monday of the month at 10:00");
  expect(v.card().querySelectorAll(".bsx-next-list li")).toHaveLength(3);
  await v.save();
  // a name that only said the time says the new one, and no row goes on saying the old one
  expect((await v.kept())[0]).toMatchObject({ id: "trg_1", label: "First Monday of the month at 10:00", scheduleHint: "First Monday of the month at 10:00" });
  expect(await v.row("trg_1")).toBeUndefined();
});

it("opens on what the schedule says, and goes back to it when the change is discarded", async () => {
  const v = await automation(trigger({ scheduleHint: "0 9 1 * *", label: "Bills" }), trigger({ id: "trg_2", label: "Tidy", scheduleHint: "Mon and Fri at 08:15" }));
  await edit(v.card(), "Bills");
  expect(h.field("When", v.card()).value).toBe("0 9 1 * *");
  await h.type(h.field("When", v.card()), "0 9 2 * *");
  await h.click(h.button("Discard changes", h.panel("triggers")));
  expect(h.field("When", v.card()).value).toBe("0 9 1 * *");
  await edit(v.card(), "Bills");
  await edit(v.card(), "Tidy");
  expect(h.field("Time of day", v.card()).value).toBe("08:15");
  expect([...v.card().querySelectorAll(".bs-day[aria-pressed=true]")].map((x) => x.textContent)).toEqual(["Mon", "Fri"]);
  // no day picked is no time: Save says so and writes nothing
  await h.click(h.button("Mon", v.card()));
  await h.click(h.button("Fri", v.card()));
  expect(v.card().textContent).toContain("Pick at least one day.");
  await v.save();
  expect((await v.kept())[1]?.scheduleHint).toBe("Mon and Fri at 08:15");
});

it("an app's schedule stays the app's when only its switch moves, and is the person's once they change it", async () => {
  const v = await automation();
  await h.patchBot(v.c, v.data, v.scout, { botTriggers: [trigger({ createdBy: "app:dev.mini.notes" })] });
  await h.click(v.card().querySelector('[aria-label="Turn off trigger: Morning check"]'));
  await v.save();
  expect((await v.kept())[0]).toMatchObject({ enabled: false, createdBy: "app:dev.mini.notes" });
  await v.c.open(v.scout);
  await h.settle();
  await edit(v.card(), "Morning check");
  expect(v.card().textContent).toContain("Once you save a change to it, it counts as yours.");
  await h.type(h.field("Time of day", v.card()), "10:00");
  await v.save();
  expect((await v.kept())[0]?.createdBy).toBeUndefined();
});
