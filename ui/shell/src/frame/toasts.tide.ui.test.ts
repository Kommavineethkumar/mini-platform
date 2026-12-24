// @vitest-environment happy-dom
// The shell's toast host under the Tide lab (BUILD.md row 18). Lab off: the stack gets exactly the props it got before
// and the store's own timer dismisses toasts, waiting while the person reads them (hover, focus, hidden window). Lab on: plain toasts carry their ttl as `duration`, the stack gets
// pauseOnHover, countdown and the undo window, and the store's timer leaves the dismissing to the stack (until the lab
// is turned off again). Requests are never timed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";

const stack = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("@mini/kit", async (importOriginal) => {
  const kit = await importOriginal<typeof import("@mini/kit")>();
  return { ...kit, ToastStack: (p: Record<string, unknown>) => { stack.props.push(p); return null; } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

import { UNDO_WINDOW_MS } from "@mini/kit";
import { labTide } from "../state/labSignals";
import { dismissedRequests, holdToasts, pendingRequests, toast, toasts } from "../state/store";
import { TIDE_TOAST_PROPS, Toasts, toastsHeld } from "./Overlays";

const request: ApprovalRequest = {
  id: "req_1", kind: "question", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, summary: "Which day works?", risk: "low", status: "pending",
  limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user",
  detail: { prompt: "Which day works?", choices: [{ id: "tue", label: "Tuesday" }], allowText: true },
};

let root: HTMLElement;
const last = () => stack.props.at(-1)!;
const items = () => last().items as Record<string, unknown>[];
const draw = () => act(() => { render(h(Toasts, {}), root); });

beforeEach(() => {
  vi.useFakeTimers();
  stack.props = [];
  toasts.value = [];
  pendingRequests.value = [];
  dismissedRequests.value = new Set();
  labTide.value = false;
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  labTide.value = false;
  toasts.value = [];
  pendingRequests.value = [];
  vi.useRealTimers();
});

describe("Toasts host and the Tide lab", () => {
  it("lab off: the stack gets the old props, no item is timed by the kit, and the store dismisses at the ttl", () => {
    toast("Copied");
    toast("Deleted the note", { action: "Undo" });
    pendingRequests.value = [request];
    draw();
    expect(Object.keys(last()).sort()).toEqual(["goShortcut", "items", "label", "onDismiss"]);
    expect(items().map((t) => [t.id, "duration" in t])).toEqual([[expect.any(Number), false], [expect.any(Number), false], ["req:req_1", false]]);
    act(() => { vi.advanceTimersByTime(4500); });
    expect(toasts.value.map((t) => t.text)).toEqual(["Deleted the note"]);
    act(() => { vi.advanceTimersByTime(2500); });
    expect(toasts.value).toEqual([]);
  });

  it("lab on: plain toasts carry their ttl, requests do not, and the stack gets pause, countdown and the undo window", () => {
    labTide.value = true;
    toast("Copied");
    toast("Deleted the note", { action: "Undo" });
    toast("Slow", { ttl: 12_000 });
    pendingRequests.value = [request];
    draw();
    expect(TIDE_TOAST_PROPS).toEqual({ pauseOnHover: true, pauseWhenHidden: true, countdown: true, undoWindowMs: UNDO_WINDOW_MS });
    expect(last()).toMatchObject({ label: "Notifications", pauseOnHover: true, pauseWhenHidden: true, countdown: true, undoWindowMs: 8000 });
    expect(items().map((t) => [t.text, t.duration])).toEqual([["Copied", 4500], ["Deleted the note", 7000], ["Slow", 12_000], ["Which day works?", undefined]]);
    expect("duration" in items()[3]!).toBe(false);
  });

  it("lab on: the store leaves the dismissing to the stack, and a toast still up when the lab goes off goes within one more ttl", () => {
    labTide.value = true;
    toast("Copied");
    act(() => { vi.advanceTimersByTime(4500 * 3); });
    expect(toasts.value.map((t) => t.text)).toEqual(["Copied"]);
    // The stack's own dismissal goes through onDismiss.
    draw();
    act(() => { (last().onDismiss as (id: number) => void)(toasts.value[0]!.id); });
    expect(toasts.value).toEqual([]);
    toast("Saved");
    act(() => { vi.advanceTimersByTime(1000); });
    labTide.value = false;
    act(() => { vi.advanceTimersByTime(4500); });
    expect(toasts.value).toEqual([]);
  });

  it("lab off: the store's timer waits while the person is reading the toasts, then dismisses within one more ttl", () => {
    let held = true;
    const release = holdToasts(() => held);
    try {
      toast("Copied");
      act(() => { vi.advanceTimersByTime(4500 * 3); });
      expect(toasts.value.map((t) => t.text)).toEqual(["Copied"]);
      held = false;
      act(() => { vi.advanceTimersByTime(4500); });
      expect(toasts.value).toEqual([]);
    } finally { release(); }
    // Once released, the hold no longer applies.
    held = true;
    toast("Saved");
    act(() => { vi.advanceTimersByTime(4500); });
    expect(toasts.value).toEqual([]);
  });

  it("counts the toasts as being read while the focus is in the stack or the window is hidden", () => {
    const stackEl = document.createElement("div");
    const inner = document.createElement("button");
    stackEl.appendChild(inner);
    document.body.appendChild(stackEl);
    try {
      expect(toastsHeld(stackEl)).toBe(false);
      inner.focus();
      expect(toastsHeld(stackEl)).toBe(true);
      inner.blur();
      expect(toastsHeld(null)).toBe(false);
      const vis = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      expect(toastsHeld(null)).toBe(true);
      vis.mockRestore();
    } finally { stackEl.remove(); }
  });

  it("follows the lab switch on the next render", () => {
    toast("Copied");
    draw();
    expect("pauseOnHover" in last()).toBe(false);
    act(() => { labTide.value = true; });
    draw();
    expect(last().pauseOnHover).toBe(true);
    expect(items()[0]!.duration).toBe(4500);
  });
});
