// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SideAnswer } from "../src/core/side-chat";
import { SideChat } from "../src/ui/SideChat";

/** The value, or a clear failure when the test setup did not produce it. */
function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`Expected ${what}`);
  return v;
}

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

const type = async (text: string) => {
  const box = must(root.querySelector("textarea"), "the question box");
  await act(() => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { must(root.querySelector("form"), "the form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
};

describe("the side chat panel", () => {
  it("shows the question and its answer as it arrives, and clears the box", async () => {
    const asked: string[] = [];
    let finish!: (a: SideAnswer) => void;
    const c = { askAside: (q: string, o?: { onText?: (t: string) => void }) => { asked.push(q); o?.onText?.("In car"); return new Promise<SideAnswer>((r) => { finish = r; }); } };
    await act(() => { render(<SideChat c={c} onClose={() => {}} />, root); });
    expect([...root.querySelectorAll("button")].find((b) => b.textContent === "Ask")?.disabled).toBe(true);
    await type("Which file?");
    expect(asked).toEqual(["Which file?"]);
    expect(root.querySelector("textarea")?.value).toBe("");
    expect(root.querySelector(".ag-aside-q")?.textContent).toBe("Which file?");
    expect(root.querySelector(".ag-aside-a")?.textContent).toContain("In car");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Stop")).toBe(true);
    await act(async () => { finish({ ok: true, text: "In cart.ts" }); });
    expect(root.querySelector(".ag-aside-a")?.textContent).toContain("In cart.ts");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Stop")).toBe(false);
  });

  it("says why when the model does not answer", async () => {
    const c = { askAside: async (): Promise<SideAnswer> => ({ ok: false, error: "No key" }) };
    await act(() => { render(<SideChat c={c} onClose={() => {}} />, root); });
    await type("q");
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("No key");
  });

  it("stops a question in flight when it closes, and closes on Escape", async () => {
    let signal: AbortSignal | undefined;
    let closed = 0;
    const c = { askAside: (_q: string, o?: { signal?: AbortSignal }) => { signal = o?.signal; return new Promise<SideAnswer>(() => {}); } };
    await act(() => { render(<SideChat c={c} onClose={() => { closed++; }} />, root); });
    await type("q");
    await act(() => { must(root.querySelector('[role="dialog"]'), "the dialog").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(closed).toBe(1);
    await act(() => { render(null, root); });
    expect(signal?.aborted).toBe(true);
  });
});
