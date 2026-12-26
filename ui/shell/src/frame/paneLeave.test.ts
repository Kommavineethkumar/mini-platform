// @vitest-environment happy-dom
// What stood on the stage and goes leaves a picture that fades where it stood (paneLeave.ts), takes nothing from what is shown now,
// and leaves nothing behind. With motion off, or in a window nobody has used, there is no picture at all.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyMotion, clearGhosts } from "@mini/kit";
import { must } from "../testSupport";
import { STAGE_MARKS, frameLeaves, landFrame, leaveFrame, leaveMarks, leavePanes, mayLeave, readStage } from "./paneLeave";
import { pushPanes, setPaneMotionTouched } from "./paneSettle";

let shell: HTMLElement, stage: HTMLElement, layer: HTMLElement;
let played: { el: HTMLElement; anim: { onfinish: (() => void) | null; cancel: () => void } }[] = [];
const box = (el: HTMLElement, x: number, w: number) => {
  Object.defineProperty(el, "offsetWidth", { value: w, configurable: true });
  Object.defineProperty(el, "offsetHeight", { value: 300, configurable: true });
  el.getBoundingClientRect = () => ({ left: x, top: 40, width: w, height: 300, right: x + w, bottom: 340, x, y: 40, toJSON: () => ({}) });
  return el;
};
const pane = (id: string, x = 0) => {
  const el = box(document.createElement("section"), x, 400);
  el.className = "pane"; el.dataset.pane = id; el.id = `pane-${id}`;
  stage.appendChild(el);
  return el;
};
const host = (id: string) => { const el = document.createElement("div"); el.className = "fl-host"; el.dataset.frame = id; layer.appendChild(el); return el; };
const pictures = () => [...document.querySelectorAll<HTMLElement>("[data-exit]")];

beforeEach(() => {
  vi.useFakeTimers();
  played = [];
  HTMLElement.prototype.animate = function (this: HTMLElement) { const anim = { onfinish: null, oncancel: null, cancel: vi.fn(), finish: vi.fn() }; played.push({ el: this, anim }); return anim as unknown as Animation; };
  shell = document.createElement("div"); shell.className = "shell";
  stage = document.createElement("div"); stage.className = "panes";
  layer = document.createElement("div"); layer.className = "frame-layer";
  shell.append(stage, layer);
  document.body.appendChild(shell);
  applyMotion("full");
  setPaneMotionTouched(true);
});
afterEach(() => { clearGhosts(); shell.remove(); delete (HTMLElement.prototype as { animate?: unknown }).animate; applyMotion("system"); setPaneMotionTouched(false); vi.useRealTimers(); });

describe("a pane that is closed", () => {
  it("leaves one picture that no code takes for a pane, and its frame fades with it", () => {
    const a = pane("a"), b = pane("b", 401), frame = host("b");
    const before = readStage(stage);
    expect(before.map((p) => p.id)).toEqual(["a", "b"]);
    b.remove();
    leavePanes(stage, before);
    expect(pictures()).toHaveLength(1);
    const copy = must(pictures()[0]);
    expect(copy.dataset.pane).toBeUndefined();
    expect(copy.id).toBe("");
    expect(copy.hasAttribute("inert")).toBe(true);
    expect(stage.querySelectorAll("section.pane[data-pane]")).toHaveLength(1);
    expect(a.isConnected).toBe(true);
    expect(frame.dataset.leaving).toBe("");
    vi.advanceTimersByTime(600);
    expect(pictures()).toHaveLength(0);
    expect(frame.dataset.leaving).toBeUndefined();
  });
  it("leaves nothing with motion off, or before anybody used the window; reduced keeps the fade", () => {
    const gone = () => { const el = pane("x"); const before = readStage(stage); el.remove(); leavePanes(stage, before); const n = pictures().length; clearGhosts(); return n; };
    applyMotion("off");
    expect(gone()).toBe(0);
    applyMotion("reduced");
    expect(gone()).toBe(1);
    setPaneMotionTouched(false);
    expect(mayLeave()).toBe(false);
    expect(gone()).toBe(0);
  });
  it("one that holds a native page, or the Agent's side column, is simply gone", () => {
    const native = pane("n");
    native.innerHTML = '<div class="fl-slot" data-native-page=""></div>';
    pane("s").setAttribute("data-side-col", "");
    expect(readStage(stage)).toHaveLength(0);
  });
});

describe("its frame", () => {
  it("is kept until the fade is over, and the layer is told once", () => {
    const frame = host("a"), then = vi.fn();
    expect(frameLeaves(frame, then)).toBe(false);
    leaveFrame("a");
    expect(frameLeaves(frame, then)).toBe(true);
    must(played.at(-1)).anim.onfinish?.();
    expect(then).toHaveBeenCalledTimes(1);
    expect(frameLeaves(frame, then)).toBe(false);
    vi.advanceTimersByTime(600);
    expect(then).toHaveBeenCalledTimes(1);
  });
  it("is whole again at once when its pane comes back", () => {
    const frame = host("a");
    leaveFrame("a");
    landFrame(frame);
    expect(frame.dataset.leaving).toBeUndefined();
    expect(must(played.at(-1)).anim.cancel).toHaveBeenCalled();
  });
  it("one that is parked already does not show itself again", () => {
    host("a").dataset.hidden = "1";
    leaveFrame("a");
    expect(played).toHaveLength(0);
  });
});

it("what a drag drew fades, and nothing can be dropped on the picture", () => {
  const zone = box(document.createElement("div"), 0, 200);
  zone.className = "zone hot"; zone.dataset.drop = "swap:0";
  stage.appendChild(zone);
  leaveMarks(stage, STAGE_MARKS);
  zone.remove();
  expect(pictures()).toHaveLength(1);
  expect(stage.querySelector("[data-drop]")).toBeNull();
  applyMotion("off"); clearGhosts();
  stage.appendChild(zone);
  leaveMarks(stage, STAGE_MARKS);
  expect(pictures()).toHaveLength(0);
});

it("the panes give room to what comes above them, a short way, and not under reduced motion", () => {
  const a = pane("a");
  const starts: string[] = [];
  Object.defineProperty(a, "offsetWidth", { configurable: true, get: () => { starts.push(a.style.transform); return 400; } });
  pushPanes(stage, 260);
  expect(starts).toContain("translate(0px, 40px)");
  vi.advanceTimersByTime(900);
  expect(a.style.transform).toBe("");
  starts.length = 0;
  applyMotion("reduced");
  pushPanes(stage, 260);
  expect(starts.some((s) => s.includes("40px"))).toBe(false);
});
