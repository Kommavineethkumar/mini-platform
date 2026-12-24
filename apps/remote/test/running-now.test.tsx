/** @vitest-environment happy-dom */
// The phone's first screen lists what runs on the computer, and can start a timer there.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { AGENT_APP_ID, REMINDER_SET, emptySnapshot, runningNow, timerInput, timerLength } from "../src/model";
import type { RemoteLiveActivity } from "../src/protocol";
import { RunningNow, SetTimer } from "../src/ui/RunningNow";
import type { RemoteCtl } from "../src/ui/state";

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

  it("says on the phone too that a timer is up, once, and not one that was cancelled", async () => {
    vi.useFakeTimers({ now: T0 });
    const { ctl } = ctlWith([TEA, { ...TEA, key: "core.timer/gone", id: "gone", title: "Gone", endsAt: T0 + 60_000 }]);
    const root = show(<RunningNow ctl={ctl} runCards={false} />);
    act(() => { render(<RunningNow ctl={{ ...ctl, snapshot: ctlWith([TEA]).ctl.snapshot }} runCards={false} />, root); });
    await act(async () => { await vi.advanceTimersByTimeAsync(95_000); });
    expect((ctl.say as ReturnType<typeof vi.fn>).mock.calls).toEqual([["Time is up: Tea", "ok"]]);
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
