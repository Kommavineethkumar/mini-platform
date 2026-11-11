// @vitest-environment happy-dom
// Text size (NU8): the four sizes, how a choice reaches <html> and localStorage, the host's own value before a choice, and
// a choice made in another window of the same profile.
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyTextSize, getTextSize, onTextSize, setTextSize, TEXT_SIZES, textPx, textScaleOf } from "./textScale";

const html = () => document.documentElement;
const scale = () => html().style.getPropertyValue("--text-scale");
afterEach(() => { localStorage.clear(); html().style.removeProperty("--text-scale"); vi.resetModules(); });

describe("text sizes", () => {
  it("offers Small, Default, Large and Larger at 90, 100, 115 and 130 %", () => {
    expect(TEXT_SIZES.map((s) => [s.id, s.label, s.scale])).toEqual([["small", "Small", 0.9], ["default", "Default", 1], ["large", "Large", 1.15], ["larger", "Larger", 1.3]]);
    expect(textScaleOf("larger")).toBe(1.3);
    expect(textScaleOf("nope" as never)).toBe(1);
  });

  it("writes the multiplier on <html>, remembers it, and removes it again for the default", () => {
    setTextSize("larger");
    expect(scale()).toBe("1.3");
    expect(localStorage.getItem("mini.textSize")).toBe('"larger"');
    expect(getTextSize()).toBe("larger");
    setTextSize("small");
    expect(scale()).toBe("0.9");
    setTextSize("default");
    expect(scale()).toBe("");
    expect(getTextSize()).toBe("default");
  });

  it("applies without storing, and tells listeners until they unsubscribe", () => {
    const heard: string[] = [];
    const off = onTextSize((s) => heard.push(s));
    applyTextSize("large");
    expect(scale()).toBe("1.15");
    expect(localStorage.getItem("mini.textSize")).toBeNull();
    off();
    applyTextSize("small");
    expect(heard).toEqual(["large"]);
  });

  it("falls back to the default for a stored value it does not know", () => {
    localStorage.setItem("mini.textSize", '"huge"');
    expect(getTextSize()).toBe("default");
    localStorage.setItem("mini.textSize", "{not json");
    expect(getTextSize()).toBe("default");
  });

  it("writes off-scale sizes that follow the multiplier", () => {
    expect(textPx(12.5)).toBe("calc(12.5px * var(--text-scale, 1))");
  });
});

describe("at load", () => {
  it("applies the stored size before anything renders", async () => {
    localStorage.setItem("mini.textSize", '"large"');
    await import("./textScale");
    expect(scale()).toBe("1.15");
  });

  it("leaves a size the host set alone until the person picks one", async () => {
    html().style.setProperty("--text-scale", "1.2");
    const mod = await import("./textScale");
    expect(scale()).toBe("1.2");
    mod.setTextSize("small");
    expect(scale()).toBe("0.9");
  });

  it("follows a choice made in another window of the profile", async () => {
    await import("./textScale");
    window.dispatchEvent(new StorageEvent("storage", { key: "mini.textSize", newValue: '"larger"' }));
    expect(scale()).toBe("1.3");
    window.dispatchEvent(new StorageEvent("storage", { key: "other", newValue: '"small"' }));
    expect(scale()).toBe("1.3");
    window.dispatchEvent(new StorageEvent("storage", { key: "mini.textSize", newValue: null }));
    expect(scale()).toBe("");
  });
});
