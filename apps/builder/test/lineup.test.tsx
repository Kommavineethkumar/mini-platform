// @vitest-environment happy-dom
// Line up changes (Labs, `labsLineUp`): the pure line, and how the chat shows it and takes Enter while a change runs.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askOf, dropLined, holdLine, type LinedUp, lineUp, lineUpOn, MAX_LINED_UP, toFront, together } from "../src/core/lineUp";
import type { Pointed } from "../src/core/point";
import { runFor, Thread, type ThreadLineUp, type ThreadProps } from "../src/ui/Thread";

const pin = (path: string, name = "Add"): Pointed => ({ path, kind: "button", text: name, html: "" });
const item = (id: string, said: string, pins: Pointed[] = []): LinedUp => ({ id, said, pins });

describe("lineUp (core)", () => {
  it("is off unless the setting is exactly true", () => {
    expect(lineUpOn(undefined)).toBe(false);
    expect(lineUpOn({ labsLineUp: "true" })).toBe(false);
    expect(lineUpOn({ labsLineUp: true })).toBe(true);
  });

  it("adds trimmed words at the end, never empty ones, never past the limit", () => {
    let l = lineUp([], "  Make it blue ", [], "a");
    expect(l).toEqual([{ id: "a", said: "Make it blue", pins: [] }]);
    expect(lineUp(l, "   ", [], "b")).toBe(l);
    for (let i = 1; i < MAX_LINED_UP; i++) l = lineUp(l, `change ${i}`, [], `x${i}`);
    expect(l).toHaveLength(MAX_LINED_UP);
    expect(lineUp(l, "one more", [], "y")).toBe(l);
  });

  it("removes one and moves one to the front", () => {
    const l = [item("a", "A"), item("b", "B"), item("c", "C")];
    expect(dropLined(l, "b").map((x) => x.id)).toEqual(["a", "c"]);
    expect(toFront(l, "c").map((x) => x.id)).toEqual(["c", "a", "b"]);
    expect(toFront(l, "a")).toBe(l);
    expect(toFront(l, "zz")).toBe(l);
  });

  it("folds several into one numbered change and keeps each pin once", () => {
    const p1 = pin("body>button:nth-of-type(1)");
    const p2 = pin("body>h1", "Title");
    const t = together([item("a", "Make it blue", [p1]), item("b", "Bigger title", [p2, p1])], "t");
    expect(t?.said).toBe("Make these changes, in this order:\n1. Make it blue\n2. Bigger title");
    expect(t?.pins.map((p) => p.path)).toEqual([p1.path, p2.path]);
    expect(together([], "t")).toBeUndefined();
    const one = item("a", "A");
    expect(together([one], "t")).toBe(one);
  });

  it("sends the words with what was pointed at", () => {
    expect(askOf(item("a", "Make it blue"))).toBe("Make it blue");
    expect(askOf(item("a", "Make it blue", [pin("body>button")]))).toContain("body>button");
  });

  it("says why the line waits, in plain words", () => {
    expect(holdLine("failed", 1)).toBe("The last change did not work, so 1 change is waiting until you say.");
    expect(holdLine("stopped", 3)).toBe("You stopped the change, so 3 changes are waiting until you say.");
  });
});

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

const box = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]') as HTMLTextAreaElement;
const button = (name: string) =>
  [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const type = async (value: string) => {
  await act(async () => { box().value = value; box().dispatchEvent(new Event("input", { bubbles: true })); });
};
const enter = async () => {
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
};
const texts = (sel: string) => [...root.querySelectorAll(sel)].map((e) => e.textContent?.trim());

function line(over: Partial<ThreadLineUp> = {}): ThreadLineUp {
  return { waiting: [], onLineUp: vi.fn(), onRemove: vi.fn(), onFront: vi.fn(), onTogether: vi.fn(), onGoOn: vi.fn(), onClear: vi.fn(), ...over };
}
function show(over: Partial<ThreadProps> = {}) {
  const props: ThreadProps = { turns: [], head: -1, onSend: vi.fn(), onStop: vi.fn(), ...over };
  act(() => { render(h(Thread, props), root); });
  return props;
}

describe("Line up changes in the chat", () => {
  it("off: Enter while a change runs does nothing and keeps the words", async () => {
    const p = show({ running: { ask: "A timer" } });
    await type("Make it blue");
    await enter();
    expect(p.onSend).not.toHaveBeenCalled();
    expect(box().value).toBe("Make it blue");
    expect(box().placeholder).toBe("Type your next change while this one finishes");
  });

  it("on: Enter while a change runs lines the words up and clears the box", async () => {
    const l = line();
    const p = show({ running: { ask: "A timer" }, lineUp: l });
    expect(box().placeholder).toBe("Type the next change to line up");
    await type("Make it blue");
    expect(button("Line up")).toBeTruthy();
    await enter();
    expect(l.onLineUp).toHaveBeenCalledWith("Make it blue");
    expect(p.onSend).not.toHaveBeenCalled();
    expect(box().value).toBe("");
  });

  it("a quick change pressed while a change runs is lined up too", async () => {
    const l = line();
    const p = show({ running: { ask: "A timer" }, lineUp: l, pins: [pin("body>h1", "Title")] });
    await act(async () => { button("Quieter")?.click(); });
    expect(l.onLineUp).toHaveBeenCalledWith("Make it quieter, so it does not compete with the main action.");
    expect(p.onSend).not.toHaveBeenCalled();
    show({ running: { ask: "A timer" }, pins: [pin("body>h1", "Title")] });
    expect(button("Quieter")?.disabled).toBe(true);
  });

  it("shows the line numbered, with Do next from the second, and Do them together for two or more", async () => {
    const l = line({ waiting: [item("a", "Make it blue"), item("b", "Bigger title", [pin("body>h1", "Title")])] });
    show({ running: { ask: "A timer" }, lineUp: l });
    expect(texts(".bd-line-said")).toEqual(["Make it blue", "Bigger title"]);
    expect(texts(".bd-line-n")).toEqual(["1", "2"]);
    expect([...root.querySelectorAll(".bd-line-item")].map((li) => li.textContent?.includes("Do next"))).toEqual([false, true]);
    await act(async () => { button("Do next")?.click(); });
    expect(l.onFront).toHaveBeenCalledWith("b");
    await act(async () => { button("Do them together")?.click(); });
    expect(l.onTogether).toHaveBeenCalled();
    await act(async () => { button("Remove “Make it blue” from the line")?.click(); });
    expect(l.onRemove).toHaveBeenCalledWith("a");
  });

  it("a held line says why and offers Go on and Clear", async () => {
    const l = line({ waiting: [item("a", "Make it blue")], hold: "failed" });
    show({ turns: [], lineUp: l });
    expect(texts(".bd-line-hold > p")).toEqual(["The last change did not work, so 1 change is waiting until you say."]);
    await act(async () => { button("Go on")?.click(); });
    expect(l.onGoOn).toHaveBeenCalled();
    await act(async () => { button("Clear")?.click(); });
    expect(l.onClear).toHaveBeenCalled();
  });

  it("a full line refuses more and says so", async () => {
    const waiting = Array.from({ length: MAX_LINED_UP }, (_, i) => item(`i${i}`, `change ${i}`));
    const l = line({ waiting });
    show({ running: { ask: "A timer" }, lineUp: l });
    expect(box().placeholder).toBe("Five changes are lined up; wait for one to start");
    await type("one more");
    await enter();
    expect(l.onLineUp).not.toHaveBeenCalled();
    expect(box().value).toBe("one more");
  });

  it("the turn that came from the line rises into place", () => {
    show({ running: { ask: "Make it blue" }, lineUp: line({ lifted: true }) });
    expect(root.querySelector(".bd-turn[aria-busy]")?.classList.contains("bd-turn-lifted")).toBe(true);
  });
});

describe("the running clock", () => {
  it("reads seconds, then minutes and seconds", () => {
    expect(runFor(0)).toBe("0 s");
    expect(runFor(12_400)).toBe("12 s");
    expect(runFor(64_000)).toBe("1 min 4 s");
  });

  it("stays hidden for the first seconds, then counts", async () => {
    vi.useFakeTimers();
    try {
      show({ running: { ask: "A timer", progress: "Writing the app…" } });
      expect(root.querySelector(".bd-turn-clock")).toBeNull();
      await act(async () => { vi.advanceTimersByTime(5000); });
      expect(root.querySelector(".bd-turn-clock")?.textContent).toBe("5 s");
      expect(root.querySelector(".bd-turn-progress")?.classList.contains("mini-shimmer")).toBe(true);
    } finally { vi.useRealTimers(); }
  });
});
