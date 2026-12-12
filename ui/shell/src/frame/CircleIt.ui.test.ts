// @vitest-environment happy-dom
// Circle it, the person's side: the prompt says what Mini read, takes the keyboard on Do it, is announced as a dialog,
// and Escape is Not that. A done cut offers Undo. The trace follows the pen. In the shell's own window only a pen draws:
// a mouse or a touch, or a pen on a control, stays what it was. With the lab off nothing is drawn or listened for.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { CircleIt } from "./CircleIt";
import { NOTES_APP } from "../state/cables";
import { closeInk, inkPrompt, inkTrace, inkUndoKept, readInk, resetCircleItForTest, setInkDepsForTest, UNDO_KEEP_MS } from "../state/circleitStore";
import { labCircleIt, resetLabsForTest } from "../state/labs";

let root: HTMLElement;
let calls: { item: string; name: string; args: unknown }[];
let asked: string[] = [];
const BLOCK = { id: "0.9.x", label: "Buy milk", noun: "paragraph" };
const flush = async () => { await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); }); };
const q = <T extends Element = HTMLElement>(sel: string) => root.querySelector<T>(sel);
const buttons = () => Array.from(root.querySelectorAll<HTMLButtonElement>(".ink-prompt button")).map((b) => b.textContent?.trim());

function pen(type: string, x: number, y: number, target: EventTarget, pointerType = "pen") {
  const e = new PointerEvent(type, { pointerType, pointerId: 7, button: 0, clientX: x, clientY: y, bubbles: true, cancelable: true });
  Object.defineProperty(e, "isTrusted", { value: true });
  target.dispatchEvent(e);
}

beforeEach(async () => {
  vi.useFakeTimers();
  resetLabsForTest(); resetCircleItForTest();
  calls = []; asked = [];
  setInkDepsForTest({
    call: async (item, name, args) => {
      calls.push({ item, name, args });
      if (name === "ink.at") return { output: { block: BLOCK } };
      if (name === "ink.cut") return { output: { ok: true, token: "t1" } };
      return { output: { ok: true, text: "Buy milk" } };
    },
    frameAt: () => ({ x: 0, y: 0 }),
    panes: () => [{ item: "n1", app: NOTES_APP, x: 0, y: 0, w: 600, h: 500 }],
    nameOf: () => "Notes",
    openAgent: (prefill) => { asked.push(prefill); },
  });
  labCircleIt.value = true;
  root = document.createElement("div"); document.body.append(root);
  await act(async () => { render(h(CircleIt, null), root); });
});
afterEach(async () => {
  await act(async () => { render(null, root); }); root.remove();
  resetCircleItForTest(); setInkDepsForTest(null); vi.useRealTimers();
});

describe("the prompt", () => {
  it("is a labelled, described dialog that puts the keyboard on Do it, and Escape is Not that", async () => {
    await act(async () => { inkPrompt.value = { id: 1, state: "ask", title: "Cut this paragraph?", detail: "“Buy milk” leaves the note. Undo puts it back.", act: "Do it", twin: "Without a pen: Cut the paragraph at the cursor." }; });
    const dlg = q(".ink-prompt");
    expect(dlg?.getAttribute("role")).toBe("dialog");
    expect(dlg?.getAttribute("aria-modal")).toBe("false");
    expect(q(`#${dlg?.getAttribute("aria-labelledby")}`)?.textContent).toBe("Cut this paragraph?");
    expect(q(`#${dlg?.getAttribute("aria-describedby")}`)?.textContent).toContain("Undo puts it back");
    expect(q(".ink-prompt-twin")?.textContent).toMatch(/Cut the paragraph at the cursor/);
    expect(buttons()).toEqual(["Do it", "Not that"]);
    expect(document.activeElement?.textContent?.trim()).toBe("Do it");
    await act(async () => { dlg?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(inkPrompt.value).toBeNull();
    expect(q(".ink-prompt")).toBeNull();
    expect(calls).toEqual([]);
  });

  it("a stroke drawn by pen in the shell window is traced, read, and acted on only by Do it; then offers Undo", async () => {
    const pts = Array.from({ length: 21 }, (_, i) => ({ x: 40 + i * 13, y: 200 + (i % 2) }));
    const first = pts[0] ?? { x: 0, y: 0 };
    pen("pointerdown", first.x, first.y, document.body);
    for (const p of pts.slice(1, 10)) pen("pointermove", p.x, p.y, document.body);
    await act(async () => {});
    expect(inkTrace.value?.length).toBe(10);
    expect(q("[data-testid=ink-trace] path")?.getAttribute("d")).toMatch(/^M40 200/);
    for (const p of pts.slice(10)) pen("pointermove", p.x, p.y, document.body);
    const last = pts[pts.length - 1] ?? first;
    pen("pointerup", last.x, last.y, document.body);
    await flush();
    expect(calls.map((c) => c.name)).toEqual(["ink.at"]);
    expect(q(".ink-prompt-title")?.textContent).toBe("Cut this paragraph?");
    await act(async () => { q<HTMLButtonElement>(".ink-first")?.click(); });
    await flush();
    expect(calls.map((c) => c.name)).toEqual(["ink.at", "ink.cut"]);
    expect(buttons()).toEqual(["Undo", "Close"]);
    expect(document.activeElement?.textContent?.trim()).toBe("Undo");
    await act(async () => { q<HTMLButtonElement>(".ink-first")?.click(); });
    await flush();
    expect(calls.at(-1)).toEqual({ item: "n1", name: "ink.uncut", args: { token: "t1" } });
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(q("[data-testid=ink-trace]")).toBeNull();
  });

  it("a loop's prompt offers Ask the Agent about this, which opens a draft and picks nothing", async () => {
    const loop = Array.from({ length: 49 }, (_, i) => ({ x: 200 + 150 * Math.cos((i / 48) * 2 * Math.PI), y: 200 + 30 * Math.sin((i / 48) * 2 * Math.PI) }));
    await act(async () => { await readInk(loop); });
    await flush();
    expect(buttons()).toEqual(["Do it", "Ask the Agent about this", "Not that"]);
    await act(async () => { q<HTMLButtonElement>(".ink-alt")?.click(); });
    await flush();
    expect(calls.map((c) => c.name)).toEqual(["ink.at", "ink.pick"]);
    expect(calls[1]?.args).toEqual({ id: "0.9.x", select: false });
    expect(asked).toEqual(["About this, from my note:\n\n> Buy milk\n\n"]);
    expect(q(".ink-prompt-title")?.textContent).toBe("In the Agent's message box");
    expect(buttons()).toEqual(["Close"]);
  });

  it("a closed result's Undo stays as a small Undo for a while, and ⌘Z in the shell takes it", async () => {
    const strike = Array.from({ length: 21 }, (_, i) => ({ x: 40 + i * 13, y: 200 + (i % 2) }));
    await act(async () => { await readInk(strike); });
    await flush();
    await act(async () => { q<HTMLButtonElement>(".ink-first")?.click(); });
    await flush();
    expect(q(".ink-undo")).toBeNull();
    await act(async () => { closeInk(); });
    expect(q(".ink-undo-what")?.textContent).toBe("Cut “Buy milk” from Notes");
    expect(q(".ink-undo button")?.getAttribute("aria-label")).toBe("Undo: Cut “Buy milk” from Notes");
    // ⌘Z (Ctrl+Z off a Mac) in the shell window, focus not in a field.
    const e = new KeyboardEvent("keydown", { key: "z", code: "KeyZ", metaKey: true, ctrlKey: true, bubbles: true, cancelable: true });
    await act(async () => { window.dispatchEvent(e); });
    await flush();
    expect(calls.at(-1)).toEqual({ item: "n1", name: "ink.uncut", args: { token: "t1" } });
    expect(q(".ink-undo")).toBeNull();
    expect(inkUndoKept.value).toBeNull();
  });

  it("the small Undo goes by itself, and a press on it undoes", async () => {
    const strike = Array.from({ length: 21 }, (_, i) => ({ x: 40 + i * 13, y: 200 + (i % 2) }));
    await act(async () => { await readInk(strike); });
    await flush();
    await act(async () => { q<HTMLButtonElement>(".ink-first")?.click(); });
    await flush();
    await act(async () => { closeInk(); });
    await act(async () => { vi.advanceTimersByTime(UNDO_KEEP_MS + 10); });
    expect(q(".ink-undo")).toBeNull();
    await act(async () => { await readInk(strike); });
    await flush();
    await act(async () => { q<HTMLButtonElement>(".ink-first")?.click(); });
    await flush();
    await act(async () => { closeInk(); });
    await act(async () => { q<HTMLButtonElement>(".ink-undo button")?.click(); });
    await flush();
    expect(calls.filter((c) => c.name === "ink.uncut")).toHaveLength(1);
  });

  it("a mouse, a touch, or a pen on a control draws nothing", async () => {
    const btn = document.createElement("button"); document.body.append(btn);
    for (const [kind, target] of [["mouse", document.body], ["touch", document.body], ["pen", btn]] as const) {
      pen("pointerdown", 10, 10, target, kind);
      pen("pointermove", 200, 12, target, kind);
      pen("pointerup", 300, 14, target, kind);
    }
    await flush();
    btn.remove();
    expect(inkTrace.value).toBeNull();
    expect(calls).toEqual([]);
    expect(q(".ink-prompt")).toBeNull();
  });

  it("with the lab off shows nothing and listens for no pen", async () => {
    await act(async () => { labCircleIt.value = false; });
    pen("pointerdown", 10, 10, document.body);
    pen("pointermove", 300, 12, document.body);
    expect(inkTrace.value).toBeNull();
    expect(root.innerHTML).toBe("");
  });
});
