// @vitest-environment happy-dom
// The restored-session line goes: its words fade where they stood, under the panes that move up over them (RoomAbove.tsx).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { applyMotion, clearGhosts } from "@mini/kit";
import { resumeInfo, resumeStripEnabled } from "../state/store";
import { must } from "../testSupport";
import { setPaneMotionTouched } from "./paneSettle";
import { resumeDismissed } from "./ResumeStrip";
import { RoomAbove } from "./RoomAbove";

let root: HTMLElement, gone = false;
const rect = (top: number, height: number) => ({ left: 0, x: 0, top, y: top, width: 800, right: 800, height, bottom: top + height, toJSON: () => ({}) });

beforeEach(async () => {
  vi.useFakeTimers(); gone = false;
  HTMLElement.prototype.animate = function () { return { onfinish: null, oncancel: null, cancel: vi.fn(), finish: vi.fn() } as unknown as Animation; };
  applyMotion("full"); setPaneMotionTouched(true);
  resumeInfo.value = { paneNames: ["Notes"], pendingRequests: 0 } as typeof resumeInfo.value;
  resumeStripEnabled.value = true; resumeDismissed.value = false;
  root = document.createElement("div"); document.body.appendChild(root);
  await act(() => { render(h("div", { class: "shell" }, h("main", { class: "main" }, h("div", { class: "resume-strip" }, "Restored"), h(RoomAbove, {}), h("div", { class: "panes" }))), root); });
  // As the real window: the line stands above the panes, and everything moves up by its height once it is gone.
  const main = must(root.querySelector<HTMLElement>(".main"));
  for (const el of [main, must(root.querySelector<HTMLElement>(".panes"))]) el.getBoundingClientRect = () => rect(gone ? 40 : 76, 500);
  must(root.querySelector<HTMLElement>(".resume-strip")).getBoundingClientRect = () => rect(40, 36);
});
afterEach(() => {
  render(null, root); root.remove(); clearGhosts();
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
  applyMotion("system"); setPaneMotionTouched(false);
  resumeInfo.value = null; resumeStripEnabled.value = false; resumeDismissed.value = false;
  vi.useRealTimers();
});

it("fades under the panes, and stays where it stood while the window moves up", async () => {
  await act(() => { resumeDismissed.value = true; gone = true; });
  const copy = must(root.querySelector<HTMLElement>(".main > .room-above > [data-exit]"));
  expect(copy.textContent).toBe("Restored");
  expect(copy.style.zIndex).toBe("auto");
  // Placed at 40 against the page, then 36 further for the main area that moved up by the line's height.
  expect(copy.style.top).toBe("76px");
  expect(must(copy.parentElement).compareDocumentPosition(must(root.querySelector(".panes"))) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  vi.advanceTimersByTime(900);
  expect(root.querySelector("[data-exit]")).toBeNull();
});

it("leaves nothing with motion off", async () => {
  applyMotion("off");
  await act(() => { resumeDismissed.value = true; });
  expect(root.querySelector("[data-exit]")).toBeNull();
});
