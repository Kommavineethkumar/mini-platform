// @vitest-environment happy-dom
// ErrorState and the Pre-mended lab (labs.premended): with the switch off, the markup is exactly the old X1 state (an icon
// tile, the title, one sentence, Try again) and the new props draw nothing; with it on, the kit's three-part ErrorCard
// (What happened, What is safe only when the caller gives it, One thing to do) whose Try again runs the caller's retry.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { Button, Tile, textPx } from "@mini/kit";
import { ErrorState } from "../common/ui";
import { labPremended, resetLabsForTest } from "../../state/labs";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); resetLabsForTest(); });

const mount = (vnode: ComponentChild) => act(() => { render(vnode, root); });
const html = (vnode: ComponentChild) => { const el = document.createElement("div"); act(() => { render(vnode, el); }); const out = el.innerHTML; act(() => { render(null, el); }); return out; };
/** The one element matching `sel` (under `from`, default the root); fails the test when there is none. */
const one = <T extends Element = HTMLElement>(sel: string, from: ParentNode = root): T => { const el = from.querySelector<T>(sel); if (!el) throw new Error(`missing ${sel}`); return el; };
const facts = () => [...root.querySelectorAll(".mini-fail-facts > .mini-fail-fact")];

/** The ErrorState markup as it was before Pre-mended, kept here as the reference the switched-off state must match. */
function Legacy({ error, onRetry, title = "Mini cannot load this" }: { error: string; onRetry?: () => void; title?: string }) {
  return h("div", { role: "alert", style: { display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: "var(--sp-25)", padding: 36 } },
    h(Tile, { icon: "warn", size: 40, color: "var(--muted)", bg: "var(--wash)", radius: 12 }),
    h("div", { style: { fontSize: "var(--fs-title)", fontWeight: "var(--fw-semibold)" } }, title),
    h("div", { class: "muted", style: { fontSize: textPx(12.5), maxWidth: 380 } }, error),
    onRetry && h(Button, { icon: "refresh", onClick: onRetry }, "Try again"));
}

describe("ErrorState with Pre-mended off (the default)", () => {
  it("the switch defaults to off", () => {
    expect(labPremended.value).toBe(false);
  });

  it("draws exactly the old markup, with and without a retry and a title", () => {
    const retry = () => {};
    expect(html(h(ErrorState, { error: "The host did not answer.", onRetry: retry, title: "Mini cannot load activity" })))
      .toBe(html(h(Legacy, { error: "The host did not answer.", onRetry: retry, title: "Mini cannot load activity" })));
    expect(html(h(ErrorState, { error: "Gone." }))).toBe(html(h(Legacy, { error: "Gone." })));
  });

  it("ignores safe, todo and details", () => {
    const retry = () => {};
    expect(html(h(ErrorState, { error: "E", onRetry: retry, safe: "Nothing was changed.", todo: "Check the cable.", details: "HTTP 503" })))
      .toBe(html(h(Legacy, { error: "E", onRetry: retry })));
    mount(h(ErrorState, { error: "E", safe: "Nothing was changed." }));
    expect(root.querySelector(".mini-fail-card")).toBeNull();
    expect(root.textContent).not.toContain("Nothing was changed.");
  });
});

describe("ErrorState with Pre-mended on", () => {
  beforeEach(() => { labPremended.value = true; });

  it("draws the three parts: what happened, what is safe and the one thing to do", () => {
    mount(h(ErrorState, { error: "The host did not answer.", onRetry: () => {}, title: "Mini cannot load activity", safe: "Nothing was changed." }));
    const card = one<HTMLElement>(".mini-error-card");
    expect(card).not.toBeNull();
    expect(one(".mini-fail-title").textContent).toBe("Error: Mini cannot load activity");
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    expect(facts().map(f => one("dt", f).textContent)).toEqual(["1What happened", "2What is safe", "3One thing to do"]);
    expect(facts().map(f => one("dd", f).textContent)).toEqual(["The host did not answer.", "Nothing was changed.", "Try again."]);
  });

  it("Try again is the one primary action and runs the caller's retry", () => {
    const retry = vi.fn();
    mount(h(ErrorState, { error: "E", onRetry: retry, safe: "Nothing was changed." }));
    const primary = root.querySelectorAll<HTMLButtonElement>(".mini-fail-acts button.primary");
    expect(primary).toHaveLength(1);
    expect(primary[0].textContent?.trim()).toBe("Try again");
    act(() => { primary[0].click(); });
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("claims nothing is safe unless the caller says so", () => {
    mount(h(ErrorState, { error: "E", onRetry: () => {} }));
    expect(root.textContent).not.toContain("What is safe");
    expect(facts().map(f => one("dt", f).textContent)).toEqual(["1What happened", "2One thing to do"]);
  });

  it("takes the caller's own sentence for the one thing to do, and details behind Details", () => {
    mount(h(ErrorState, { error: "E", onRetry: () => {}, todo: "Start Mini's host, then try again.", details: "HTTP 503" }));
    expect(one('.mini-fail-fact[data-step="3"] dd').textContent).toBe("Start Mini's host, then try again.");
    const more = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Details");
    if (!more) throw new Error("missing Details");
    act(() => { more.click(); });
    expect(one(".mini-fail-details").textContent).toBe("HTTP 503");
  });

  it("with no retry there is no action and no made-up thing to do", () => {
    mount(h(ErrorState, { error: "E" }));
    expect(root.querySelector(".mini-fail-acts")).toBeNull();
    expect(facts()).toHaveLength(1);
  });

  it("follows the switch live", () => {
    mount(h(ErrorState, { error: "E", onRetry: () => {} }));
    expect(root.querySelector(".mini-error-card")).not.toBeNull();
    act(() => { labPremended.value = false; });
    expect(root.querySelector(".mini-error-card")).toBeNull();
    expect(one('[role="alert"]').textContent).toContain("Try again");
  });
});
