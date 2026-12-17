// @vitest-environment happy-dom
// Up in an empty change box brings back the last ask.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Turn } from "../src/core/types";
import { Thread, lastAsk } from "../src/ui/Thread";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

const turn = (ask: string, i: number): Turn => ({ id: `t${i}`, at: i, ask, sha: `s${i}`, status: "ok" } as unknown as Turn);

describe("Recall the last ask", () => {
  it("finds the newest ask", () => {
    expect(lastAsk([])).toBeUndefined();
    expect(lastAsk([turn("Make it blue", 0), turn("Add a total", 1), turn(" ", 2)])).toBe("Add a total");
  });

  it("Up in an empty box fills it, and never sends", async () => {
    const onSend = vi.fn();
    await act(async () => { render(h(Thread, { turns: [turn("Make it blue", 0), turn("Add a total", 1)], head: 1, onSend, onStop: vi.fn() }), root); });
    const area = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]')!;
    await act(async () => { area.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true })); });
    expect(area.value).toBe("Add a total");
    expect(onSend).not.toHaveBeenCalled();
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
