// @vitest-environment happy-dom
// Pre-mended, third step: the design's common states through ErrorState. A host Mini cannot reach gets "nothing was lost"
// and a card that really tries again (by itself, at once on Try again, and when the browser is back online); a full disk
// gets the one thing to do and no promise; a task routed to a provider with no key is staged onto another provider on the
// Models page, with Fix it and Undo.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { api, type ModelProvider } from "../../api/client";
import { ErrorState } from "../common/ui";
import { Models } from "../settings/Models";
import { labPremended, resetLabsForTest } from "../../state/labs";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); labPremended.value = true; });
afterEach(() => { act(() => { render(null, root); }); root.remove(); resetLabsForTest(); vi.useRealTimers(); vi.restoreAllMocks(); });

const mount = (vnode: ComponentChild) => act(() => { render(vnode, root); });
const one = <T extends Element = HTMLElement>(sel: string, from: ParentNode = root): T => { const el = from.querySelector<T>(sel); if (!el) throw new Error(`missing ${sel}`); return el; };
const facts = () => [...root.querySelectorAll(".mini-fail-facts > .mini-fail-fact")].map((f) => [one("dt", f).textContent, one("dd", f).textContent]);
const button = (label: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === label); if (!b) throw new Error(`missing button ${label}`); return b; };

const HOST_DOWN = "Mini cannot reach its host. Check that it is running, then try again.";

describe("a host Mini cannot reach", () => {
  it("says nothing was lost, tries again by itself, at once on Try again, and when the browser is back online", async () => {
    vi.useFakeTimers();
    let settle: () => void = () => {};
    const retry = vi.fn(() => new Promise<void>((r) => { settle = r; }));
    mount(h(ErrorState, { error: HOST_DOWN, onRetry: retry, title: "Mini cannot load activity" }));
    expect(one(".mini-error-card").getAttribute("data-failure")).toBe("link");
    expect(facts()).toEqual([
      ["1What happened", HOST_DOWN],
      ["2What is safe", "Nothing was lost. Mini will try again when it reconnects."],
      ["3One thing to do", "Check that Mini is still running. This tries again by itself, or press Try again."],
    ]);
    expect(retry).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(retry).toHaveBeenCalledTimes(1);
    // While a try runs, the button says so and cannot start another.
    expect(button("Trying again…").disabled).toBe(true);
    await act(async () => { settle(); await Promise.resolve(); });
    expect(button("Try again").disabled).toBe(false);
    // The next wait is longer; Try again does not wait.
    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(retry).toHaveBeenCalledTimes(1);
    act(() => { button("Try again").click(); });
    expect(retry).toHaveBeenCalledTimes(2);
    await act(async () => { settle(); await Promise.resolve(); });
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(retry).toHaveBeenCalledTimes(3);
    await act(async () => { settle(); await Promise.resolve(); });
    // Gone (the retry worked): no more tries.
    act(() => { render(null, root); });
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(retry).toHaveBeenCalledTimes(3);
  });

  it("waits while the window is hidden and tries once it is shown again", async () => {
    vi.useFakeTimers();
    let shown: DocumentVisibilityState = "hidden";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => shown });
    try {
      const retry = vi.fn(() => Promise.resolve());
      mount(h(ErrorState, { error: HOST_DOWN, onRetry: retry }));
      await act(async () => { vi.advanceTimersByTime(60_000); });
      expect(retry).not.toHaveBeenCalled();
      shown = "visible";
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await Promise.resolve(); });
      expect(retry).toHaveBeenCalledTimes(1);
    } finally {
      delete (document as { visibilityState?: unknown }).visibilityState;
    }
  });

  it("keeps the caller's own safe line and adds the retry to it; with no retry it promises nothing", () => {
    mount(h(ErrorState, { error: HOST_DOWN, onRetry: () => {}, safe: "Your installed apps were not changed." }));
    expect(facts()[1]).toEqual(["2What is safe", "Your installed apps were not changed. Mini will try again when it reconnects."]);
    mount(h(ErrorState, { error: HOST_DOWN }));
    expect(facts()).toEqual([["1What happened", HOST_DOWN], ["2One thing to do", "Check that Mini is still running."]]);
  });
});

describe("a full disk", () => {
  it("gets the one thing to do, no safe line, a plain Try again, and no tries of its own", async () => {
    vi.useFakeTimers();
    const retry = vi.fn();
    const said = "Something went wrong inside Mini: No space left on device (os error 28)";
    mount(h(ErrorState, { error: said, onRetry: retry }));
    expect(one(".mini-error-card").getAttribute("data-failure")).toBe("storage");
    expect(facts()).toEqual([["1What happened", said], ["2One thing to do", "Free some space on this computer, then try again."]]);
    expect(root.querySelector("[data-fix]")).toBeNull();
    await act(async () => { vi.advanceTimersByTime(120_000); });
    expect(retry).not.toHaveBeenCalled();
    act(() => { button("Try again").click(); });
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe("a task routed to a provider with no key, on the Models page", () => {
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

  it("stages the task onto the provider that is set up; Fix it saves the route, Undo puts it back, no key shown", async () => {
    const providers: ModelProvider[] = [
      { id: "anthropic", kind: "anthropic", models: ["claude-sonnet-4-5"] },
      { id: "openai", kind: "openai", models: ["gpt-5"], apiKeyItem: "vault-item-7" },
    ];
    let saved: Record<string, string> = { agent: "claude-sonnet-4-5" };
    vi.spyOn(api, "providers").mockResolvedValue(providers);
    vi.spyOn(api, "acpRegistrations").mockResolvedValue([]);
    vi.spyOn(api, "detected").mockResolvedValue({ locked: false, agents: [], envProviders: [] });
    vi.spyOn(api, "routing").mockImplementation(async () => ({ ...saved }));
    const save = vi.spyOn(api, "saveRouting").mockImplementation(async (r: Record<string, string>) => { saved = { ...r }; });
    await act(() => { render(h(Models as never, { navigate: () => {}, openApp: () => {}, toast: () => {} } as never), root); });
    await settle();

    const card = one('[data-fix^="models.key:"]');
    expect(one(".mini-fail-title", card).textContent).toContain("A task uses an AI service with no key");
    expect(one(".mini-fail-fact dd", card).textContent).toBe("Routing sends Agent tasks to Anthropic, which has no API key, so they fail when they run.");
    expect([...card.querySelectorAll(".mini-fail-diff li")].map((li) => li.textContent))
      .toEqual(["− Agent tasks: claude-sonnet-4-5 (Anthropic)", "+ Agent tasks: gpt-5 (OpenAI)"]);
    expect(card.textContent).not.toContain("vault-item-7");

    await act(async () => { button("Fix it").click(); });
    await settle();
    expect(save).toHaveBeenLastCalledWith({ agent: "gpt-5" });
    expect(one('[data-fix^="models.key:"]').getAttribute("data-fix-phase")).toBe("applied");

    await act(async () => { button("Undo").click(); });
    await settle();
    expect(save).toHaveBeenLastCalledWith({ agent: "claude-sonnet-4-5" });
    expect(one('[data-fix^="models.key:"]').getAttribute("data-fix-phase")).toBe("staged");
  });
});
