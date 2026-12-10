// @vitest-environment happy-dom
// Text font: the default, the system font and the installed families; how a choice reaches <html> and localStorage, and
// a choice made in another window of the same profile.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyTextFont, DEFAULT_STACK, fontInstalled, fontOptions, fontStackOf, getTextFont, onTextFont, setTextFont, systemFontName } from "./textFont";

const html = () => document.documentElement;
const sans = () => html().style.getPropertyValue("--sans");
afterEach(() => { localStorage.clear(); html().style.removeProperty("--sans"); vi.resetModules(); });

describe("the text font", () => {
  it("keeps its default stack in step with the --sans token", () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "tokens.css"), "utf8");
    expect(css).toContain(`--sans: ${DEFAULT_STACK};`);
  });

  it("puts the chosen family ahead of the default stack, and the system font alone", () => {
    expect(fontStackOf("default")).toBeNull();
    expect(fontStackOf("system")).toBe('-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif');
    expect(fontStackOf("Inter")).toBe(`"Inter", ${DEFAULT_STACK}`);
    expect(fontStackOf('x"; color: red')).toBeNull();
  });

  it("writes --sans on <html>, remembers it, and removes it again for the default", () => {
    setTextFont("system");
    expect(sans()).toContain("system-ui");
    expect(sans()).not.toContain("Google Sans");
    expect(localStorage.getItem("mini.textFont")).toBe('"system"');
    expect(getTextFont()).toBe("system");
    setTextFont("Inter");
    expect(sans().startsWith('"Inter"')).toBe(true);
    setTextFont("default");
    expect(sans()).toBe("");
    expect(getTextFont()).toBe("default");
  });

  it("stores the default for a family that is not offered", () => {
    setTextFont("Comic Sans MS");
    expect(sans()).toBe("");
    expect(localStorage.getItem("mini.textFont")).toBe('"default"');
    localStorage.setItem("mini.textFont", '"Comic Sans MS"');
    expect(getTextFont()).toBe("default");
  });

  it("applies without storing, and tells listeners until they unsubscribe", () => {
    const seen: string[] = [];
    const off = onTextFont((f) => seen.push(f));
    applyTextFont("system");
    expect(localStorage.getItem("mini.textFont")).toBeNull();
    off();
    applyTextFont("default");
    expect(seen).toEqual(["system"]);
  });

  it("follows a choice made in another window", () => {
    window.dispatchEvent(new StorageEvent("storage", { key: "mini.textFont", newValue: '"system"' }));
    expect(sans()).toContain("system-ui");
    window.dispatchEvent(new StorageEvent("storage", { key: "mini.textFont", newValue: null }));
    expect(sans()).toBe("");
    window.dispatchEvent(new StorageEvent("storage", { key: "mini.other", newValue: '"system"' }));
    expect(sans()).toBe("");
  });
});

describe("the fonts Settings lists", () => {
  const has = (...names: string[]) => (f: string) => names.includes(f);

  it("names the default and the system font, then the installed families", () => {
    expect(fontOptions("default", has("Inter", "Arial"), "mac")).toEqual([
      { value: "default", label: "Google Sans (Default)" },
      { value: "system", label: "SF Pro (System)" },
      { value: "Inter", label: "Inter" },
      { value: "Arial", label: "Arial" },
    ]);
  });

  it("names Segoe UI as the Windows system font and does not list it twice", () => {
    const opts = fontOptions("default", has("Segoe UI", "Arial"), "windows");
    expect(opts[1]).toEqual({ value: "system", label: "Segoe UI (System)" });
    expect(opts.map((o) => o.value)).toEqual(["default", "system", "Arial"]);
  });

  it("says System font where the OS has no one name for it", () => {
    expect(systemFontName("linux")).toBeNull();
    expect(fontOptions("default", has(), "linux")[1]).toEqual({ value: "system", label: "System font" });
  });

  it("keeps the current choice listed when it is no longer installed", () => {
    expect(fontOptions("Inter", has(), "mac").map((o) => o.value)).toEqual(["default", "system", "Inter"]);
  });

  it("finds nothing installed where text cannot be measured", () => {
    expect(fontInstalled("Arial", undefined)).toBe(false);
  });
});
