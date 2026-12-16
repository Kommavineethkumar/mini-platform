// Labs, Ask from where it asked, round seventy-two: the rules and words for a page dialog on the agent's tab (core/askDialog.ts).
import { describe, expect, it } from "vitest";
import { DIALOG_AFTER_STEP_MS, DIALOG_LOOP_COUNT, DIALOG_LOOP_WINDOW_MS, PAGE_LOOP_BUTTON, PAGE_LOOP_LINE, PAGE_STOPPED_TOAST, countsForLoop, dialogBurst, dialogFromLine, dialogFromOf, stepCaused, stepKindOf, webOriginOf, type AgentStep } from "./askDialog";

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

describe("dialogBurst", () => {
  it("is not looping for the first two dialogs, and is for the third inside the window", () => {
    const a = dialogBurst([], 1000);
    expect(a).toEqual({ times: [1000], looping: false });
    const b = dialogBurst(a.times, 2000);
    expect(b.looping).toBe(false);
    const c = dialogBurst(b.times, 3000);
    expect(c).toEqual({ times: [1000, 2000, 3000], looping: true });
    expect(DIALOG_LOOP_COUNT).toBe(3);
  });
  it("forgets dialogs older than the window", () => {
    const at = 100_000;
    // Two old dialogs aged out: the third is a fresh start, not a loop.
    expect(dialogBurst([at - DIALOG_LOOP_WINDOW_MS - 1, at - DIALOG_LOOP_WINDOW_MS], at)).toEqual({ times: [at], looping: false });
    // A dialog exactly at the edge is old; one just inside still counts.
    expect(dialogBurst([at - DIALOG_LOOP_WINDOW_MS + 1, at - 10], at).looping).toBe(true);
    // A burst of three after a quiet gap is a loop.
    const burst = [1000, 1100].reduce((t, x) => dialogBurst(t, x).times, [] as number[]);
    expect(dialogBurst(burst, 1200).looping).toBe(true);
  });
  it("keeps the list at most 10 long after a long run", () => {
    let times: number[] = [];
    for (let i = 0; i < 40; i++) times = dialogBurst(times, 1000 + i).times;
    expect(times).toHaveLength(10);
    expect(times[9]).toBe(1039);
  });
});

describe("countsForLoop", () => {
  it("skips a leave-page question and counts the rest", () => {
    expect(countsForLoop("beforeunload")).toBe(false);
    for (const d of ["alert", "confirm", "prompt"] as const) expect(countsForLoop(d)).toBe(true);
  });
});

describe("webOriginOf", () => {
  it("gives the origin of a web address", () => {
    expect(webOriginOf("https://shop.example/cart?x=1")).toBe("https://shop.example");
    expect(webOriginOf("http://localhost:3000/a")).toBe("http://localhost:3000");
  });
  it("gives nothing for anything that is not a web page", () => {
    for (const u of ["about:blank", "file:///tmp/a.html", "data:text/html,hi", "", undefined, "not a url"]) expect(webOriginOf(u)).toBe("");
  });
});

describe("the words for a page that keeps asking", () => {
  it("are plain sentences", () => {
    expect(PAGE_LOOP_LINE).toBe("This page keeps asking.");
    expect(PAGE_LOOP_BUTTON).toBe("Stop this page asking");
    expect(PAGE_STOPPED_TOAST).toBe("This page can't ask again until you leave it.");
  });
});
