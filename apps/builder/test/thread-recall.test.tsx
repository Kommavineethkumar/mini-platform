// @vitest-environment happy-dom
// Up in an empty change box brings back the last ask, then older ones; Down comes back. The person's own words are never replaced.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Turn } from "../src/core/types";
import { Thread, type ThreadProps, leavesText, pastAsks } from "../src/ui/Thread";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

const turn = (ask: string, i: number): Turn => ({ id: `t${i}`, at: i, ask, sha: `s${i}`, status: "ok" } as unknown as Turn);

describe("Recall earlier asks", () => {
  const area = () => {
    const el = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]');
    if (!el) throw new Error("No box");
    return el;
  };
  /** Presses a key in the box; says whether the box took it, rather than leaving it to move the caret. */
  const press = async (key: string, more: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more });
    await act(async () => { area().dispatchEvent(e); await new Promise((r) => requestAnimationFrame(() => r(undefined))); });
    return e.defaultPrevented;
  };
  const type = (text: string) => act(async () => { area().value = text; area().dispatchEvent(new Event("input", { bubbles: true })); });
  const show = async (asks: string[], more: Partial<ThreadProps> = {}) => {
    const onSend = vi.fn();
    await act(async () => { render(h(Thread, { turns: asks.map(turn), head: asks.length - 1, onSend, onStop: vi.fn(), ...more }), root); });
    return onSend;
  };

  it("counts an ask made twice in a row once, and leaves out empty ones", () => {
    expect(pastAsks([])).toEqual([]);
    expect(pastAsks(["Make it blue", " ", "Add a total", "Add a total ", "Make it blue"])).toEqual(["Make it blue", "Add a total", "Make it blue"]);
  });

  it("Up steps back to the oldest, Down returns to the empty box, and nothing is sent", async () => {
    const onSend = await show(["Make it blue", "Add a total"]);
    await press("ArrowUp");
    expect(area().value).toBe("Add a total");
    await press("ArrowUp");
    expect(area().value).toBe("Make it blue");
    await press("ArrowUp");
    expect(area().value).toBe("Make it blue");
    await press("ArrowDown");
    expect(area().value).toBe("Add a total");
    await press("ArrowDown");
    expect(area().value).toBe("");
    expect(await press("ArrowDown")).toBe(false);
    expect(onSend).not.toHaveBeenCalled();
    // An ask that was brought back is not something the person typed: there is nothing to put back.
    expect(root.textContent).not.toContain("Put back");
  });

  it("never replaces what the person typed, nor an ask they have started to change", async () => {
    await show(["Make it blue", "Add a total"]);
    await type("Half a tho");
    expect(await press("ArrowUp")).toBe(false);
    expect(await press("ArrowDown")).toBe(false);
    expect(area().value).toBe("Half a tho");
    await type("");
    await press("ArrowUp");
    await type("Add a total at the top");
    expect(await press("ArrowUp")).toBe(false);
    expect(await press("ArrowDown")).toBe(false);
    expect(area().value).toBe("Add a total at the top");
  });

  it("words that were cleared can still be put back after a look at earlier asks", async () => {
    await show(["Make it blue", "Add a total"]);
    await type("Half a thought");
    const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === name);
    await act(async () => { button("Clear")?.click(); });
    await press("ArrowUp");
    await press("ArrowUp");
    expect(area().value).toBe("Make it blue");
    await act(async () => { button("Put back")?.click(); });
    expect(area().value).toBe("Half a thought");
  });

  it("leaves Up and Down to the caret inside an ask of several lines", async () => {
    await show(["Make it blue", "Add a total\nand a chart"]);
    await press("ArrowUp");
    expect(area().value).toBe("Add a total\nand a chart");
    // The caret is at the end, on the second line: Up is for the first line.
    expect(await press("ArrowUp")).toBe(false);
    area().setSelectionRange(3, 3);
    expect(await press("ArrowDown")).toBe(false);
    expect(await press("ArrowUp")).toBe(true);
    expect(area().value).toBe("Make it blue");
  });

  it("a long line may wrap, so the keys are the caret's from the middle of it, and a selection's always", () => {
    expect(leavesText("Make it blue", 12, 12, true)).toBe(true);
    expect(leavesText("Make it blue", 0, 0, true)).toBe(true);
    expect(leavesText("Make it blue", 4, 4, true)).toBe(false);
    expect(leavesText("Make it blue", 0, 12, true)).toBe(false);
  });

  it("starts from the change being made, or the one that did not go through", async () => {
    await show(["Make it blue"], { running: { ask: "Add a chart" } });
    await press("ArrowUp");
    expect(area().value).toBe("Add a chart");
    await type("");
    await show(["Make it blue"], { unsent: { ask: "Add a map", message: "No answer.", onRetry: vi.fn() } });
    await press("ArrowUp");
    expect(area().value).toBe("Add a map");
    await press("ArrowUp");
    expect(area().value).toBe("Make it blue");
  });

  it("does not take Up with a modifier, or while a word is being composed", async () => {
    await show(["Make it blue"]);
    for (const more of [{ shiftKey: true }, { altKey: true }, { metaKey: true }, { ctrlKey: true }, { isComposing: true }]) expect(await press("ArrowUp", more)).toBe(false);
    expect(area().value).toBe("");
  });
});

describe("Esc stops a change", () => {
  it("Esc in the box while a change runs stops it; with nothing running it does nothing", async () => {
    const onStop = vi.fn();
    await act(async () => { render(h(Thread, { turns: [], head: -1, running: { ask: "Make it blue" }, onSend: vi.fn(), onStop }), root); });
    const area = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]')!;
    await act(async () => { area().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(onStop).toHaveBeenCalledTimes(1);
    await act(async () => { render(h(Thread, { turns: [], head: -1, onSend: vi.fn(), onStop }), root); });
    await act(async () => { area().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(onStop).toHaveBeenCalledTimes(1);
  });
});

describe("Put an ask back", () => {
  it("each change's ask can go back into the box", async () => {
    const onSend = vi.fn();
    await act(async () => { render(h(Thread, { turns: [turn("Make it blue", 0), turn("Add a total", 1)], head: 1, onSend, onStop: vi.fn() }), root); });
    const btns = root.querySelectorAll<HTMLButtonElement>('[aria-label="Put this ask back in the box"]');
    expect(btns).toHaveLength(2);
    await act(async () => { btns[0]!.click(); });
    expect(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]')!.value).toBe("Make it blue");
    expect(onSend).not.toHaveBeenCalled();
  });
});
