// @vitest-environment happy-dom
// The checkbox tick (motion.css): it pops in only once the person has changed the box, and each motion level has a rule.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { Checkbox, ErrorNote } from "./index";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

const css = readFileSync("src/motion.css", "utf8");

function Box({ start }: { start: boolean }) {
  const [on, setOn] = useState(start);
  return <Checkbox checked={on} onChange={setOn} label="Remember this" />;
}

describe("checkbox tick", () => {
  it("a box that is ticked when the page opens does not animate", () => {
    act(() => { render(<Box start />, root); });
    expect(present(root.querySelector(".mini-check")).classList.contains("touched")).toBe(false);
    expect(root.querySelector(".mini-check .box svg")).not.toBeNull();
  });
  it("a box the person ticks is marked, so its tick pops in", () => {
    act(() => { render(<Box start={false} />, root); });
    const input = present(root.querySelector<HTMLInputElement>(".mini-check input"));
    act(() => { input.checked = true; input.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(present(root.querySelector(".mini-check")).classList.contains("touched")).toBe(true);
    expect(root.querySelector(".mini-check .box svg")).not.toBeNull();
  });
  it("the pop is only for a touched box, and reduced motion turns it into a fade", () => {
    expect(css).toMatch(/\.mini-check\.touched > \.box > svg \{ animation: mini-tick /);
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.mini-check\.touched > \.box > svg \{ animation-name: mini-fade; \}/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{ :root:not\(\[data-motion="full"\]\) \.mini-check\.touched > \.box > svg \{ animation-name: mini-fade; \} \}/);
  });
});

describe("motion off", () => {
  it("ends every animation and transition at once, delays included", () => {
    const block = /:root\[data-motion-off\] \*[^{]*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    for (const rule of ["animation-duration: 1ms !important", "animation-delay: 0s !important", "transition-duration: 1ms !important", "transition-delay: 0s !important"]) expect(block).toContain(rule);
  });
});

describe("ErrorNote", () => {
  it("rises in as a Banner does, and only fades under reduced motion", () => {
    act(() => { render(<ErrorNote error="No room" />, root); });
    expect(root.querySelector('[role="alert"]')?.className).toBe("mini-error-note");
    expect(css).toMatch(/:is\(\.mini-error-note, \.mini-field-error\) \{ animation: mini-line-in var\(--dur-enter\) var\(--ease\) backwards; \}/);
    expect(css).toMatch(/:root\[data-motion="reduced"\] :is\(\.mini-error-note, \.mini-field-error\) \{ animation-name: mini-fade; \}/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{ :root:not\(\[data-motion="full"\]\) :is\(\.mini-error-note, \.mini-field-error\) \{ animation-name: mini-fade; \} \}/);
  });
});
