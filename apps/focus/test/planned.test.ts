// The time set aside for a Board task (src/planned.ts), and the time focused on one (src/taskTime.ts).
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { handedTask } from "../src/focusTasks";
import { cutShort, runsInto } from "../src/nextEvent";
import { besidePlanned, endFor, minutesUntil, plannedOf, plannedToOffer, plannedWords, type PlannedBlock } from "../src/planned";
import { mayAskTaskTime, taskTime } from "../src/taskTime";
import worker from "../src/worker";

const at = (h: number, m = 0, s = 0) => new Date(2026, 5, 3, h, m, s).getTime();
const block = (start: number, end: number, more: Partial<PlannedBlock> = {}): PlannedBlock => ({ taskId: "tsk_1", title: "Write the launch post", start, end, ...more });

describe("what Schedule answers", () => {
  it("is read field by field, and anything that is not a block is dropped", () => {
    const good = { task: "tsk_1", title: " Write\nthe launch post ", start: "2026-06-03T14:00", end: "2026-06-03T15:00", notes: "secret" };
    expect(plannedOf({ blocks: [good] })).toEqual([block(at(14), at(15))]);
    for (const bad of [null, {}, { blocks: "x" }, { blocks: [null, { ...good, task: "../x" }, { ...good, title: " " }, { ...good, start: "2pm" }, { ...good, end: "2026-06-03T14:00" }] }]) expect(plannedOf(bad)).toEqual([]);
    expect(plannedOf({ blocks: [{ ...good, title: "x".repeat(500) }] })[0]?.title).toHaveLength(120);
  });
  it("is offered while it is on or about to start, with room for a block in it", () => {
    const now = [block(at(14), at(15)), block(at(15), at(16), { taskId: "tsk_2" })];
    expect(plannedToOffer(now, at(13, 44))).toBeUndefined();
    expect(plannedToOffer(now, at(13, 45))?.taskId).toBe("tsk_1");
    expect(plannedToOffer(now, at(14, 50))?.taskId).toBe("tsk_1");
    expect(plannedToOffer(now, at(14, 51))?.taskId).toBe("tsk_2");
  });
  it("says it on one line, the times in one piece", () => {
    expect(plannedWords(block(at(14), at(15)))).toMatch(/^You set aside [^ ]+ for Write the launch post\.$/);
    expect(plannedWords(block(at(14), at(15), { title: "Reply to the accountant about the VAT form and the missing invoices" }))).toMatch(/ missing…$/);
  });
});

describe("a block that ends when the time does", () => {
  it("counts the minutes to the minute that is said, and only for a length a block may have", () => {
    expect(minutesUntil(at(15), at(14, 12, 40))).toBe(48);
    expect(minutesUntil(at(15, 0, 50), at(14, 12, 40))).toBe(48);
    expect(minutesUntil(at(15), at(14, 51))).toBeNull();
    expect(minutesUntil(at(18), at(14, 51))).toBeNull();
    expect(endFor(block(at(9), at(18)), at(9))).toBe(at(12));
  });
  it("does not run into what starts in the minute it ends", () => {
    const review = { title: "Design review", start: at(15), team: false };
    expect(runsInto(review, 48, at(14, 12, 40))).toBe(false);
    expect(runsInto(review, 49, at(14, 12, 40))).toBe(true);
    expect(cutShort([review], at(15, 0, 40), at(14, 30))).toBeNull();
    expect(cutShort([review], at(15, 1), at(14, 30))?.event).toBe(review);
  });
  it("comes with the hand-off when the minutes are a length, counted from when it was sent", () => {
    const now = at(14), here = { workspace: "ws1" }, task = { id: "tsk_1", title: "Post" };
    expect(handedTask({ task, minutes: 48, at: now - 1000 }, here, now)?.until).toBe(now - 1000 + 48 * 60_000);
    for (const minutes of [9, 181, 12.5, "48", null, undefined]) expect(handedTask({ task, minutes, at: now }, here, now)).toEqual({ taskId: "tsk_1", title: "Post", place: here });
    expect(handedTask({ task, minutes: 48 }, here, now)).not.toHaveProperty("until");
  });
});

it("a planned time is named among the day's events, and left out for its own task", () => {
  const busy = { title: "", start: at(14), team: false }, other = { title: "Lunch", start: at(14), team: true };
  const planned = [block(at(14), at(15))];
  expect(besidePlanned([other, busy], planned, undefined)).toEqual([other, { ...busy, title: "Write the launch post" }]);
  expect(besidePlanned([other, busy, busy], planned, "tsk_1")).toEqual([other, busy]);
  expect(besidePlanned([other], planned, "tsk_1")).toEqual([other]);
});

describe("the time focused on a task", () => {
  const done = (linkedTaskId: string | undefined, focusedMin: number, h: number) => ({ ...(linkedTaskId ? { linkedTaskId } : {}), focusedMin, completedAt: new Date(at(h)).toISOString(), title: "Secret" });
  it("adds up its own blocks alone, and says when the last one ended", () => {
    const log = [done("tsk_1", 40, 9), done("tsk_2", 25, 10), done(undefined, 25, 11), done("tsk_1", 60, 12), done("tsk_1", 0, 13)];
    expect(taskTime(log, "tsk_1", 200)).toEqual({ minutes: 100, last: at(12) });
    expect(taskTime(log, "tsk_9", 200)).toEqual({ minutes: 0 });
    expect(taskTime(log, undefined, 200)).toEqual({ minutes: 0 });
  });
  it("says from when it counts once older blocks are no longer kept", () => {
    expect(taskTime([done("tsk_2", 40, 9), done("tsk_1", 40, 10)], "tsk_1", 2)).toEqual({ minutes: 40, last: at(10), since: at(9) });
  });
  it("is answered to Board and the person, and to nobody else", async () => {
    expect(mayAskTaskTime({ kind: "user" }, "run_1")).toBe(false);
    const ask = (actor: unknown, task?: string) => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<unknown>>)["focus.task.time.v1"]?.({ task: "tsk_1" }, {
      actor, context: { workspace: "ws" }, settings: {}, ...(task ? { task } : {}),
      cap: async (_c: string, _op: string, a: { key: string }) => ({ value: a.key === "focus.digests" ? [done("tsk_1", 40, 9)] : null }),
    } as unknown as WorkerCtx);
    expect(await ask({ kind: "app", appId: "dev.mini.teamboard" })).toEqual({ minutes: 40, last: at(9) });
    expect(await ask({ kind: "user" })).toEqual({ minutes: 40, last: at(9) });
    for (const actor of [{ kind: "app", appId: "dev.mini.notes" }, { kind: "agent" }, { kind: "external" }]) await expect(ask(actor)).rejects.toMatchObject({ code: "forbidden" });
  });
});
