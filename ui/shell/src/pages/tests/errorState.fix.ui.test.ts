// @vitest-environment happy-dom
// ErrorState with a staged fix (Pre-mended, second step): with the lab on, the card shows the planner's sentence and diff
// as "Already staged", "Fix it" applies and the card then says what changed with Undo, and Undo reverts within the card;
// a failed apply says so and leaves the fix staged. With the lab off the fix is not drawn.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { ErrorState, useStagedFix } from "../common/ui";
import type { StagedFix } from "../common/fixPlanners";
import { labPremended, resetLabsForTest } from "../../state/labs";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); resetLabsForTest(); });

const mount = (vnode: ComponentChild) => act(() => { render(vnode, root); });
const one = <T extends Element = HTMLElement>(sel: string): T => { const el = root.querySelector<T>(sel); if (!el) throw new Error(`missing ${sel}`); return el; };
const button = (label: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === label); if (!b) throw new Error(`missing button ${label}`); return b; };
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

/** A page with one broken value: the error and its plan exist while `value` is wrong, as a planner would see it. */
function Page({ fail, onApply, onUndo }: { fail?: boolean; onApply?: () => void; onUndo?: () => void }) {
  const [value, setValue] = useState("sepia");
  const broken = value !== "dark";
  const plan: StagedFix | undefined = broken ? {
    id: `theme=${value}`,
    summary: "Put Theme back to “dark”, its default.",
    diff: ["− Theme: sepia", "+ Theme: dark"],
    done: "Theme is “dark”.",
    apply: async () => { onApply?.(); if (fail) throw new Error("The host said no."); setValue("dark"); },
    undo: async () => { onUndo?.(); setValue("sepia"); },
  } : undefined;
  const held = useStagedFix(labPremended.value ? plan : undefined, broken ? "Theme is set to “sepia”." : undefined);
  return h("div", null,
    h("output", { id: "value" }, value),
    held ? h(ErrorState, { title: "A setting is no longer one of its options", error: held.message, fix: held }) : null);
}

describe("ErrorState with a staged fix, Pre-mended on", () => {
  beforeEach(() => { labPremended.value = true; });

  it("shows the staged sentence and the diff, with Fix it as the one primary action", () => {
    mount(h(Page, { fail: false }));
    const card = one(".mini-error-card");
    expect(card.getAttribute("data-staged")).toBe("true");
    expect(card.getAttribute("data-fix-phase")).toBe("staged");
    expect(one('.mini-fail-fact[data-step="3"] dt').textContent).toBe("2Already staged");
    expect(one('.mini-fail-fact[data-step="3"] dd').textContent).toBe("Put Theme back to “dark”, its default.");
    expect([...root.querySelectorAll(".mini-fail-diff li")].map((li) => [li.textContent, li.getAttribute("data-sign")]))
      .toEqual([["− Theme: sepia", "del"], ["+ Theme: dark", "ins"]]);
    const primary = root.querySelectorAll<HTMLButtonElement>(".mini-fail-acts button.primary");
    expect(primary).toHaveLength(1);
    expect(primary[0].textContent?.trim()).toBe("Fix it");
    // No Undo button yet, but the card says how long Undo will stay once the fix runs.
    expect([...root.querySelectorAll("button")].map((b) => b.textContent?.trim())).not.toContain("Undo");
    expect(one(".mini-fix-horizon").textContent).toBe("Once it runs, Undo stays on this card for 10 minutes.");
  });

  it("Fix it applies, the card says what changed, and Undo reverts within the card", async () => {
    const onApply = vi.fn(), onUndo = vi.fn();
    mount(h(Page, { onApply, onUndo }));
    act(() => { button("Fix it").click(); });
    await flush();
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(one("#value").textContent).toBe("dark");
    // The error is gone, yet the card stays with the fix it applied, so Undo is still there.
    const card = one(".mini-error-card");
    expect(card.getAttribute("data-fix-phase")).toBe("applied");
    expect(card.getAttribute("data-tone")).toBe("ok");
    expect(one(".mini-fail-title").textContent).toBe("Fixed");
    expect(one('.mini-fail-fact[data-step="3"] dt').textContent).toBe("2What changed");
    expect(one('.mini-fail-fact[data-step="3"] dd').textContent).toBe("Theme is “dark”.");
    expect(one(".mini-fail-fact dd").textContent).toBe("Theme is set to “sepia”.");
    expect(root.querySelectorAll(".mini-fail-diff li")).toHaveLength(2);
    act(() => { button("Undo").click(); });
    await flush();
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(one("#value").textContent).toBe("sepia");
    expect(one(".mini-error-card").getAttribute("data-fix-phase")).toBe("staged");
    expect(button("Fix it")).toBeTruthy();
  });

  it("a failed apply says so in the card and leaves the fix staged", async () => {
    mount(h(Page, { fail: true }));
    act(() => { button("Fix it").click(); });
    await flush();
    expect(one("#value").textContent).toBe("sepia");
    expect(one(".mini-error-card").getAttribute("data-fix-phase")).toBe("staged");
    expect(one(".mini-fix-failed").textContent).toContain("The host said no.");
  });
});

describe("ErrorState with a staged fix, Pre-mended off", () => {
  it("draws no fix: the old markup, title and words only", () => {
    const fix = { fix: { id: "x", summary: "S", diff: ["− a", "+ b"], done: "D", apply: async () => {}, undo: async () => {} }, message: "M", phase: "staged" as const, apply: () => {}, undo: () => {}, toggle: () => {}, canApply: true, done: "D", undoFor: 600_000, undoGone: false };
    mount(h(ErrorState, { error: "E", title: "T", fix }));
    expect(root.querySelector(".mini-fail-card")).toBeNull();
    expect(root.textContent).not.toContain("Fix it");
    expect(root.textContent).not.toContain("− a");
    expect(one('[role="alert"]').textContent).toBe("TE");
  });

  it("the page passes no plan, so nothing is held or drawn", () => {
    mount(h(Page, { fail: false }));
    expect(root.querySelector(".mini-error-card")).toBeNull();
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });
});
