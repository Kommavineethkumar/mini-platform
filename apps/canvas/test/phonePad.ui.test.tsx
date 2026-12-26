// @vitest-environment happy-dom
// Presenting from the paired phone: Present mode puts Back, Next, the slide and its notes on it (`mini.phone`) and goes where it is told.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PhonePad } from "@mini/sdk";
import type { ShapeId } from "../src/model";
import { PresentMode, type PresentModeProps } from "../src/PresentMode";
import { loadEvery } from "../src/late";

// What is fetched when it is first used is here already; its coming has a test of its own (late.ui.test.tsx).
beforeAll(loadEvery, 60_000);

const F1 = "p1:1" as ShapeId, F2 = "p1:2" as ShapeId, F3 = "p1:3" as ShapeId;
const names: Record<string, string> = { [F1]: "Welcome", [F2]: "Numbers", [F3]: "Next steps" };

let el: HTMLElement;
let pads: (PhonePad | null)[];
let press: (id: string) => void;
let listening: number;
const phone: NonNullable<PresentModeProps["phone"]> = {
  show: (pad) => { pads.push(pad); },
  onPress: (fn) => { listening++; press = (id) => act(() => { fn(id); }); return () => { listening--; }; },
};
const show = (over: Partial<PresentModeProps> = {}) => act(() => render(
  <PresentMode order={[F1, F2, F3]} skipped={new Set()} name={(id) => names[id]} onSlide={() => {}} onExit={() => {}} phone={phone} {...over} />, el));

beforeEach(() => { el = document.createElement("div"); document.body.append(el); pads = []; listening = 0; vi.useFakeTimers(); });
afterEach(() => { act(() => render(null, el)); el.remove(); vi.useRealTimers(); });

describe("presenting with a paired phone", () => {
  it("shows where the talk is, moves with a press, and is gone when it ends", () => {
    show();
    expect(pads.at(-1)).toEqual({ title: "Presentation", line: "Welcome", step: { at: 1, of: 3 }, back: false, next: true });
    press("next");
    expect(pads.at(-1)).toMatchObject({ line: "Numbers", step: { at: 2, of: 3 }, back: true, next: true });
    press("next");
    press("next");
    expect(pads.at(-1)).toMatchObject({ line: "Next steps", back: true, next: false });
    press("back");
    press("something else");
    expect(pads.at(-1)).toMatchObject({ line: "Numbers" });
    act(() => render(null, el));
    expect(pads.at(-1)).toBeNull();
    expect(listening).toBe(0);
  });
  it("counts only the slides that show, and says it once per change", () => {
    show({ skipped: new Set([F2]) });
    show({ skipped: new Set([F2]) });
    expect(pads).toEqual([{ title: "Presentation", line: "Welcome", step: { at: 1, of: 2 }, back: false, next: true }]);
    show({ skipped: new Set([F1, F2, F3]) });
    expect(pads.at(-1)).toEqual({ title: "Presentation" });
  });
  it("has the slide's notes while speaker notes are on, open strip or not", () => {
    show({ notes: (id) => (id === F1 ? "Say hello" : "") });
    expect(pads.at(-1)?.notes).toBe("Say hello");
    press("next");
    expect(pads.at(-1)).not.toHaveProperty("notes");
  });
  it("lets the keyboard into long notes, where up and down scroll them and other keys still turn the slide", () => {
    show({ notes: () => "Say this\n".repeat(80) });
    const key = (on: Element, k: string) => { let went = false; act(() => { went = on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); return went; };
    if (!el.querySelector(".canvas-notes-say")) key(el.querySelector(".canvas-present") ?? el, "n");
    const say = el.querySelector<HTMLElement>('.canvas-notes-say[role="group"][aria-label="What to say"]');
    if (!say) throw new Error("Expected the notes");
    expect(say.tabIndex).toBe(0);
    say.focus();
    Object.defineProperty(say, "scrollHeight", { configurable: true, value: 900 });
    Object.defineProperty(say, "clientHeight", { configurable: true, value: 100 });
    expect(key(say, "ArrowDown")).toBe(true); // not taken: the browser scrolls the notes
    expect(pads.at(-1)).toMatchObject({ line: "Welcome" });
    key(say, "ArrowRight");
    expect(pads.at(-1)).toMatchObject({ line: "Numbers" });
    // Nothing to scroll: the arrow turns the slide, as before.
    Object.defineProperty(say, "scrollHeight", { configurable: true, value: 100 });
    key(say, "ArrowDown");
    expect(pads.at(-1)).toMatchObject({ line: "Next steps" });
  });
  it("is the presenter's alone: a follower's phone shows nothing and steers nothing", () => {
    show({ follow: { name: "Asha", state: { slide: F2, index: 1 } }, notes: () => "Private" });
    expect(pads.filter(Boolean)).toEqual([]);
    expect(listening).toBe(0);
  });
});
