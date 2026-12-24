/** @vitest-environment happy-dom */
// The phone's first screen lists what runs on the computer, and can start a timer there.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { AGENT_APP_ID, REMINDER_LIST, REMINDER_REMOVE, REMINDER_SET, emptySnapshot, fieldTime, momentLabel, moments, putBackInput, readReminders, reminderInput, reminderWhen, runningNow, againInput, timerInput, timerLength } from "../src/model";
import type { RemoteLiveActivity } from "../src/protocol";
import { RunningNow, SetTimer } from "../src/ui/RunningNow";
import type { RemoteCtl } from "../src/ui/state";
import { WentOff, useWentOff } from "../src/ui/WentOff";

const T0 = Date.parse("2026-03-01T10:00:00Z");
const TEA: RemoteLiveActivity = { key: "core.timer/tea", appId: "core.timer", appName: "Timer", id: "tea", kind: "timer", title: "Tea", endsAt: T0 + 90_000, actions: [{ id: "more", label: "Add 5 min" }, { id: "cancel", label: "Cancel" }] };
const EXPORT: RemoteLiveActivity = { key: "dev.mini.creative/export", appId: "dev.mini.creative", appName: "Creative", id: "export", kind: "progress", title: "Exporting", progress: 0.4 };
const RUN: RemoteLiveActivity = { key: `${AGENT_APP_ID}/run`, appId: AGENT_APP_ID, appName: "Agent", id: "run", kind: "agent", title: "Tidying notes" };

const roots: HTMLElement[] = [];
afterEach(() => { for (const r of roots.splice(0)) { render(null, r); r.remove(); } vi.useRealTimers(); });
function ctlWith(activities: RemoteLiveActivity[], over: Partial<Record<string, unknown>> = {}) {
  const empty = emptySnapshot();
  const send = vi.fn(async () => ({ ok: true }));
  return { ctl: { snapshot: { ...empty, shell: { ...empty.shell, activities } }, settings: { showTopbarActivities: true }, feedback: {}, visible: true, haptic: vi.fn(), say: vi.fn(), send, ...over } as unknown as RemoteCtl, send };
}
function show(ui: preact.ComponentChildren) { const root = document.createElement("div"); document.body.append(root); roots.push(root); act(() => { render(ui, root); }); return root; }
const button = (root: HTMLElement, text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);

const Went = ({ ctl }: { ctl: RemoteCtl }) => <WentOff ctl={ctl} went={useWentOff(ctl, true)} />;

describe("running now", () => {
  it("counts a timer down and sends its buttons to the computer, with no cross that would only hide it", async () => {
    vi.useFakeTimers({ now: T0 });
    const { ctl, send } = ctlWith([TEA, EXPORT]);
    const root = show(<RunningNow ctl={ctl} runCards={false} />);
    expect(root.querySelector("h2")?.textContent).toBe("Running now");
    expect(root.querySelector(".actv-cd")?.textContent).toBe("1:30");
    await act(async () => { button(root, "Add 5 min")!.click(); });
    expect(send).toHaveBeenCalledWith({ op: "activity_action", key: "core.timer/tea", action: "more" }, expect.any(String));
    expect(root.querySelector('[aria-label="Dismiss Tea"]')).toBeNull();
    expect(root.querySelector('[aria-label="Dismiss Exporting"]')).not.toBeNull();
  });

  it("counts a stopwatch up, and stands still where a paused one is", async () => {
    vi.useFakeTimers({ now: T0 });
    const watch: RemoteLiveActivity = { key: "core.stopwatch/stopwatch", appId: "core.stopwatch", appName: "Stopwatch", id: "stopwatch", kind: "timer", title: "Stopwatch", startedAt: T0 - 64_600, actions: [{ id: "pause", label: "Pause" }] };
    const root = show(<RunningNow ctl={ctlWith([watch]).ctl} runCards={false} />);
    const clock = () => root.querySelector(".actv-cd")?.textContent;
    expect(clock()).toBe("1:04");
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(clock()).toBe("1:07");
    const { startedAt: _, ...still } = watch;
    act(() => { render(<RunningNow ctl={ctlWith([{ ...still, compact: { text: "1:08" } }]).ctl} runCards={false} />, root); });
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(clock()).toBe("1:08");
  });

  it("says on the phone too that a timer is up, once, and not one that was cancelled", async () => {
    vi.useFakeTimers({ now: T0 });
    const { ctl } = ctlWith([TEA, { ...TEA, key: "core.timer/gone", id: "gone", title: "Gone", endsAt: T0 + 60_000 }]);
    const root = show(<Went ctl={ctl} />);
    act(() => { render(<Went ctl={{ ...ctl, snapshot: ctlWith([TEA]).ctl.snapshot }} />, root); });
    expect(root.textContent).toBe("");
    await act(async () => { await vi.advanceTimersByTimeAsync(95_000); });
    expect((ctl.say as ReturnType<typeof vi.fn>).mock.calls).toEqual([["Time is up: Tea", "ok"]]);
    // It stays, for whoever looks later, until it is answered.
    await act(async () => { await vi.advanceTimersByTimeAsync(600_000); });
    expect(root.querySelector(".actv")?.textContent).toContain(`Tea${momentLabel(TEA.endsAt!)}`);
    act(() => { button(root, "Done")!.click(); });
    expect(root.textContent).toBe("");
  });

  it("sets one that came again, for ten minutes or an hour, and its card goes", async () => {
    vi.useFakeTimers({ now: T0 });
    const apps = [{ id: "dev.mini.platform", name: "Platform tools", actions: [{ id: REMINDER_SET }] }];
    const { ctl, send } = ctlWith([TEA, { ...TEA, key: "core.timer/five", id: "five", title: "5-minute timer" }]);
    const withSet = { ...ctl, snapshot: { ...ctl.snapshot, apps } } as unknown as RemoteCtl;
    const root = show(<Went ctl={withSet} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(90_000); });
    const card = (title: string) => root.querySelector<HTMLElement>(`.actv[aria-label="${title}"]`)!;
    await act(async () => { button(card("Tea"), "In 1 hour")!.click(); });
    expect(send).toHaveBeenLastCalledWith({ op: "invoke_action", action: REMINDER_SET, input: { text: "Tea", at: new Date(T0 + 90_000 + 3_600_000).toISOString() } }, "again:core.timer/tea:60");
    expect(card("Tea")).toBeNull();
    await act(async () => { button(card("5-minute timer"), "Again in 10 min")!.click(); });
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ input: { text: "10-minute timer is up", at: new Date(T0 + 90_000 + 600_000).toISOString() } }), "again:core.timer/five:10");
    expect(root.textContent).toBe("");
  });

  it("puts the card away when the computer sets it again, and offers no other time for a hidden name or another app's timer", async () => {
    vi.useFakeTimers({ now: T0 });
    const { ctl } = ctlWith([TEA]);
    const root = show(<Went ctl={ctl} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(90_000); });
    expect(root.querySelectorAll(".actv")).toHaveLength(1);
    act(() => { render(<Went ctl={{ ...ctl, snapshot: ctlWith([{ ...TEA, key: "core.timer/new", id: "new", endsAt: T0 + 700_000 }]).ctl.snapshot }} />, root); });
    expect(root.textContent).toBe("");
    expect(againInput({ key: "core.timer/x", title: "Timer", at: T0 }, 10)).toBeNull();
    expect(againInput({ key: "dev.mini.focus/block", title: "Focus", at: T0 }, 10)).toBeNull();
  });

  it("does not list a timer whose time came as running", () => {
    vi.useFakeTimers({ now: T0 });
    expect(show(<RunningNow ctl={ctlWith([{ ...TEA, title: "Time is up: Tea", actions: [], endsAt: T0 - 1_000 }]).ctl} runCards={false} />).textContent).toBe("");
  });

  it("shows nothing with nothing running, or with top bar alerts off", () => {
    expect(show(<RunningNow ctl={ctlWith([]).ctl} runCards={false} />).textContent).toBe("");
    expect(show(<RunningNow ctl={ctlWith([TEA], { settings: { showTopbarActivities: false } }).ctl} runCards={false} />).textContent).toBe("");
  });

  it("leaves out the Agent's runs while each has its own card", () => {
    const { ctl } = ctlWith([RUN, TEA]);
    expect(runningNow(ctl.snapshot, true)).toEqual([TEA]);
    expect(runningNow(ctl.snapshot, false)).toEqual([RUN, TEA]);
  });
});

describe("a timer from the phone", () => {
  it("is a reminder that comes once, named or saying how long it was", () => {
    expect(timerInput(10, "  Pasta  on ", T0)).toEqual({ text: "Pasta on", at: "2026-03-01T10:10:00.000Z" });
    expect(timerInput(5, " ", T0).text).toBe("5-minute timer is up");
    expect(timerInput(60, "", T0).text).toBe("1-hour timer is up");
    expect([5, 60].map(timerLength)).toEqual(["5 min", "1 h"]);
  });

  it("starts at one press, says where it rings and closes", async () => {
    vi.useFakeTimers({ now: T0 });
    const { ctl, send } = ctlWith([]), close = vi.fn();
    const root = show(<SetTimer ctl={ctl} onClose={close} />);
    const name = root.querySelector("input")!;
    act(() => { name.value = "Pasta"; name.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { button(root, "10 min")!.click(); });
    expect(send).toHaveBeenCalledWith({ op: "invoke_action", action: REMINDER_SET, input: { text: "Pasta", at: "2026-03-01T10:10:00.000Z" } }, "timer:10");
    expect(ctl.say).toHaveBeenCalledWith("Timer set for 10 min. It rings on your computer.", "ok");
    expect(close).toHaveBeenCalled();
  });

  it("stays open when the computer did not take it, so nothing typed is lost", async () => {
    const close = vi.fn(), send = vi.fn(async () => ({ ok: false }));
    const root = show(<SetTimer ctl={ctlWith([], { send }).ctl} onClose={close} />);
    await act(async () => { button(root, "5 min")!.click(); });
    expect(close).not.toHaveBeenCalled();
    expect(button(root, "5 min")!.disabled).toBe(false);
  });
});

describe("reminders from the phone", () => {
  const LIST = { reminders: [
    { id: "vit", text: "Take vitamins", when: "Every day at 9:00 AM", nextAt: T0 + 22 * 3_600_000, daily: "13:30" },
    { id: "tea", text: "Tea", when: "Once", nextAt: T0 + 90_000 },
    { id: "mum", text: "Call mum", when: "Once", nextAt: T0 + 5 * 3_600_000 },
  ] };
  const listing = (activities: RemoteLiveActivity[] = []) => {
    const { ctl, send } = ctlWith(activities);
    send.mockImplementation((async (c: { action: string }) => (c.action === REMINDER_LIST ? { ok: true, output: LIST } : { ok: true })) as never);
    return { ctl, send };
  };
  const type = (root: HTMLElement, sel: string, value: string) => act(() => { const i = root.querySelector<HTMLInputElement>(sel)!; i.value = value; i.dispatchEvent(new Event("input", { bubbles: true })); });

  it("offers this evening only while it is ahead, and says when in words", () => {
    const noon = new Date(2026, 2, 1, 12).getTime(), late = new Date(2026, 2, 1, 17, 30).getTime();
    expect(moments(noon).map((m) => m.label)).toEqual(["This evening", "Tomorrow morning"]);
    expect(moments(late).map((m) => m.label)).toEqual(["Tomorrow morning"]);
    expect(momentLabel(moments(noon)[0]!.at, noon)).toMatch(/^Today, /);
    expect(momentLabel(moments(noon)[1]!.at, noon)).toMatch(/^Tomorrow, /);
    expect(new Date(fieldTime(late)).getTime()).toBe(late);
  });

  it("says when as the computer's own page does", () => {
    const at = new Date(2026, 2, 1, 9).getTime(), nine = new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    expect(reminderWhen({ id: "a", text: "A", repeat: "Daily at 09:00", at, daily: "09:00" })).toBe(`Every day at ${nine}`);
    expect(reminderWhen({ id: "a", text: "A", repeat: "Every 2 hours", at, every: "2h" })).toBe(`Every 2 hours, next ${nine}`);
  });

  it("says the days one comes on, and keeps them when it is put back", () => {
    const [r] = readReminders({ reminders: [{ id: "bins", text: "Bins", when: "Mon, Thu at 13:30", nextAt: T0 + 22 * 3_600_000, daily: "13:30", days: [1, 4] }] });
    expect(reminderWhen(r!)).toMatch(/^Every Monday and Thursday at /);
    expect(putBackInput(r!)).toMatchObject({ daily: "13:30", days: [1, 4], tzOffsetMinutes: 330 });
  });

  it("sets one that repeats, with the time as the phone has it", () => {
    const at = new Date(2026, 2, 4, 9, 5).getTime();
    expect(reminderInput("Rent", at, "month").input).toMatchObject({ text: "Rent", at: new Date(at).toISOString(), repeats: "month", timeZone: expect.any(String) });
    expect(reminderInput("Rent", at, "month").said).toMatch(/^every month on the 4th at 9:05/);
    expect(reminderInput("Bins", at, "week")).toMatchObject({ input: { daily: "09:05", days: [3] }, said: expect.stringMatching(/^every Wednesday at/) });
    expect(reminderInput("Pills", at, "day").input).not.toHaveProperty("days");
    expect(reminderInput("Call", at, "once").input).toEqual({ text: "Call", at: new Date(at).toISOString() });
    const [r] = readReminders({ reminders: [{ id: "rent", text: "Rent", when: "Every month", nextAt: at, repeats: "month", day: 31, timeZone: "Asia/Kolkata" }] });
    expect(reminderWhen(r!)).toMatch(/^Every month on the last day at/);
    expect(putBackInput(r!)).toEqual({ id: "rent", text: "Rent", at: new Date(at).toISOString(), repeats: "month", day: 31, timeZone: "Asia/Kolkata" });
  });

  it("puts a daily one back in the zone it was set in", () => {
    expect(putBackInput(readReminders(LIST).find((r) => r.id === "vit")!)).toEqual({ id: "vit", text: "Take vitamins", daily: "13:30", tzOffsetMinutes: 330 });
    expect(putBackInput({ id: "x", text: "X", repeat: "Repeats", at: null })).toBeNull();
  });

  it("asks what for, then sets it for the time picked", async () => {
    vi.useFakeTimers({ now: T0 });
    const { ctl, send } = listing(), close = vi.fn();
    const root = show(<SetTimer ctl={ctl} onClose={close} />);
    expect(button(root, "Remind me")!.disabled).toBe(true);
    type(root, 'input[type="datetime-local"]', fieldTime(T0 + 3 * 3_600_000));
    send.mockClear();
    await act(async () => { button(root, "Remind me")!.click(); });
    expect(send).not.toHaveBeenCalled();
    type(root, 'input[type="text"]', "Call the bank");
    await act(async () => { button(root, "Remind me")!.click(); });
    expect(send).toHaveBeenCalledWith({ op: "invoke_action", action: REMINDER_SET, input: { text: "Call the bank", at: new Date(T0 + 3 * 3_600_000).toISOString() } }, "at:picked");
    expect(close).toHaveBeenCalled();
  });

  it("lists what is set, less what already counts down, and takes one off and puts it back", async () => {
    vi.useFakeTimers({ now: T0 });
    const { ctl, send } = listing([TEA]);
    const root = show(<SetTimer ctl={ctl} onClose={vi.fn()} />);
    await act(async () => { await Promise.resolve(); });
    expect([...root.querySelectorAll(".kept strong")].map((x) => x.textContent)).toEqual(["Call mum", "Take vitamins"]);
    await act(async () => { button(root, "Take off")!.click(); await vi.advanceTimersByTimeAsync(0); });
    expect(send).toHaveBeenLastCalledWith({ op: "invoke_action", action: REMINDER_REMOVE, input: { id: "mum" } }, "off:mum");
    expect(root.querySelector(".kept .gone")?.textContent).toContain("Taken off");
    await act(async () => { button(root, "Put back")!.click(); await vi.advanceTimersByTimeAsync(0); });
    expect(send).toHaveBeenLastCalledWith({ op: "invoke_action", action: REMINDER_SET, input: { id: "mum", text: "Call mum", at: new Date(T0 + 5 * 3_600_000).toISOString() } }, "off:mum");
    expect(root.querySelector(".kept .gone")).toBeNull();
  });
});
