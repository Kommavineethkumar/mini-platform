// @vitest-environment happy-dom
// Pre-mended, fourth step: a staged fix that changes several things. Each change has a tick and Fix it applies only the
// ticked ones; "Try it on a copy" shows each ticked change's result before Fix it turns on, and a change of ticks makes an
// earlier try stale; the card says how long Undo stays, and Undo goes with a plain line once that time has passed. Fix it
// is always the person's press. The Models page does all of it with two tasks routed to a provider with no key.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { api, type ModelProvider } from "../../api/client";
import { ErrorState, useStagedFix } from "../common/ui";
import type { StagedFix, TrialResult } from "../common/fixPlanners";
import { Models } from "../settings/Models";
import { labPremended, resetLabsForTest } from "../../state/labs";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); labPremended.value = true; });
afterEach(() => { act(() => { render(null, root); }); root.remove(); resetLabsForTest(); vi.useRealTimers(); vi.restoreAllMocks(); });

const mount = (vnode: ComponentChild) => act(() => { render(vnode, root); });
const one = <T extends Element = HTMLElement>(sel: string, from: ParentNode = root): T => { const el = from.querySelector<T>(sel); if (!el) throw new Error(`missing ${sel}`); return el; };
const button = (label: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === label); if (!b) throw new Error(`missing button ${label}`); return b; };
const labels = () => [...root.querySelectorAll<HTMLButtonElement>("button")].map((b) => b.textContent?.trim());
const flush = () => act(async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); });
const ticks = () => [...root.querySelectorAll<HTMLInputElement>(".mini-fail-diff input[type=checkbox]")];
const tick = (i: number, on: boolean) => act(() => { const c = ticks()[i]; c.checked = on; c.dispatchEvent(new Event("change", { bubbles: true })); });
const status = () => one(".mini-fail-status").textContent;
const card = () => one(".mini-error-card");

/** Three broken values; the plan's parts are the ones still broken. `bad` keys fail on the copy. */
function Page({ bad = [], undoFor, onApply, onTrial }: { bad?: string[]; undoFor?: number; onApply?: (picked?: readonly string[]) => void; onTrial?: (picked: readonly string[]) => void }) {
  const [values, setValues] = useState<Record<string, string>>({ a: "old", b: "old", c: "old" });
  const broken = Object.keys(values).filter((k) => values[k] === "old");
  const plan: StagedFix | undefined = broken.length ? {
    id: `fix:${broken.join(",")}`,
    summary: `Put these ${broken.length} values back.`,
    diff: broken.flatMap((k) => [`− ${k}: old`, `+ ${k}: new`]),
    done: "All values are new.",
    parts: broken.map((k) => ({ key: k, label: k.toUpperCase(), from: "old", to: "new" })),
    doneFor: (picked) => `Changed ${picked.join(", ")}.`,
    undoFor,
    trial: async (picked): Promise<TrialResult> => {
      onTrial?.(picked);
      const parts = picked.map((k) => ({ key: k, pass: !bad.includes(k), note: bad.includes(k) ? `${k} still fails.` : `${k} works.` }));
      return { pass: parts.length > 0 && parts.every((p) => p.pass), parts, said: `Tried ${picked.length} on a copy.` };
    },
    apply: async (picked) => { onApply?.(picked); setValues((v) => ({ ...v, ...Object.fromEntries((picked ?? broken).map((k) => [k, "new"])) })); },
    undo: async (picked) => { setValues((v) => ({ ...v, ...Object.fromEntries((picked ?? []).map((k) => [k, "old"])) })); },
  } : undefined;
  const held = useStagedFix(plan, broken.length ? "Some values are old." : undefined);
  return h("div", null,
    h("output", { id: "values" }, JSON.stringify(values)),
    held ? h(ErrorState, { title: "Values are old", error: held.message, fix: held }) : null);
}

describe("a staged fix with several changes, Pre-mended on", () => {
  it("draws one tick per change, all on, and Fix it stays off until the ticked changes pass on a copy", async () => {
    const onApply = vi.fn(), onTrial = vi.fn();
    mount(h(Page, { onApply, onTrial }));
    expect(ticks().map((c) => c.checked)).toEqual([true, true, true]);
    // Each change is one tick with both of its lines.
    expect([...root.querySelectorAll(".mini-fail-diff li")].map((li) => li.textContent)).toEqual(["− A: old+ A: new", "− B: old+ B: new", "− C: old+ C: new"]);
    expect(one(".mini-fail-diff").getAttribute("aria-label")).toBe("Changes in this fix");
    expect(button("Fix it").disabled).toBe(true);
    expect(card().getAttribute("data-trial")).toBe("none");
    expect(status()).toBe("Fix it turns on once the ticked changes work on a copy. Once it runs, Undo stays on this card for 10 minutes.");
    // Pressing a Fix it that is off does nothing.
    act(() => { button("Fix it").click(); });
    expect(onApply).not.toHaveBeenCalled();

    act(() => { button("Try it on a copy").click(); });
    expect(button("Trying on a copy…").disabled).toBe(true);
    await flush();
    expect(onTrial).toHaveBeenCalledWith(["a", "b", "c"]);
    expect(onApply).not.toHaveBeenCalled(); // the try changes nothing real
    expect(one("#values").textContent).toBe(JSON.stringify({ a: "old", b: "old", c: "old" }));
    expect(card().getAttribute("data-trial")).toBe("passed");
    expect([...root.querySelectorAll(".mini-fail-diff li")].map((li) => li.getAttribute("data-result"))).toEqual(["pass", "pass", "pass"]);
    expect(one(".mini-fail-diff li .mini-fail-note").textContent).toBe("a works.");
    expect(status()).toBe("Tried 3 on a copy. Fix it makes the ticked changes for real. Once it runs, Undo stays on this card for 10 minutes.");
    expect(button("Fix it").disabled).toBe(false);
    // Focus moves to Fix it once the copy passed; it is still the person's press.
    expect(document.activeElement).toBe(button("Fix it"));
    expect(onApply).not.toHaveBeenCalled();
  });

  it("unticking makes the earlier try stale; Fix it applies only the ticked changes and says which", async () => {
    const onApply = vi.fn();
    mount(h(Page, { onApply }));
    act(() => { button("Try it on a copy").click(); });
    await flush();
    tick(1, false);
    expect(ticks().map((c) => c.checked)).toEqual([true, false, true]);
    expect(root.querySelector('.mini-fail-diff li[data-off="true"]')?.textContent).toBe("− B: old+ B: new");
    expect(button("Fix it").disabled).toBe(true);
    expect(status()).toContain("You changed the ticks, so the last try no longer counts. Try it on a copy again.");
    expect(root.querySelector(".mini-fail-diff li[data-result]")).toBeNull();
    act(() => { button("Try it on a copy").click(); });
    await flush();
    act(() => { button("Fix it").click(); });
    await flush();
    expect(onApply).toHaveBeenCalledWith(["a", "c"]);
    expect(one("#values").textContent).toBe(JSON.stringify({ a: "new", b: "old", c: "new" }));
    expect(card().getAttribute("data-fix-phase")).toBe("applied");
    expect(one('.mini-fail-fact[data-step="3"] dd').textContent).toBe("Changed a, c.");
    // What changed lists only what ran, with no ticks.
    expect([...root.querySelectorAll(".mini-fail-diff li")].map((li) => li.textContent)).toEqual(["− A: old+ A: new", "− C: old+ C: new"]);
    expect(ticks()).toHaveLength(0);
    act(() => { button("Undo").click(); });
    await flush();
    expect(one("#values").textContent).toBe(JSON.stringify({ a: "old", b: "old", c: "old" }));
    expect(card().getAttribute("data-fix-phase")).toBe("staged");
    // After Undo the fix is staged again and must be tried again.
    expect(button("Fix it").disabled).toBe(true);
  });

  it("a change that fails on the copy keeps Fix it off, says so, and moves focus back to the try", async () => {
    mount(h(Page, { bad: ["b"] }));
    act(() => { button("Try it on a copy").click(); });
    await flush();
    expect(card().getAttribute("data-trial")).toBe("failed");
    expect([...root.querySelectorAll(".mini-fail-diff li")].map((li) => li.getAttribute("data-result"))).toEqual(["pass", "fail", "pass"]);
    expect(root.querySelectorAll(".mini-fail-diff li")[1].querySelector(".mini-fail-result .sr-only")?.textContent).toBe("Failed");
    expect(status()).toContain("Fix it stays off. Untick what fails and try again, or leave it as it is.");
    expect(button("Fix it").disabled).toBe(true);
    expect(document.activeElement).toBe(button("Try it on a copy"));
    tick(1, false);
    act(() => { button("Try it on a copy").click(); });
    await flush();
    expect(button("Fix it").disabled).toBe(false);
  });

  it("nothing ticked: nothing to try and nothing to fix", () => {
    mount(h(Page, { bad: [] }));
    tick(0, false); tick(1, false); tick(2, false);
    expect(button("Try it on a copy").disabled).toBe(true);
    expect(button("Fix it").disabled).toBe(true);
    expect(status()).toContain("Nothing is ticked, so there is nothing to fix.");
  });
});

describe("the undo horizon", () => {
  it("says how long Undo stays, and once that passes Undo goes with a plain line", async () => {
    vi.useFakeTimers();
    mount(h(Page, { undoFor: 30_000 }));
    expect(status()).toContain("Once it runs, Undo stays on this card for 30 seconds.");
    act(() => { button("Try it on a copy").click(); });
    await flush();
    act(() => { button("Fix it").click(); });
    await flush();
    expect(card().getAttribute("data-undo")).toBe("open");
    expect(status()).toBe("Undo stays on this card for 30 seconds.");
    expect(labels()).toContain("Undo");
    await act(async () => { vi.advanceTimersByTime(29_000); });
    expect(labels()).toContain("Undo");
    await act(async () => { vi.advanceTimersByTime(1_000); });
    expect(card().getAttribute("data-undo")).toBe("gone");
    expect(labels()).not.toContain("Undo");
    expect(status()).toBe("Undo is no longer available. It stays for 30 seconds after a fix runs, and that time has passed.");
    expect(one(".mini-fail-status").getAttribute("role")).toBe("status");
    expect(card().getAttribute("data-fix-phase")).toBe("applied");
  });

  it("a fix that cannot be undone says so before and after, and never draws Undo", async () => {
    mount(h(Page, { undoFor: 0 }));
    expect(status()).toContain("Once it runs, it cannot be undone.");
    act(() => { button("Try it on a copy").click(); });
    await flush();
    act(() => { button("Fix it").click(); });
    await flush();
    expect(labels()).not.toContain("Undo");
    expect(status()).toBe("This one cannot be undone.");
  });
});

describe("Pre-mended off", () => {
  it("draws no ticks, no try and no horizon", () => {
    labPremended.value = false;
    const fix = { fix: { id: "x", summary: "S", diff: ["− a", "+ b"], done: "D", apply: async () => {}, undo: async () => {} }, message: "M", phase: "staged" as const, apply: () => {}, undo: () => {}, toggle: () => {}, canApply: false, done: "D", undoFor: 600_000, undoGone: false, parts: [{ key: "a", label: "A", from: "a", to: "b", ticked: true }], trial: { state: "none" as const, stale: false, run: () => {} } };
    mount(h(ErrorState, { error: "E", title: "T", fix }));
    expect(root.querySelector(".mini-fail-card")).toBeNull();
    expect(root.textContent).not.toContain("Try it on a copy");
    expect(ticks()).toHaveLength(0);
  });
});

describe("two tasks routed to a provider with no key, on the Models page", () => {
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

  it("ticks each task, tries the ticked ones on a copy of the routing, and Fix it saves only those", async () => {
    const providers: ModelProvider[] = [
      { id: "anthropic", kind: "anthropic", models: ["claude-sonnet-4-5"] },
      { id: "openai", kind: "openai", models: ["gpt-5"], apiKeyItem: "vault-item-7" },
    ];
    let saved: Record<string, string> = { agent: "claude-sonnet-4-5", code: "anthropic/claude-sonnet-4-5" };
    vi.spyOn(api, "providers").mockResolvedValue(providers);
    vi.spyOn(api, "acpRegistrations").mockResolvedValue([]);
    vi.spyOn(api, "detected").mockResolvedValue({ locked: false, agents: [], envProviders: [] });
    const read = vi.spyOn(api, "routing").mockImplementation(async () => ({ ...saved }));
    const save = vi.spyOn(api, "saveRouting").mockImplementation(async (r: Record<string, string>) => { saved = { ...r }; });
    await act(() => { render(h(Models as never, { navigate: () => {}, openApp: () => {}, toast: () => {} } as never), root); });
    await settle();

    const fixCard = () => one('[data-fix^="models.key:"]');
    expect([...fixCard().querySelectorAll(".mini-fail-diff li")].map((li) => li.textContent)).toEqual([
      "− Agent tasks: claude-sonnet-4-5 (Anthropic)+ Agent tasks: gpt-5 (OpenAI)",
      "− Code and review: anthropic/claude-sonnet-4-5 (Anthropic)+ Code and review: gpt-5 (OpenAI)",
    ]);
    expect(button("Fix it").disabled).toBe(true);
    tick(1, false);
    const reads = read.mock.calls.length;
    await act(async () => { button("Try it on a copy").click(); });
    await settle();
    expect(read.mock.calls.length).toBe(reads + 1); // the copy starts from the routing as the host has it now
    expect(save).not.toHaveBeenCalled();
    expect(fixCard().getAttribute("data-trial")).toBe("passed");
    expect(one(".mini-fail-status", fixCard()).textContent).toContain("Tried on a copy of your routing: the ticked change works. The change you left out stays as it is and still fails when it runs.");
    expect(fixCard().textContent).not.toContain("vault-item-7");

    await act(async () => { button("Fix it").click(); });
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenLastCalledWith({ agent: "gpt-5", code: "anthropic/claude-sonnet-4-5" });
    expect(one('.mini-fail-fact[data-step="3"] dd', fixCard()).textContent).toBe("Moved Agent tasks to gpt-5 on OpenAI. The others still go to Anthropic.");

    await act(async () => { button("Undo").click(); });
    await settle();
    expect(save).toHaveBeenLastCalledWith({ agent: "claude-sonnet-4-5", code: "anthropic/claude-sonnet-4-5" });
  });
});
