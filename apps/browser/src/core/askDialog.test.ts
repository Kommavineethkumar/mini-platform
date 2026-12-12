// Labs, Ask from where it asked, round seventy-two: the rules and words for a page dialog on the agent's tab (core/askDialog.ts).
import { describe, expect, it } from "vitest";
import { DIALOG_AFTER_STEP_MS, dialogFromLine, dialogFromOf, stepCaused, stepKindOf, type AgentStep } from "./askDialog";

const step = (over: Partial<AgentStep> = {}): AgentStep => ({ tabId: "t1", kind: "used", name: "Remove", role: "button", startedAt: 1000, ...over });

describe("stepKindOf", () => {
  it("reads the verbs automation.ts announces", () => {
    expect(stepKindOf("Click")).toEqual({ kind: "used" });
    expect(stepKindOf("Fill")).toEqual({ kind: "typed" });
    expect(stepKindOf("Choose")).toEqual({ kind: "picked" });
    expect(stepKindOf("Hover")).toEqual({ kind: "pointed" });
    expect(stepKindOf("Press Enter")).toEqual({ kind: "pressed", key: "Enter" });
  });
  it("names no control for a scroll or anything else", () => {
    expect(stepKindOf("Scroll")).toEqual({ kind: "none" });
    expect(stepKindOf("Scroll to")).toEqual({ kind: "none" });
    expect(stepKindOf("")).toEqual({ kind: "none" });
  });
});

describe("stepCaused", () => {
  it("counts a dialog while the step runs", () => {
    expect(stepCaused(step(), 1200)).toBe(true);
  });
  it("counts a dialog shortly after the step ended, and not later", () => {
    expect(stepCaused(step({ endedAt: 2000 }), 2000 + DIALOG_AFTER_STEP_MS)).toBe(true);
    expect(stepCaused(step({ endedAt: 2000 }), 2001 + DIALOG_AFTER_STEP_MS)).toBe(false);
  });
  it("never counts a dialog that came before the step", () => {
    expect(stepCaused(step(), 999)).toBe(false);
  });
});

describe("dialogFromOf", () => {
  it("keeps the step that came with the dialog", () => {
    expect(dialogFromOf(step({ endedAt: 1100 }), "confirm", 1200)).toEqual({ step: { kind: "used", name: "Remove", role: "button" } });
  });
  it("keeps a pressed key", () => {
    expect(dialogFromOf(step({ kind: "pressed", key: "Enter", name: "", role: "" }), "alert", 1200)).toEqual({ step: { kind: "pressed", name: "", role: "", key: "Enter" } });
  });
  it("says Mini couldn't tell for an old step, a scroll or no step", () => {
    expect(dialogFromOf(step({ endedAt: 1100 }), "confirm", 1100 + DIALOG_AFTER_STEP_MS + 1)).toEqual({ unknown: true });
    expect(dialogFromOf(step({ kind: "none" }), "prompt", 1200)).toEqual({ unknown: true });
    expect(dialogFromOf(undefined, "alert", 1200)).toEqual({ unknown: true });
  });
  it("keeps nothing for a leave-page question no step caused", () => {
    expect(dialogFromOf(undefined, "beforeunload", 1200)).toBeNull();
    expect(dialogFromOf(step(), "beforeunload", 1200)).toEqual({ step: { kind: "used", name: "Remove", role: "button" } });
  });
});

describe("dialogFromLine", () => {
  it("names the control the agent used", () => {
    expect(dialogFromLine({ step: { kind: "used", name: "Remove", role: "button" } })).toBe("Asked right after the agent used “Remove”.");
    expect(dialogFromLine({ step: { kind: "typed", name: "Quantity", role: "textbox" } })).toBe("Asked right after the agent typed into “Quantity”.");
    expect(dialogFromLine({ step: { kind: "picked", name: "Size", role: "combobox" } })).toBe("Asked right after the agent picked an option in “Size”.");
    expect(dialogFromLine({ step: { kind: "pointed", name: "Account", role: "menuitem" } })).toBe("Asked right after the agent pointed at “Account”.");
    expect(dialogFromLine({ step: { kind: "pressed", name: "Search", role: "searchbox", key: "Enter" } })).toBe("Asked right after the agent pressed Enter in “Search”.");
    expect(dialogFromLine({ step: { kind: "pressed", name: "", role: "", key: "Escape" } })).toBe("Asked right after the agent pressed Escape.");
  });
  it("falls back to the role, then to a control, and cuts long names", () => {
    expect(dialogFromLine({ step: { kind: "used", name: "", role: "button" } })).toBe("Asked right after the agent used a button.");
    expect(dialogFromLine({ step: { kind: "used", name: " ", role: "option" } })).toBe("Asked right after the agent used an option.");
    expect(dialogFromLine({ step: { kind: "used", name: "", role: "generic" } })).toBe("Asked right after the agent used a control.");
    const line = dialogFromLine({ step: { kind: "used", name: "x".repeat(200), role: "button" } });
    expect(line).toContain("…”");
    expect(line.length).toBeLessThan(110);
  });
  it("says when Mini couldn't tell", () => {
    expect(dialogFromLine({ unknown: true })).toBe("Mini couldn't tell which part of the page asked.");
  });
});
