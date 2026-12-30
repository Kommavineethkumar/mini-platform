// @vitest-environment happy-dom
// A chat's schedules over the message box, in words: what is asked, how often and when next; Delete asks first.
import { startControllerScheduler } from "../src/ui/controllerSchedules";
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextRun, scheduleSays } from "../src/core/scheduler";
import { K } from "../src/core/store";
import type { ChatSchedule } from "../src/core/types";
import { stampText } from "../src/ui/bot";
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

  it("shows when it runs next, not when it was first due (the host fires it, so the row does not move on)", () => {
    const old = Date.now() - 3 * 86_400_000;
    const line = scheduleLine(schedule({ bot: true, expression: "0 9 * * *", nextRunAt: old }));
    expect(line).not.toContain(stampText(old));
    expect(line).toContain(`next ${stampText(nextRun("0 9 * * *", Date.now()))}`);
    expect(scheduleLine(schedule({ bot: true, expression: "every 30m", nextRunAt: old }))).toBe("Every 30 minutes");
  });
});
