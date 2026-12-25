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
    // One row, with no heading over a single tile; the map's own title names it.
    expect(root.querySelectorAll(".cmap-area")).toHaveLength(1);
    expect(root.querySelector(".cmap-area-h")).toBeNull();
    expect(root.querySelector(".cmap-area")?.getAttribute("aria-labelledby")).toBe(root.querySelector(".cmap-title")?.id);
  });

  it("lights the whole map and folds it again, and the button keeps the keyboard", () => {
    mount();
    more()?.focus();
    act(() => more()?.click());
    expect(states()).toContain("dim");
    expect(root.querySelectorAll(".cmap-area-h").length).toBeGreaterThan(3);
    expect(more()?.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(more());
    act(() => more()?.click());
    expect(states()).not.toContain("dim");
  });

  it("says a press switches a part off, only where one can be, and which ones stay on", () => {
    const hint = () => root.querySelector('[data-testid="cmap-hint"]')?.textContent;
    mount({ onToggle: vi.fn() });
    expect(hint()).toBe("Press one to switch it off or on. Those marked Automatic stay on.");
    mount({ onToggle: vi.fn(), lines: [{ id: "host.pty", on: true }] });
    expect(hint()).toBe("Press one to switch it off or on.");
    mount({ onToggle: vi.fn(), lines: [{ id: "storage.kv", on: true, autoGranted: true }] });
    expect(hint()).toBeUndefined();
    mount(); // a listing only shows
    expect(hint()).toBeUndefined();
  });

  it("settles the map when the rest joins it, and not when a tile is switched", () => {
    const proto = HTMLElement.prototype as unknown as { animate?: unknown };
    const played: HTMLElement[] = [];
    proto.animate = function (this: HTMLElement) { played.push(this); return { cancel() {}, finish() {}, addEventListener() {} }; };
    try {
      mount({ onToggle: vi.fn() });
      act(() => root.querySelector<HTMLElement>('[data-cap="net.fetch"] button, button[data-cap="net.fetch"]')?.click());
      mount({ onToggle: vi.fn(), lines: LINES.map((l) => ({ ...l, on: true })) });
      expect(played).toEqual([]);
      act(() => more()?.click());
      expect(played).toContain(root.querySelector(".cmap-areas"));
    } finally { delete proto.animate; }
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
