// Pressing Join on the reminder card: the shell sends `activity.action {id, action}` to Schedule, and watchReminderJoin hands
// it to the same join that the Join button on the screen uses. It must return at once (the shell gives a command ~2.5 s).
import { describe, expect, it, vi } from "vitest";
import { REMINDER_ACTIVITY_ID } from "../src/reminders";
import { watchReminderJoin } from "../src/reminderJoin";

type Press = { id: string; action: string };
function fakeMini() {
  const subs = new Set<(e: Press) => unknown>();
  return {
    activities: { onAction: vi.fn((fn: (e: Press) => unknown) => { subs.add(fn); return () => { subs.delete(fn); }; }) },
    /** What the SDK does with a press: the first non-undefined listener result becomes the command's answer. */
    send: (e: Press) => { let out: unknown; for (const fn of [...subs]) { const r = fn(e); if (r !== undefined) out = r; } return out; },
    count: () => subs.size,
  };
}
const press = (id: string, action: string): Press => ({ id, action });

describe("watchReminderJoin", () => {
  it("a Join press on the reminder joins that event, and says a refusal through `say`", () => {
    const m = fakeMini();
    const join = vi.fn(async () => ({ joined: true }));
    const say = vi.fn();
    watchReminderJoin(m as never, say, join);
    m.send(press(REMINDER_ACTIVITY_ID, "join.evt-1"));
    expect(join).toHaveBeenCalledWith({ id: "evt-1" }, say);
  });

  it("returns at once while the join is still waiting", () => {
    const m = fakeMini();
    const join = vi.fn(() => new Promise<never>(() => {}));
    watchReminderJoin(m as never, vi.fn(), join);
    // A returned promise would be waited for by the SDK; the answer must be nothing, so the press is answered at once.
    expect(m.send(press(REMINDER_ACTIVITY_ID, "join.evt-1"))).toBeUndefined();
    expect(join).toHaveBeenCalledTimes(1);
  });

  it("ignores another activity, another action and an unsafe or missing event id", () => {
    const m = fakeMini();
    const join = vi.fn(async () => ({ joined: true }));
    watchReminderJoin(m as never, vi.fn(), join);
    m.send(press("other", "join.evt-1"));
    m.send(press(REMINDER_ACTIVITY_ID, "open.evt-1"));
    m.send(press(REMINDER_ACTIVITY_ID, "join.EVT/1"));
    m.send(press(REMINDER_ACTIVITY_ID, ""));
    expect(join).not.toHaveBeenCalled();
  });

  it("a join that throws does not surface as an unhandled rejection", async () => {
    const m = fakeMini();
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    watchReminderJoin(m as never, vi.fn(), async () => { throw new Error("boom"); });
    m.send(press(REMINDER_ACTIVITY_ID, "join.evt-1"));
    await new Promise((r) => setTimeout(r, 20));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("returns an unsubscribe that stops listening", () => {
    const m = fakeMini();
    const join = vi.fn(async () => ({ joined: true }));
    const off = watchReminderJoin(m as never, vi.fn(), join);
    off();
    expect(m.count()).toBe(0);
    m.send(press(REMINDER_ACTIVITY_ID, "join.evt-1"));
    expect(join).not.toHaveBeenCalled();
  });
});
