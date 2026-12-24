// @vitest-environment happy-dom
// A press that takes the place of what is in a box (an idea, an earlier ask, Clear) can be taken back.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WORK_STARTERS } from "../src/core/examples";
import type { Turn } from "../src/core/types";
import { StartScreen } from "../src/ui/StartScreen";
import { Thread } from "../src/ui/Thread";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

const box = () => { const b = root.querySelector("textarea"); if (!b) throw new Error("No box"); return b; };
const type = (value: string) => act(async () => { box().value = value; box().dispatchEvent(new Event("input", { bubbles: true })); });
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const click = (name: string) => act(async () => { const b = button(name); if (!b) throw new Error(`No ${name}`); b.click(); });
const card = (i: number) => act(async () => { root.querySelectorAll<HTMLButtonElement>(".bd-start-card")[i]?.click(); });
const key = async (init: KeyboardEventInit) => {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  await act(async () => { box().dispatchEvent(e); });
  return e;
};

describe("Start's box", () => {
  const show = () => act(async () => { render(h(StartScreen, { model: null, onSend: vi.fn(), onContinue: vi.fn() }), root); });

  it("puts back what was typed, also after a few ideas in a row", async () => {
    await show();
    await type("A log of who has the van keys");
    await card(0);
    await card(1);
    await click("Surprise me");
    expect(box().value).not.toContain("van keys");
    await click("Put back");
    expect(box().value).toBe("A log of who has the van keys");
    expect(document.activeElement).toBe(box());
    expect(button("Put back")).toBeUndefined();
  });

  it("puts back what Clear took, with the undo keys too; an idea nobody changed is not held", async () => {
    await show();
    await type("A log of who has the van keys");
    await click("Clear");
    expect(box().value).toBe("");
    expect((await key({ key: "z", ctrlKey: true })).defaultPrevented).toBe(true);
    expect(box().value).toBe("A log of who has the van keys");
    // Nothing to put back: the key is the field's own.
    expect((await key({ key: "z", ctrlKey: true })).defaultPrevented).toBe(false);
    await type("");
    await card(0);
    await card(1);
    expect(box().value).toBe(WORK_STARTERS[1]?.text);
    expect(button("Put back")).toBeUndefined();
    expect(button("Clear")).toBeTruthy();
  });

  it("lets go of the old words once the new ones are changed", async () => {
    await show();
    await type("A log of who has the van keys");
    await click("Clear");
    await type("A timer");
    await type("");
    expect(button("Put back")).toBeUndefined();
  });
});

describe("The change box", () => {
  const turn = (ask: string, i: number): Turn => ({ id: `t${i}`, at: i, ask, say: "Done.", sha: `s${i}`, parent: "", status: "done", fixes: 0 } as unknown as Turn);
  const show = async () => {
    const onSend = vi.fn();
    await act(async () => { render(h(Thread, { turns: [turn("Make it blue", 0)], head: 0, onSend, onStop: vi.fn() }), root); });
    return onSend;
  };

  it("an earlier ask put in the box does not cost the person what they were writing", async () => {
    await show();
    await type("Show overdue things first, and");
    await click("Put this ask back in the box");
    expect(box().value).toBe("Make it blue");
    await click("Put back");
    expect(box().value).toBe("Show overdue things first, and");
  });

  it("Clear can be taken back, and sending leaves nothing to put back", async () => {
    const onSend = await show();
    await type("Show overdue things first");
    await click("Clear");
    await click("Put back");
    expect(box().value).toBe("Show overdue things first");
    await click("Put this ask back in the box");
    await key({ key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("Make it blue");
    expect(box().value).toBe("");
    expect(button("Put back")).toBeUndefined();
  });
});
