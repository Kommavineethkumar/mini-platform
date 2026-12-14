// @vitest-environment happy-dom
// An app frame follows the shell's `motion` message, the "off" level included (motion.ts).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyMotion, motionLevel } from "./motion";

const shell = {} as Window;
const real = Object.getOwnPropertyDescriptor(window, "parent");
const tell = (data: unknown, source: unknown = shell) => window.dispatchEvent(new MessageEvent("message", { data, source: source as MessageEventSource }));
const root = () => document.documentElement;

beforeEach(() => { Object.defineProperty(window, "parent", { configurable: true, value: shell }); applyMotion("system"); });
afterEach(() => { if (real) Object.defineProperty(window, "parent", real); else delete (window as unknown as { parent?: unknown }).parent; applyMotion("system"); });

describe("the shell's motion message", () => {
  it("sets the level an app draws at", () => {
    tell({ type: "motion", motion: "reduced" });
    expect(root().getAttribute("data-motion")).toBe("reduced");
    expect(motionLevel()).toBe("reduced");
    tell({ type: "motion", motion: "full" });
    expect(motionLevel()).toBe("full");
  });
  it("off arrives as reduced with a flag, and leaves when the flag does", () => {
    tell({ type: "motion", motion: "reduced", off: true });
    expect(root().getAttribute("data-motion")).toBe("reduced");
    expect(root().hasAttribute("data-motion-off")).toBe(true);
    expect(motionLevel()).toBe("off");
    tell({ type: "motion", motion: "reduced" });
    expect(root().hasAttribute("data-motion-off")).toBe(false);
    expect(motionLevel()).toBe("reduced");
  });
  it("off also arrives in the init a new document starts from", () => {
    tell({ type: "init", motion: "reduced", off: true });
    expect(root().hasAttribute("data-motion-off")).toBe(true);
    expect(motionLevel()).toBe("off");
    tell({ type: "init", motion: "full" });
    expect(root().hasAttribute("data-motion-off")).toBe(false);
    expect(motionLevel()).toBe("full");
  });
  it("ignores the message from anyone but the shell", () => {
    tell({ type: "motion", motion: "reduced", off: true }, {});
    expect(root().hasAttribute("data-motion")).toBe(false);
  });
});
