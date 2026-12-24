// @vitest-environment happy-dom
// The brief map, before installing an app: what it can reach alone, and what it can't as one line that opens the whole map.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { CapabilityMap, awayText, type CapabilityMapProps } from "../common/CapabilityMap";
import type { TouchLine } from "../common/touchMap";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

const LINES: TouchLine[] = [{ id: "storage.kv", on: true, autoGranted: true }, { id: "host.pty", on: true }, { id: "net.fetch", on: false }];
const mount = (p: Partial<CapabilityMapProps> = {}) => act(() => render(h(CapabilityMap, { lines: LINES, brief: true, ...p }), root));
const states = () => [...root.querySelectorAll<HTMLElement>(".cmap-tile")].map((t) => t.dataset.state);
const more = () => root.querySelector<HTMLButtonElement>(".cmap-more");

describe("the brief map", () => {
  it("shows what the app asks for, on or off, and says the rest in one line", () => {
    mount({ onToggle: vi.fn() });
    expect(states()).not.toContain("dim");
    expect(states()).toHaveLength(3);
    expect(root.querySelector(".cmap-foot")?.textContent).toMatch(/^ ?It can't reach anything else, such as .+ and \d+ more\./);
    expect(root.querySelector(".cmap-legend")?.textContent).not.toContain("Out of reach");
    // An area with nothing in it has no heading left behind.
    for (const a of root.querySelectorAll(".cmap-area")) expect(a.querySelector(".cmap-tile")).not.toBeNull();
  });

  it("lights the whole map and folds it again, and the button keeps the keyboard", () => {
    mount();
    more()?.focus();
    act(() => more()?.click());
    expect(states()).toContain("dim");
    expect(more()?.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(more());
    act(() => more()?.click());
    expect(states()).not.toContain("dim");
  });

  it("an app that asks for nothing says so, with no empty map", () => {
    mount({ lines: [] });
    expect(states()).toEqual([]);
    expect(root.querySelector(".cmap-foot")?.textContent).toContain("It can't reach anything outside itself, such as");
  });

  it("the whole map stays everywhere else", () => {
    mount({ brief: false });
    expect(states()).toContain("dim");
    expect(more()).toBeNull();
  });

  it("names one, a few or the count", () => {
    expect(awayText(["Git"], true)).toBe("It can't reach anything else, such as Git.");
    expect(awayText(["Git", "Camera", "Portal", "Vault", "Voice"], true)).toMatch(/ and 2 more\.$/);
  });
});
