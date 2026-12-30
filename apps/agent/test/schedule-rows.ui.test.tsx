// @vitest-environment happy-dom
// A chat's schedules over the message box, in words: what is asked, how often and when next; Delete asks first.
import { startControllerScheduler } from "../src/ui/controllerSchedules";
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextRun, scheduleSays } from "../src/core/scheduler";
import { K } from "../src/core/store";
import type { ChatSchedule } from "../src/core/types";
import { expressionOf, stampText, whenWords } from "../src/ui/bot";
import { Chat } from "../src/ui/Chat";
import { ScheduleRows, scheduleLine } from "../src/ui/ScheduleRows";
import { button, chat, chatView, labelled, press, said } from "./chatView";

let root: HTMLElement;
let end: () => void = () => undefined;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); end(); });

const NEXT = Date.now() + 86_400_000;
const schedule = (o: Partial<ChatSchedule> = {}): ChatSchedule => ({ id: "schedule_1", chatId: "conv_1", expression: "every 1d", prompt: "Sum up my inbox", enabled: true, bot: false, nextRunAt: NEXT, ...o });

async function start(...list: ChatSchedule[]) {
  const v = await chatView();
  end = () => v.c.dispose();
  await v.seed(chat([said("m1", "Hello")]));
  for (const x of list) await v.c.store.saveSchedule(x);
  await v.open("conv_1");
  await act(async () => { await v.c.refreshSchedules(); });
  await act(() => render(<Chat c={v.c} />, root));
  return v;
}
const rows = () => [...labelled("Schedules", root).querySelectorAll(".ag-sched-row")].map((x) => x.querySelector("span")?.textContent?.trim());

it("says how often a schedule runs in words", () => {
  const at = (h: number, m: number) => new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  for (const [expression, words] of [
    ["every 30m", "Every 30 minutes"], ["every 1h", "Every hour"], ["EVERY 2 d", "Every 2 days"],
    ["*/15 * * * *", "Every 15 minutes"], ["* * * * *", "Every minute"], ["5 * * * *", "Every hour"], ["0 */6 * * *", "Every 6 hours"], ["5,10 * * * *", "At set times"],
    ["30 8 * * *", `Every day at ${at(8, 30)}`], ["0 9 * * 1-5", `Every weekday at ${at(9, 0)}`], ["0 9 * * 7", `Every Sunday at ${at(9, 0)}`],
    ["*/7 * * * *", "At set times"], ["0 9 1 * *", "At set times"], ["0,30 8 * * *", "At set times"],
  ] as const) expect(scheduleSays(expression), expression).toBe(words);
});

it("shows this chat's schedules without their id or code, and pauses and resumes one", async () => {
  const v = await start(schedule(), schedule({ id: "schedule_2", chatId: "conv_other", prompt: "Not here" }));
  expect(rows()).toEqual([`Sum up my inbox · Every day · next ${stampText(NEXT)}`]);
  expect(root.textContent).not.toContain("schedule_1");
  await act(async () => labelled("Pause schedule: Sum up my inbox", root).click());
  await vi.waitFor(() => expect(rows()).toEqual(["Sum up my inbox · Every day · paused"]));
  await act(async () => labelled("Resume schedule: Sum up my inbox", root).click());
  await vi.waitFor(() => expect(rows()[0]).toContain("· next "));
  expect((await v.c.store.listSchedules()).find((x) => x.id === "schedule_1")?.enabled).toBe(true);
});

it("asks before it deletes one, keeps the keyboard's place, and then goes on in the message box", async () => {
  const v = await start(schedule());
  const ask = async () => { const b = labelled("Delete schedule: Sum up my inbox", root); await act(() => { b.focus(); b.click(); }); };
  await ask();
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Keep it"));
  await press(document.activeElement ?? root, "Escape");
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Delete…"));
  expect(await v.c.store.listSchedules()).toHaveLength(1);
  await ask();
  await act(async () => { const b = button("Delete schedule", root); b.focus(); b.click(); });
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Schedules"]')).toBeNull());
  expect(await v.c.store.listSchedules()).toEqual([]);
  await vi.waitFor(() => expect(document.activeElement?.id).toBe("ag-input"));
});

describe("changing one in its row", () => {
  const field = (label: string) => document.getElementById([...root.querySelectorAll<HTMLLabelElement>(".ag-sched label")].find((l) => l.textContent === label)?.htmlFor ?? "") as HTMLInputElement;
  const fill = async (label: string, v: string) => act(async () => { const el = field(label); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
  const open = async () => { const b = labelled("Edit schedule: Sum up my inbox", root); await act(async () => { b.focus(); b.click(); }); await vi.waitFor(() => expect(document.activeElement).toBe(field("When"))); };

  it("takes a time in plain words and other words to run, and says how it reads them before it saves", async () => {
    const v = await start(schedule({ expression: "0 9 * * 1-5" }));
    await open();
    // the time stands there as a person says it, and an untouched one is saved as it was
    expect(field("When").value).toMatch(/^Every weekday at /);
    await act(async () => button("Save schedule", root).click());
    await vi.waitFor(() => expect(root.querySelector(".ag-sched form")).toBeNull());
    expect((await v.c.store.listSchedules())[0]).toMatchObject({ expression: "0 9 * * 1-5", nextRunAt: NEXT });
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Edit"));
    await open();
    await fill("When", "whenever");
    expect(root.querySelector(".ag-sched form")?.textContent).toContain("Try “weekdays at 9:00”");
    expect(button("Save schedule", root)).toHaveProperty("disabled", true);
    await fill("When", "Mon and Fri at 17:00");
    expect(root.querySelector(".ag-sched form [role=status]")?.textContent).toContain(`next ${stampText(nextRun("0 17 * * 1,5", Date.now()))}`);
    await fill("What to run", "Sum up my week");
    await act(async () => button("Save schedule", root).click());
    await vi.waitFor(() => expect(rows()[0]).toContain("Sum up my week"));
    expect((await v.c.store.listSchedules())).toEqual([schedule({ expression: "0 17 * * 1,5", prompt: "Sum up my week", nextRunAt: nextRun("0 17 * * 1,5", Date.now()) })]);
  });

  it("changes nothing on Cancel or Escape", async () => {
    const v = await start(schedule());
    for (const leave of [async () => { await act(async () => button("Cancel", root).click()); }, async () => { await press(document.activeElement ?? root, "Escape"); }]) {
      await open();
      await fill("When", "every 2 hours");
      await leave();
      await vi.waitFor(() => expect(root.querySelector(".ag-sched form")).toBeNull());
    }
    expect(await v.c.store.listSchedules()).toEqual([schedule()]);
  });

  it("does not run again what came due while its words were changed", async () => {
    const v = await start(schedule());
    const save = v.c.store.saveSchedule.bind(v.c.store);
    const moved = NEXT + 86_400_000;
    // the scheduler writes the run down between the read and the write
    vi.spyOn(v.c.store, "saveSchedule").mockImplementationOnce(async (x, expected) => { await save(schedule({ nextRunAt: moved, lastRunAt: NEXT, lastStatus: "started" })); return save(x, expected); });
    await v.c.editSchedule("schedule_1", { when: "every 1d", prompt: "Sum up my week" });
    expect((await v.c.store.listSchedules())[0]).toMatchObject({ prompt: "Sum up my week", nextRunAt: moved, lastRunAt: NEXT });
  });

  it("keeps five fields and intervals as they were typed where words would not say the same", () => {
    expect(whenWords("*/15 * * * *")).toBe("*/15 * * * *");
    expect(whenWords("0 9 1 * *")).toBe("0 9 1 * *");
    expect(whenWords("every 1d")).toBe("every 1d");
    expect(expressionOf(whenWords("every 30m"))).toBe("every 30m");
    expect(expressionOf(whenWords("0 9 * * 1-5"))).toBe("0 9 * * 1-5");
    expect([expressionOf("weekdays at 9:00"), expressionOf("every 2 hours"), expressionOf("0 0 31 2 *"), expressionOf("first Monday of the month")]).toEqual(["0 9 * * 1-5", "every 2h", undefined, undefined]);
  });
});

describe("a bot's schedule", () => {
  const trigger = { id: "schedule_1", kind: "schedule" as const, label: "/schedule 0 9 * * *", enabled: true, scheduleHint: "0 9 * * *", prompt: "Sum up my inbox" };
  const bot = () => ({ ...chat([said("m1", "Hello")]), bot: true, botTriggers: [trigger] });
  async function startBot(o: Partial<ChatSchedule> = {}) {
    const v = await chatView();
    end = () => v.c.dispose();
    await v.seed(bot());
    await v.c.store.saveSchedule(schedule({ bot: true, expression: "0 9 * * *", ...o }));
    await v.open("conv_1");
    await act(async () => { await v.c.refreshSchedules(); });
    return v;
  }
  const kept = async (v: Awaited<ReturnType<typeof startBot>>) => ({ row: (await v.c.store.listSchedules())[0]?.enabled, trigger: (await v.c.store.getConversation("conv_1"))?.botTriggers?.[0]?.enabled });

  it("deleted in the bot's settings, stays deleted when Mini is opened again, whatever made it", async () => {
    const v = await startBot();
    const standup = { id: "before-standup", kind: "schedule" as const, label: "Before standup", enabled: true, scheduleHint: "Every weekday at 09:30" };
    await v.c.saveBotTriggers("conv_1", [trigger, standup]);
    expect((await v.c.store.listSchedules()).map((x) => x.id).sort()).toEqual(["before-standup", "schedule_1"]);
    // the settings' list has a template's schedule once: the rows over the message box are for the ones set in the chat
    await act(async () => { await v.c.refreshSchedules(); });
    await act(() => render(<ScheduleRows c={v.c} schedules={v.c.state.schedules} chatId="conv_1" />, root));
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain("Sum up my inbox");
    await v.c.saveBotTriggers("conv_1", [standup]);
    await v.c.saveBotTriggers("conv_1", []);
    expect(await v.c.store.listSchedules()).toEqual([]);
    // Mini is opened again
    await startControllerScheduler(v.c as never).then((x) => x?.stop());
    expect((await v.c.store.getConversation("conv_1"))?.botTriggers ?? []).toEqual([]);
  });

  it("stays paused or deleted: neither is taken while a run that will save over it goes on", async () => {
    const v = await startBot();
    // a run holds the bot and keeps its own copy of the chat, which it saves whole as it ends
    const lock = { id: "run_1", at: Date.now() };
    await v.c.store.kv.set(K.lock("conv_1"), lock);
    const held = (await v.c.store.getConversation("conv_1"))!;
    await expect(v.c.changeSchedule("schedule_1", false)).rejects.toThrow("working now");
    await expect(v.c.changeSchedule("schedule_1")).rejects.toThrow("working now");
    await v.c.store.saveConversation(held);
    expect(await kept(v)).toEqual({ row: true, trigger: true });
    await v.c.store.kv.delete!(K.lock("conv_1"));
    await v.c.changeSchedule("schedule_1", false);
    expect(await kept(v)).toEqual({ row: false, trigger: false });
    await v.c.changeSchedule("schedule_1");
    expect(await kept(v)).toEqual({ row: undefined, trigger: undefined });
    expect(await v.c.store.kv.get(K.lock("conv_1"))).toBeUndefined();
  });

  it("changed in its row, changes the bot's trigger with it, tells the host, and waits for a run that would save over it", async () => {
    const v = await startBot();
    await v.c.store.kv.set(K.lock("conv_1"), { id: "run_1", at: Date.now() });
    await expect(v.c.editSchedule("schedule_1", { when: "every 2 hours", prompt: "Look again" })).rejects.toThrow("working now");
    await v.c.store.kv.delete!(K.lock("conv_1"));
    const told: unknown[] = [];
    vi.spyOn(v.c.mini, "invoke").mockImplementation(async (action, input) => { told.push([action, (input as { op?: string }).op]); return { status: "ok", output: {} } as never; });
    await v.c.editSchedule("schedule_1", { when: "every 2 hours", prompt: "Look again" });
    expect((await v.c.store.listSchedules())[0]).toMatchObject({ id: "schedule_1", expression: "every 2h", prompt: "Look again", bot: true });
    expect((await v.c.store.getConversation("conv_1"))?.botTriggers).toEqual([{ id: "schedule_1", kind: "schedule", label: "/schedule every 2h", enabled: true, scheduleHint: "every 120 minutes", prompt: "Look again" }]);
    expect(told).toContainEqual(["agent.bot.work.v1", "schedules"]);
    // the host takes no more than a week between runs
    await expect(v.c.editSchedule("schedule_1", { when: "every 30d", prompt: "Look again" })).rejects.toThrow("can't keep that time");
    // and a save in the bot's settings leaves the row's own way of saying it
    await v.c.saveBotTriggers("conv_1", (await v.c.store.getConversation("conv_1"))?.botTriggers ?? []);
    expect((await v.c.store.listSchedules())[0]?.expression).toBe("every 2h");
  });

  it("shows when it runs next, not when it was first due (the host fires it, so the row does not move on)", () => {
    const old = Date.now() - 3 * 86_400_000;
    const line = scheduleLine(schedule({ bot: true, expression: "0 9 * * *", nextRunAt: old }));
    expect(line).not.toContain(stampText(old));
    expect(line).toContain(`next ${stampText(nextRun("0 9 * * *", Date.now()))}`);
    expect(scheduleLine(schedule({ bot: true, expression: "every 30m", nextRunAt: old }))).toBe("Every 30 minutes");
  });
});
