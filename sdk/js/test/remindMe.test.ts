// "Remind me" on an item of any app: the times offered, and what Mini's reminders are asked for.
import { describe, expect, it, vi } from "vitest";
import { pickedAt, remindInput, remindMe, remindTimes, withOffset } from "@mini/types/remindMe";

const at = (d: number, h: number, m = 0) => new Date(2026, 5, d, h, m).getTime();
const labels = (now: number) => remindTimes(now).map((t) => t.label);
const about = { app: "dev.mini.invoices", params: { invoice: "i1" } };

describe("the times that make sense now", () => {
  it("offers an hour, this evening, tomorrow morning and next week, soonest first", () => {
    // Wednesday 10 June 2026, noon.
    expect(remindTimes(at(10, 12))).toEqual([{ id: "hour", label: "In 1 hour", at: at(10, 13) }, { id: "evening", label: "This evening", at: at(10, 18) }, { id: "morning", label: "Tomorrow morning", at: at(11, 9) }, { id: "week", label: "Next week", at: at(15, 9) }]);
  });
  it("hides this evening once it is near or here, and an hour on into the small hours", () => {
    expect(labels(at(10, 17, 30))).toEqual(["In 1 hour", "Tomorrow morning", "Next week"]);
    expect(labels(at(10, 23, 30))).toEqual(["Tomorrow morning", "Next week"]);
  });
  it("on a Sunday next week is tomorrow morning, said once; on a Monday it is a week on", () => {
    expect(labels(at(14, 12))).toEqual(["In 1 hour", "This evening", "Tomorrow morning"]);
    expect(remindTimes(at(15, 12)).at(-1)).toEqual({ id: "week", label: "Next week", at: at(22, 9) });
  });
  it("takes the person's own evening and morning", () => {
    expect(remindTimes(at(10, 12), 20 * 60 + 30, 7 * 60).map((t) => t.at)).toEqual([at(10, 13), at(10, 20, 30), at(11, 7), at(15, 7)]);
  });
});

describe("what is asked for", () => {
  it("says the moment with its offset, links back to the item, and keeps it until done only when asked", () => {
    const t = at(11, 9);
    expect(Date.parse(withOffset(t))).toBe(t);
    expect(remindInput({ text: "  Look at   invoice 7 ", about }, t)).toEqual({ text: "Look at invoice 7", at: withOffset(t), about });
    expect(remindInput({ text: "x", about, keep: true }, t)).toMatchObject({ keep: true });
  });
  it("reads a day and a time of one's own, and none that is past", () => {
    expect(pickedAt("2026-06-12", "17:00", at(10, 12))).toBe(at(12, 17));
    expect(pickedAt("2026-06-09", "17:00", at(10, 12))).toBeNull();
    expect(pickedAt("", "17:00", at(10, 12))).toBeNull();
  });
  it("sets it through the app's own invoke, and says why when Mini did not take it", async () => {
    const invoke = vi.fn(async () => ({ status: "ok", output: { id: "r1", nextAt: at(11, 9) } }));
    expect(await remindMe(invoke, { text: "Look", about }, at(11, 9))).toEqual({ id: "r1", at: at(11, 9) });
    expect(invoke).toHaveBeenCalledWith("platform.reminder.set.v1", { text: "Look", at: withOffset(at(11, 9)), about });
    await expect(remindMe(async () => ({ status: "pending" }), { text: "Look", about }, 1)).rejects.toThrow("It waits for your answer in Requests.");
    await expect(remindMe(async () => ({ status: "denied", error: { message: "Unknown action" } }), { text: "Look", about }, 1)).rejects.toThrow(/Platform tools/);
    await expect(remindMe(async () => { throw new Error("offline"); }, { text: "Look", about }, 1)).rejects.toThrow("Mini could not set the reminder. Try again.");
  });
});
