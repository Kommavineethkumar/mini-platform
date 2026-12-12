// @vitest-environment happy-dom
// Text font: the default, the system font and the installed families; how a choice reaches <html> and localStorage, and
// a choice made in another window of the same profile.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyTextFont, DEFAULT_STACK, fontInstalled, fontOptions, fontStackOf, getTextFont, onTextFont, readFont, setTextFont, systemFontName, WEB_FONT_STACK } from "./textFont";

const html = () => document.documentElement;
const sans = () => html().style.getPropertyValue("--sans");
afterEach(() => { localStorage.clear(); html().style.removeProperty("--sans"); vi.resetModules(); });

describe("the text font", () => {
  it("keeps its default stack in step with the --sans token", () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "tokens.css"), "utf8");
    expect(css).toContain(`--sans: ${DEFAULT_STACK};`);
  });

  it("keeps the web font out of the default stack", () => {
    expect(DEFAULT_STACK).not.toContain("Google Sans");
    expect(WEB_FONT_STACK.startsWith('"Google Sans", "Product Sans", ')).toBe(true);
  });

  it("puts the chosen family ahead of the system stack, and Google Sans ahead of both", () => {
    expect(fontStackOf("default")).toBeNull();
    expect(fontStackOf("google")).toBe(WEB_FONT_STACK);
    expect(fontStackOf("Inter")).toBe(`"Inter", ${DEFAULT_STACK}`);
    expect(fontStackOf('x"; color: red')).toBeNull();
  });

  it("reads what older versions stored as the choice it was then", () => {
    expect(readFont("default")).toBe("google");
    expect(readFont("system")).toBe("default");
    expect(readFont("Inter")).toBe("Inter");
    expect(readFont("Comic Sans MS")).toBeNull();
    localStorage.setItem("mini.textFont", '"default"');
    expect(getTextFont()).toBe("google");
    localStorage.setItem("mini.textFont", '"system"');
    expect(getTextFont()).toBe("default");
  });

  it("writes --sans on <html>, remembers it, and removes both for the default", () => {
    expect(getTextFont()).toBe("default");
    setTextFont("google");
    expect(sans()).toContain("Google Sans");
    expect(localStorage.getItem("mini.textFont")).toBe('"google"');
    expect(getTextFont()).toBe("google");
    setTextFont("Inter");
    expect(sans().startsWith('"Inter"')).toBe(true);
    setTextFont("default");
    expect(sans()).toBe("");
    expect(localStorage.getItem("mini.textFont")).toBeNull();
    expect(getTextFont()).toBe("default");
  });

  it("stores the default for a family that is not offered", () => {
    setTextFont("Comic Sans MS");
    expect(sans()).toBe("");
    expect(localStorage.getItem("mini.textFont")).toBeNull();
    localStorage.setItem("mini.textFont", '"Comic Sans MS"');
    expect(getTextFont()).toBe("default");
  });

  it("applies without storing, and tells listeners until they unsubscribe", () => {
    const seen: string[] = [];
    const off = onTextFont((f) => seen.push(f));
    applyTextFont("google");
    expect(localStorage.getItem("mini.textFont")).toBeNull();
    off();
    applyTextFont("default");
    expect(seen).toEqual(["google"]);
  });

  it("follows a choice made in another window", () => {
    window.dispatchEvent(new StorageEvent("storage", { key: "mini.textFont", newValue: '"google"' }));
    expect(sans()).toContain("Google Sans");
    window.dispatchEvent(new StorageEvent("storage", { key: "mini.textFont", newValue: null }));
    expect(sans()).toBe("");
    window.dispatchEvent(new StorageEvent("storage", { key: "mini.other", newValue: '"google"' }));
    expect(sans()).toBe("");
  });
});

describe("the fonts Settings lists", () => {
  const has = (...names: string[]) => (f: string) => names.includes(f);

  it("names the default and the system font, then the installed families", () => {
    expect(fontOptions("default", has("Inter", "Arial"), "mac")).toEqual([
      { value: "default", label: "SF Pro (Default)" },
      { value: "google", label: "Google Sans" },
      { value: "Inter", label: "Inter" },
      { value: "Arial", label: "Arial" },
    ]);
  });

  it("names Segoe UI as the Windows system font and does not list it twice", () => {
    const opts = fontOptions("default", has("Segoe UI", "Arial"), "windows");
    expect(opts[0]).toEqual({ value: "default", label: "Segoe UI (Default)" });
    expect(opts.map((o) => o.value)).toEqual(["default", "google", "Arial"]);
  });

  it("says System font where the OS has no one name for it", () => {
    expect(systemFontName("linux")).toBeNull();
    expect(fontOptions("default", has(), "linux")[0]).toEqual({ value: "default", label: "System font (Default)" });
  });

  it("keeps the current choice listed when it is no longer installed", () => {
    expect(fontOptions("Inter", has(), "mac").map((o) => o.value)).toEqual(["default", "google", "Inter"]);
  });

  it("finds nothing installed where text cannot be measured", () => {
    expect(fontInstalled("Arial", undefined)).toBe(false);
  });
});
