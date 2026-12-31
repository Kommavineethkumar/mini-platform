// @vitest-environment happy-dom
// A bot's own schedules, which Mini's host fires: they stop and come back with the bot, and a person can change one.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { BotTrigger, BotTriggerOutput, Conversation } from "../src/core/types";
import { Responsibilities } from "../src/ui/BotStudio";
import { draftFromHint, hintSays } from "../src/ui/bot";
import { firedWords } from "../src/ui/bots/firedWords";
import { useCtl } from "../src/ui/common";
import type { Controller } from "../src/ui/controller";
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

// ---- Run now, Pause and Resume beside the ones from Recipes

let strip: HTMLElement | undefined;
afterEach(async () => { if (strip) await act(() => render(null, strip as HTMLElement)); strip?.remove(); strip = undefined; });
function Duties({ c }: { c: Controller }) {
  const s = useCtl(c);
  return s.conv ? <Responsibilities c={c} s={s} conv={s.conv} quiet /> : null;
}
async function duties(list: BotTrigger[], fired: () => unknown = () => ({ status: "ok", output: {} })) {
  const v = await h.setup({ invoke: (action) => (action === "agent.bot.trigger.v1" ? fired() : { status: "ok", output: {} }) });
  await v.c.saveBotTriggers(v.scout, list);
  await v.c.open(v.scout);
  const el = document.createElement("div");
  strip = el;
  document.body.append(el);
  await act(() => render(<Duties c={v.c} />, el));
  const press = (label: string) => h.click(el.querySelector(`[aria-label="${label}"]`));
  return { ...v, el, press, on: async (id: string) => (await v.c.store.getConversation(v.scout))?.botTriggers?.find((t) => t.id === id)?.enabled };
}

it("runs one of the bot's own schedules now, says it is running, and what became of it", async () => {
  let end: (out: unknown) => void = () => {};
  const v = await duties([trigger()], () => new Promise((r) => { end = r; }));
  await v.press("Run now: Morning check");
  expect(v.invoked).toContainEqual({ action: "agent.bot.trigger.v1", input: { conversationId: v.scout, triggerId: "trg_1" } });
  expect(v.el.querySelector('[aria-label="Run now: Morning check"]')?.textContent).toBe("Running…");
  await act(async () => { end({ status: "ok", output: { fired: false, reason: "circuit_open" } satisfies Partial<BotTriggerOutput> }); });
  await h.settle();
  expect(v.el.querySelector("[role=alert]")?.textContent).toContain("it stopped by itself after failing several times");
  // it asked once, and tried no other way
  expect(v.invoked.filter((x) => x.action === "agent.bot.trigger.v1")).toHaveLength(1);
});

it("has words for each way a run can be held, and calls none of them done", () => {
  for (const [out, ok, words] of [
    [{ fired: true, status: "done" }, true, "Done."],
    [{ fired: true, status: "error" }, false, "something went wrong"],
    [{ fired: true, status: "waiting" }, true, "waits for your answer"],
    [{ fired: false, queued: true, reason: "queued" }, true, "waits for your Start on the Work page"],
    [{ fired: false, reason: "not_accepted" }, false, "its work rules take no scheduled work"],
    [{ fired: false, reason: "rate_limited" }, false, "used its runs for this hour. Try again later."],
    [{ fired: false, reason: "rate_limited", deadLetterId: "dlq_1" }, false, "kept under Activity"],
    [{ fired: false, reason: "something new" }, false, "It did not run."],
  ] as const) {
    const r = firedWords(out);
    expect(r.ok, words).toBe(ok);
    expect(r.text).toContain(words);
    expect(r.text).not.toContain("_");
  }
});

it("pauses and resumes them at once, also one whose time has no row, and tells the host", async () => {
  const v = await duties([trigger(), trigger({ id: "trg_2", label: "Bills", scheduleHint: "First Monday of the month at 10:00" })]);
  expect(await v.c.store.listSchedules()).toHaveLength(1);
  for (const [id, label] of [["trg_1", "Morning check"], ["trg_2", "Bills"]] as const) {
    v.invoked.length = 0;
    await v.press(`Pause: ${label}`);
    expect(await v.on(id)).toBe(false);
    expect(v.invoked).toContainEqual({ action: "agent.bot.work.v1", input: expect.objectContaining({ op: "schedules" }) });
    // the strip says so without the chat being opened again; one that is paused is resumed, not run
    await vi.waitFor(() => expect(v.el.querySelector(`[aria-label="Resume: ${label}"]`)).not.toBeNull());
    expect(v.el.querySelector(`[aria-label="Run now: ${label}"]`)).toBeNull();
  }
  expect(v.el.textContent).toContain("0 of 2 on");
  expect((await v.c.store.listSchedules())[0]).toMatchObject({ id: "trg_1", enabled: false });
  await v.press("Resume: Bills");
  expect(await v.on("trg_2")).toBe(true);
  expect(v.el.textContent).toContain("1 of 2 on");
});

it("does not say that a bot has no schedule when Recipes keeps one for it", async () => {
  const v = await automation();
  expect(v.card().textContent).toContain("No schedules yet");
  const list = [{ id: "rt_1", label: "Scout", enabled: true, describe: "Weekdays at 09:00" }];
  await act(() => v.c.set({ routines: { convId: v.scout, loading: false, available: true, list } }));
  expect(v.card().textContent).toContain("1 schedule, kept in Recipes");
  expect(v.card().textContent).not.toContain("No schedules yet");
  await act(() => v.c.set({ routines: { convId: "conv_other", loading: false, available: true, list } }));
  expect(v.card().textContent).toContain("No schedules yet");
});

it("says a time kept in minutes the way a person does", () => {
  expect(["every 120 minutes", "every 60 minutes", "Every 2880 minutes", "Every 90 minutes", "Weekdays at 09:00", "15 9 * * 1-5", "0 9 1 1 *", "1st day of the month", undefined].map((x) => hintSays(x)?.replace(/\s/g, " "))).toEqual(["Every 2 hours", "Every hour", "Every 2 days", "Every 90 minutes", "Weekdays at 09:00", "Every weekday at 9:15 AM", "0 9 1 1 *", "1st day of the month", undefined]);
});

it("opens a schedule kept as cron in the form that can make it", () => {
  expect(draftFromHint("15 9 * * 1-5")).toEqual({ kind: "weekdays", at: "09:15" });
  // on the even hours is not "every 2 hours" from when it was made
  for (const x of ["0 */2 * * *", "0 9 1 * *", "5,35 9 * * *", "First Monday of the month at 9:00"]) expect(draftFromHint(x), x).toBeUndefined();
});

it("says that an archived bot's schedules have stopped, with no next time, and counts them again when it is back", async () => {
  const v = await duties([trigger()]);
  expect(v.el.textContent).toMatch(/1 of 1 on.*next /);
  await v.c.archive(v.scout, true);
  await vi.waitFor(() => expect(v.el.textContent).toContain("Stopped while the bot is archived"));
  expect(v.el.textContent).toContain("goes on when the bot is back");
  expect(v.el.textContent).not.toContain("next ");
  expect(v.el.querySelector(".bd-dot.on")).toBeNull();
  await v.c.archive(v.scout, false);
  await vi.waitFor(() => expect(v.el.textContent).toMatch(/1 of 1 on.*next /));
});
