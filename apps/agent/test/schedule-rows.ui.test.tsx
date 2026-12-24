// @vitest-environment happy-dom
// A chat's schedules over the message box, in words: what is asked, how often and when next; Delete asks first.
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { scheduleSays } from "../src/core/scheduler";
import type { ChatSchedule } from "../src/core/types";
import { stampText } from "../src/ui/bot";
import { Chat } from "../src/ui/Chat";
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
