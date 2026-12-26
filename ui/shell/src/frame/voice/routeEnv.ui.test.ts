// @vitest-environment happy-dom
// A button of a live entry that runs in place offers the Undo a widget's button has (docs/CONTRACT.md § 3.11).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyActivities } from "@mini/sdk/activities";
import { api } from "../../api/client";
import { activityState, receiveActivity, routeAct } from "../../state/islandActivities";
import { apps, toasts } from "../../state/store";
import { routeEnv } from "./routeEnv";

const HERE = { locked: false, presenting: false };
const button = (id: string, label: string, action: string) => ({ id, label, action, input: {} });
const PAUSE = button("pause", "Pause", "focus.pause.v1"), MORE = button("more", "Add 5 min", "focus.more.v1"), RESUME = button("resume", "Resume", "focus.resume.v1");
const show = (actions: unknown[]) => receiveActivity({ v: 1, appId: "a.focus", op: "start", id: "block", activity: { id: "block", kind: "timer", title: "Focus", priority: "normal", actions } });
const press = async (id: string) => { expect(routeAct(routeEnv, "action", "a.focus/block", id, activityState.value, [], HERE)).toBe("ok"); await vi.advanceTimersByTimeAsync(300); };
const said = () => toasts.value.map((t) => ({ text: t.text, action: t.action }));

beforeEach(() => {
  vi.useFakeTimers();
  toasts.value = [];
  activityState.value = emptyActivities();
  const own = (id: string, sideEffect = "local") => ({ id, title: id, sideEffect });
  apps.value = [{ id: "a.focus", enabled: true, manifest: { name: "Focus", actions: [own(PAUSE.action), own(MORE.action), own(RESUME.action), own("focus.tell.v1", "external")] } }] as never;
  show([PAUSE, MORE]);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); apps.value = []; });

describe("a live entry's button", () => {
  it("offers Undo when the answer says how to take it back, and Undo runs that", async () => {
    const invoke = vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: { undo: { action: MORE.action, input: { minutes: -5 } } } } as never);
    await press("more");
    expect(said()).toEqual([{ text: "Add 5 min: done", action: "Undo" }]);
    invoke.mockResolvedValue({ status: "ok", output: {} } as never);
    toasts.value[0]?.onAction?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(invoke).toHaveBeenLastCalledWith({ action: MORE.action, input: { minutes: -5 } });
  });
  it("says the button's own words once it worked, with Undo only when there is one", async () => {
    show([{ ...MORE, done: "5 minutes added" }]);
    const invoke = vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: { undo: { action: MORE.action, input: { minutes: -5 } } } } as never);
    await press("more");
    expect(said()).toEqual([{ text: "5 minutes added", action: "Undo" }]);
    toasts.value = [];
    invoke.mockResolvedValue({ status: "ok", output: {} } as never);
    await press("more");
    expect(said()).toEqual([{ text: "5 minutes added", action: undefined }]);
    toasts.value = [];
    invoke.mockResolvedValue({ status: "denied", error: { message: "Not now." } } as never);
    await press("more");
    expect(said()).toEqual([{ text: "Not now.", action: undefined }]);
  });
  it("says nothing when the opposite button now stands in its place", async () => {
    vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: { undo: { action: RESUME.action, input: {} } } } as never);
    routeAct(routeEnv, "action", "a.focus/block", "pause", activityState.value, [], HERE);
    await vi.advanceTimersByTimeAsync(50);
    show([RESUME]); // the entry's own change comes a little after the answer
    await vi.advanceTimersByTimeAsync(300);
    expect(said()).toEqual([]);
  });
  it("offers nothing for an answer without one, another app's action, one that sends something out, or a press that did not run", async () => {
    const invoke = vi.spyOn(api, "invoke");
    for (const output of [{}, undefined, { undo: { action: "files.wipe.v1" } }, { undo: { action: "focus.tell.v1" } }]) {
      invoke.mockResolvedValue({ status: "ok", output } as never);
      await press("more");
    }
    expect(said()).toEqual([]);
    invoke.mockResolvedValue({ status: "denied", error: { message: "Not now." } } as never);
    await press("more");
    expect(said()).toEqual([{ text: "Not now.", action: undefined }]);
  });
});
