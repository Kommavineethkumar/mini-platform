// @vitest-environment happy-dom
// The ?perf=1 overlay lists the latest app opens, newest first, and can be hidden.
import { afterEach, beforeEach, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { frameOpens, type FrameOpen } from "../state/frameTiming";
import { FrameOpensOverlay, OVERLAY_ROWS, resetFrameOpensOverlay } from "./FrameOpensOverlay";

let root: HTMLElement;
const open = (app: string, over: Partial<FrameOpen> = {}): FrameOpen => ({ app, instance: app, prewarmed: false, ok: true, loadMs: 12, readyMs: 30, shownToReadyMs: 5, askToShownMs: 8, askToReadyMs: 33, ...over });

beforeEach(() => { root = document.createElement("div"); document.body.append(root); frameOpens.value = []; resetFrameOpensOverlay(); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

it("draws nothing unless it is switched on", () => {
  act(() => { render(h(FrameOpensOverlay, { on: false }), root); });
  expect(root.querySelector(".fo-overlay")).toBeNull();
});

it("says so when nothing has opened, then lists the newest opens first, capped", () => {
  act(() => { render(h(FrameOpensOverlay, { on: true }), root); });
  expect(root.textContent).toContain("No app has opened yet.");
  act(() => { frameOpens.value = Array.from({ length: OVERLAY_ROWS + 3 }, (_, i) => open(`app${i}`)); });
  const heads = [...root.querySelectorAll("tbody th")].map((n) => n.textContent);
  expect(heads).toHaveLength(OVERLAY_ROWS);
  expect(heads[0]).toBe(`app${OVERLAY_ROWS + 2}`);
});

it("shows a failed open as failed and a missing time as a dash", () => {
  frameOpens.value = [open("mail", { ok: false, loadMs: null, askToShownMs: null, askToReadyMs: null })];
  act(() => { render(h(FrameOpensOverlay, { on: true }), root); });
  const cells = [...root.querySelectorAll("tbody td")].map((n) => n.textContent);
  expect(cells).toEqual(["–", "–", "30", "failed"]);
});

it("Hide is a button that removes the overlay", () => {
  act(() => { render(h(FrameOpensOverlay, { on: true }), root); });
  const btn = root.querySelector<HTMLButtonElement>(".fo-head button");
  expect(btn?.tagName).toBe("BUTTON");
  act(() => { btn?.click(); });
  expect(root.querySelector(".fo-overlay")).toBeNull();
});

it("the Ready column counts from the ask, and falls back to the frame's own clock when no ask was noted", () => {
  frameOpens.value = [open("notes", { readyMs: 900, askToReadyMs: 40 }), open("mail", { readyMs: 70, askToReadyMs: null })];
  act(() => { render(h(FrameOpensOverlay, { on: true }), root); });
  const ready = [...root.querySelectorAll("tbody tr")].map((r) => r.querySelectorAll("td")[2]?.textContent);
  expect(ready).toEqual(["70", "40"]);
});
