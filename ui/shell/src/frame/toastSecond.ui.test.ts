// @vitest-environment happy-dom
// PO4: an app's toast may carry a second button (`toast` bridge message `secondAction`). It is drawn after the first, a
// press runs it once and takes the toast away, and it is only ever pressed on the toast itself: never Undo, never kept by
// the tide line. A toast with one action is drawn exactly as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const stack = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("@mini/kit", async (importOriginal) => {
  const kit = await importOriginal<typeof import("@mini/kit")>();
  return { ...kit, ToastStack: (p: Record<string, unknown>) => { stack.props.push(p); return null; } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

import { labTide, labTideLine } from "../state/labSignals";
import { clearTide, isUndoAction, runTideAction, tide, toast, toastTimedOut, toasts } from "../state/store";
import { Toasts } from "./Overlays";

interface Item { id: string | number; text: string; actions?: { label: string; kind?: string; run: () => void }[] }
let root: HTMLElement;
const items = () => (stack.props.at(-1)?.items ?? []) as Item[];
const item = (id: number) => {
  const t = items().find((x) => x.id === id);
  if (!t) throw new Error(`toast ${id} not drawn`);
  return t;
};
const draw = () => act(() => { render(h(Toasts, {}), root); });

beforeEach(() => {
  stack.props = [];
  toasts.value = [];
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  labTide.value = false;
  labTideLine.value = false;
  toasts.value = [];
  clearTide();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a toast's second button", () => {
  it("is drawn after the first; a press runs only it, once, and the toast goes", () => {
    const first = vi.fn();
    const second = vi.fn();
    const id = toast("Draft saved", { from: "Notes", action: "Open", onAction: first, second: { label: "Share", run: second } });
    draw();
    const acts = item(id).actions ?? [];
    expect(acts.map((a) => a.label)).toEqual(["Open", "Share"]);
    act(() => { acts[1]?.run(); });
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(toasts.value.some((t) => t.id === id)).toBe(false);
  });

  it("leaves a one-action toast exactly as before", () => {
    const run = vi.fn();
    const id = toast("Saved", { from: "Notes", action: "Undo", onAction: run });
    expect(toasts.value.find((t) => t.id === id)?.second).toBeUndefined();
    draw();
    const acts = item(id).actions ?? [];
    expect(acts.map((a) => a.label)).toEqual(["Undo"]);
    act(() => { acts[0]?.run(); });
    expect(run).toHaveBeenCalledTimes(1);
    expect(toasts.value.some((t) => t.id === id)).toBe(false);
  });

  it("is dropped without a first action, or with the first one's label", () => {
    const run = () => {};
    const alone = toast("Hi", { second: { label: "Share", run } });
    const same = toast("Hi", { action: "Open", onAction: run, second: { label: " open ", run } });
    expect(toasts.value.find((t) => t.id === alone)?.second).toBeUndefined();
    expect(toasts.value.find((t) => t.id === same)?.second).toBeUndefined();
    draw();
    expect(item(alone).actions).toBeUndefined();
    expect(item(same).actions?.map((a) => a.label)).toEqual(["Open"]);
  });

  it("is never Undo and never kept by the tide line, even when labelled Undo", () => {
    labTide.value = true;
    labTideLine.value = true;
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    window.dispatchEvent(new Event("blur"));
    const first = vi.fn();
    const second = vi.fn();
    const id = toast("Message moved", {
      from: "Mail", source: { app: "dev.mini.mail" }, action: "Open", onAction: first, second: { label: "Undo", run: second }, ttl: 600_000,
    });
    const raised = toasts.value.find((t) => t.id === id);
    expect(raised && isUndoAction(raised)).toBe(false);
    toastTimedOut(id);
    const missed = tide.value.find((t) => t.id === id);
    expect(missed?.action).toBe("Open");
    expect(missed?.appAction).toBe(true);
    expect(missed && "second" in missed).toBe(false);
    expect(runTideAction(id)).toBe(false);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
  });
});
