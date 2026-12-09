// @vitest-environment happy-dom
// The tide line (Tide lab, start-command.md §7 item 10): a toast whose timer runs out while the person is elsewhere
// collects at the window's bottom edge; a toast that was seen, one that is also on a page, and approval requests never
// do. The count is a button; the tray lists them newest first, with each action only while it is still good.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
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

import { labTide, labTideLine } from "../state/labSignals";
import { TIDE_MAX, TIDE_SEEN_MS, clearTide, dismissedRequests, pendingRequests, tide, toast, toastTimedOut, toasts } from "../state/store";
import { Toasts } from "./Overlays";
import { TideLine, agoText, tideAction, tideLevel } from "./TideLine";

let root: HTMLElement;
let focused = true;
let visibility: DocumentVisibilityState = "visible";
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const away = () => act(() => { focused = false; window.dispatchEvent(new Event("blur")); });
const back = () => act(() => { focused = true; window.dispatchEvent(new Event("focus")); });
const drawLine = () => act(() => { render(h(TideLine, {}), root); });
const count = () => root.querySelector<HTMLButtonElement>("button.tide-count");
const rows = () => [...root.querySelectorAll<HTMLElement>(".tide-item")];
const press = (el: Element | null | undefined) => act(() => { (el as HTMLElement).click(); });
/** Raise a toast and let the stack's timer run out on it (what the kit's onDismiss(id, "timeout") does). */
const timeOut = (text: string, o: Parameters<typeof toast>[1] = {}, upFor = 4500) => {
  const id = toast(text, o);
  wait(upFor);
  act(() => { toastTimedOut(id); });
  return id;
};

beforeEach(() => {
  vi.useFakeTimers();
  focused = true;
  visibility = "visible";
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  stack.props = [];
  toasts.value = [];
  pendingRequests.value = [];
  dismissedRequests.value = new Set();
  labTide.value = true;
  labTideLine.value = true;
  clearTide();
  window.dispatchEvent(new Event("focus"));
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  labTide.value = false;
  labTideLine.value = false;
  toasts.value = [];
  clearTide();
  vi.restoreAllMocks();
  delete (document as { visibilityState?: unknown }).visibilityState;
  vi.useRealTimers();
});

describe("what collects in the tide line", () => {
  it("a toast that times out while the window is unfocused collects; one the person saw does not", () => {
    timeOut("Seen");
    expect(tide.value).toEqual([]);
    away();
    timeOut("Missed while elsewhere");
    expect(tide.value.map((t) => t.text)).toEqual(["Missed while elsewhere"]);
    expect(toasts.value).toEqual([]);
  });

  it("a toast up while the window was hidden collects, even when the window is back for a moment at its timeout", () => {
    act(() => { visibility = "hidden"; document.dispatchEvent(new Event("visibilitychange")); });
    const id = toast("Build passed");
    wait(60_000);
    act(() => { visibility = "visible"; document.dispatchEvent(new Event("visibilitychange")); });
    wait(TIDE_SEEN_MS - 100);
    act(() => { toastTimedOut(id); });
    expect(tide.value.map((t) => t.text)).toEqual(["Build passed"]);
  });

  it("never collects a toast that is also on a page, or anything with the lab off", () => {
    away();
    timeOut("Could not save: shown on the page", { icon: "warn", alsoOnPage: true });
    labTide.value = false;
    timeOut("Lab off");
    expect(tide.value).toEqual([]);
  });

  it("never collects approval requests, and a close (not a timeout) only dismisses", () => {
    const request: ApprovalRequest = {
      id: "req_1", kind: "question", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, summary: "Which day works?", risk: "low", status: "pending",
      limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user",
      detail: { prompt: "Which day works?", choices: [{ id: "tue", label: "Tuesday" }], allowText: true },
    };
    away();
    const id = toast("Copied");
    pendingRequests.value = [request];
    act(() => { render(h(Toasts, {}), root); });
    const onDismiss = stack.props.at(-1)!.onDismiss as (id: string | number, reason: string) => void;
    act(() => { onDismiss("req:req_1", "timeout"); });
    act(() => { onDismiss(id, "closed"); });
    expect([...dismissedRequests.value]).toEqual(["req_1"]);
    expect(toasts.value).toEqual([]);
    expect(tide.value).toEqual([]);
    const id2 = toast("Moved to Work.");
    act(() => { onDismiss(id2, "timeout"); });
    expect(tide.value.map((t) => t.text)).toEqual(["Moved to Work."]);
  });

  it("keeps at most TIDE_MAX, oldest out first, and clears when the lab is turned off", () => {
    away();
    for (let i = 0; i < TIDE_MAX + 3; i++) timeOut(`n${i}`, {}, 0);
    expect(tide.value).toHaveLength(TIDE_MAX);
    expect(tide.value[0]!.text).toBe("n3");
    act(() => { labTide.value = false; });
    expect(tide.value).toEqual([]);
  });

  it("an action ends with the toast unless the caller says how long it lasts", () => {
    away();
    timeOut("Deleted the note", { action: "Undo", onAction: () => {} }, 8000);
    timeOut("Moved 3 files", { action: "Undo", onAction: () => {}, actionFor: 10 * 60_000 }, 8000);
    const [plain, long] = tide.value;
    expect(tideAction(plain!, Date.now())).toEqual({ live: false, why: "Undo is no longer possible: its time ran out just now." });
    expect(tideAction(long!, Date.now())).toEqual({ live: true });
    expect(tideAction(long!, long!.at + 10 * 60_000 + 3 * 60_000)!).toMatchObject({ live: false, why: expect.stringContaining("3 min ago") });
    expect(tideAction({ text: "x" } as never, 0)).toBeNull();
  });
});

describe("the line and its tray", () => {
  it("draws nothing while empty, then a count button that rises a level per notice up to five", () => {
    drawLine();
    expect(root.innerHTML).toBe("");
    away();
    timeOut("One");
    drawLine();
    expect(count()!.textContent).toBe("1 missed");
    expect(count()!.getAttribute("aria-label")).toBe("1 missed notice");
    expect(count()!.getAttribute("aria-expanded")).toBe("false");
    expect(root.querySelector<HTMLElement>(".tide")!.style.getPropertyValue("--tide-lv")).toBe("1");
    for (const t of ["Two", "Three", "Four", "Five", "Six"]) timeOut(t, {}, 0);
    drawLine();
    expect(count()!.getAttribute("aria-label")).toBe("6 missed notices");
    expect(root.querySelector<HTMLElement>(".tide")!.style.getPropertyValue("--tide-lv")).toBe("5");
    expect([0, 1, 3, 9].map(tideLevel)).toEqual([0, 1, 3, 5]);
  });

  it("opens a tray, newest first, runs a live action once and removes it, and shows an ended one disabled with why", () => {
    away();
    const undone = vi.fn();
    timeOut("Deleted the note", { action: "Undo", onAction: vi.fn() }, 8000);
    timeOut("Copied");
    timeOut("Moved 3 files", { action: "Undo", onAction: undone, actionFor: 60_000 }, 8000);
    back();
    drawLine();
    press(count());
    expect(count()!.getAttribute("aria-expanded")).toBe("true");
    const tray = root.querySelector<HTMLElement>("section.tide-tray")!;
    expect(count()!.getAttribute("aria-controls")).toBe(tray.id);
    expect(rows().map((r) => r.querySelector(".tide-text")!.textContent)).toEqual(["Moved 3 files", "Copied", "Deleted the note"]);
    // Copied has no action; the plain Undo ended with its toast.
    expect(rows()[1]!.querySelector(".btn")).toBeNull();
    const ended = rows()[2]!.querySelector<HTMLButtonElement>(".btn")!;
    expect(ended.disabled).toBe(true);
    expect(document.getElementById(ended.getAttribute("aria-describedby")!)!.textContent).toMatch(/^Undo is no longer possible/);
    const live = rows()[0]!.querySelector<HTMLButtonElement>(".btn")!;
    expect(live.disabled).toBe(false);
    press(live);
    expect(undone).toHaveBeenCalledTimes(1);
    expect(tide.value.map((t) => t.text)).toEqual(["Deleted the note", "Copied"]);
  });

  it("turns a live action disabled when its window ends while the tray is open", () => {
    away();
    timeOut("Moved 3 files", { action: "Undo", onAction: () => {}, actionFor: 10_000 }, 8000);
    drawLine();
    press(count());
    expect(rows()[0]!.querySelector<HTMLButtonElement>(".btn")!.disabled).toBe(false);
    wait(3000);
    expect(rows()[0]!.querySelector<HTMLButtonElement>(".btn")!.disabled).toBe(true);
  });

  it("removes one, clears all, and Esc closes the tray and puts focus back on the count", () => {
    away();
    timeOut("A", {}, 0); timeOut("B", {}, 0); timeOut("C", {}, 0);
    drawLine();
    press(count());
    press(rows()[0]!.querySelector(".tide-x"));
    expect(tide.value.map((t) => t.text)).toEqual(["A", "B"]);
    act(() => { root.querySelector(".tide-tray")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector(".tide-tray")).toBeNull();
    expect(document.activeElement).toBe(count());
    press(count());
    const clear = [...root.querySelectorAll<HTMLButtonElement>(".tide-head button")].find((b) => b.textContent === "Clear all")!;
    press(clear);
    expect(tide.value).toEqual([]);
    expect(root.innerHTML).toBe("");
  });

  it("is mounted by the toast host only with the lab on", () => {
    away();
    timeOut("Missed");
    act(() => { render(h(Toasts, {}), root); });
    expect(count()).not.toBeNull();
    act(() => { labTide.value = false; });
    act(() => { render(h(Toasts, {}), root); });
    expect(count()).toBeNull();
  });

  it("writes how long ago in words, and stops the rise under reduced motion", () => {
    expect([0, 59_000, 60_000, 59 * 60_000, 2 * 3_600_000].map(agoText)).toEqual(["just now", "just now", "1 min ago", "59 min ago", "2 h ago"]);
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "tideLine.css"), "utf8");
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.tide-line[^{]*\{ transition: none;/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*:root:not\(\[data-motion="full"\]\) \.tide-line/);
  });
});
