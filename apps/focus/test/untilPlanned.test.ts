// A block that ends with the time planned for its task (src/untilPlanned.ts), and the time focused on a task (src/taskTime.ts).
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { handedTask } from "../src/focusTasks";
import { cutShort, runsInto } from "../src/nextEvent";
import { KEPT_BLOCKS } from "../src/spentTime";
import { mayAskTaskTime, taskTime } from "../src/taskTime";
import { minutesUntil, withoutOwnTime } from "../src/untilPlanned";
import worker from "../src/worker";

const at = (h: number, m = 0, s = 0) => new Date(2026, 5, 3, h, m, s).getTime();

describe("a block that ends when the time does", () => {
  it("counts the minutes to the minute that is said, and only for a length a block may have", () => {
    expect(minutesUntil(at(15), at(14, 12, 40))).toBe(48);
    expect(minutesUntil(at(15, 0, 50), at(14, 12, 40))).toBe(48);
    expect(minutesUntil(at(15), at(14, 50))).toBe(10);
    expect(minutesUntil(at(15), at(14, 51))).toBeNull();
    expect(minutesUntil(at(18), at(14, 51))).toBeNull();
  });
  it("does not run into what starts in the minute it ends", () => {
    const review = { title: "Design review", start: at(15), team: false };
    expect(runsInto(review, 48, at(14, 12, 40))).toBe(false);
    expect(runsInto(review, 49, at(14, 12, 40))).toBe(true);
    expect(cutShort([review], at(15, 0, 40), at(14, 30))).toBeNull();
    expect(cutShort([review], at(15, 1), at(14, 30))?.event).toBe(review);
  });
  it("is not held against the time set aside for the same task", () => {
    const own = { title: "Write the launch post", start: at(14), team: false }, team = { ...own, team: true }, other = { ...own, title: "Dentist" };
    expect(withoutOwnTime([own, team, other], "Write the  launch post")).toEqual([team, other]);
    expect(withoutOwnTime([own], undefined)).toEqual([own]);
  });
  it("comes with the hand-off when the minutes are a length, counted from when it was sent", () => {
    const now = at(14), here = { workspace: "ws1" }, task = { id: "tsk_1", title: "Post" };
    expect(handedTask({ task, minutes: 48, at: now - 1000 }, here, now)?.until).toBe(now - 1000 + 48 * 60_000);
    for (const minutes of [9, 181, 12.5, "48", null, undefined]) expect(handedTask({ task, minutes, at: now }, here, now)).toEqual({ taskId: "tsk_1", title: "Post", place: here });
    expect(handedTask({ task, minutes: 48 }, here, now)).not.toHaveProperty("until");
  });
});

describe("the time focused on a task", () => {
  const done = (linkedTaskId: string | undefined, focusedMin: number, h: number, title = "Secret") => ({ ...(linkedTaskId ? { linkedTaskId } : {}), focusedMin, completedAt: new Date(at(h)).toISOString(), title });
  it("adds up its own blocks alone, and says when the last one ended", () => {
    const log = [done("tsk_1", 40, 9), done("tsk_2", 25, 10, "Other"), done(undefined, 25, 11, "Inbox"), done("tsk_1", 60, 12), done("tsk_1", 0, 13)];
    expect(taskTime(log, "tsk_1")).toEqual({ minutes: 100, last: at(12) });
    for (const task of ["tsk_9", undefined, "", { id: "tsk_1" }]) expect(taskTime(log, task)).toEqual({ minutes: 0 });
    expect(taskTime("odd", "tsk_1")).toEqual({ minutes: 0 });
  });
  it("counts as Where your time went does: a block without a task joins the one task of its title", () => {
    expect(taskTime([done("tsk_1", 40, 9, "Spec"), done(undefined, 10, 10, " spec ")], "tsk_1")).toEqual({ minutes: 50, last: at(10) });
    expect(taskTime([done("tsk_1", 40, 9, "Spec"), done("tsk_2", 5, 8, "Spec"), done(undefined, 10, 10, "Spec")], "tsk_1")).toEqual({ minutes: 40, last: at(9) });
  });
  it("says from when it counts once older blocks are no longer kept", () => {
    const full = [done("tsk_2", 40, 8), ...Array.from({ length: KEPT_BLOCKS - 1 }, () => done("tsk_1", 1, 10))];
    expect(taskTime(full, "tsk_1")).toEqual({ minutes: KEPT_BLOCKS - 1, last: at(10), since: at(8) });
    expect(taskTime(full.slice(1), "tsk_1")).not.toHaveProperty("since");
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
    await expect(ask({ kind: "user" }, "run_1")).rejects.toMatchObject({ code: "forbidden" });
  });
});
