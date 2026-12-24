// @vitest-environment happy-dom
// Text font: the default, the system font and the installed families; how a choice reaches <html> and localStorage, and
// a choice made in another window of the same profile.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyTextFont, DEFAULT_STACK, hanVariantOf, fontInstalled, fontOptions, fontStackOf, getTextFont, onTextFont, readFont, setTextFont, syncHanVariant, systemFontName, WEB_FONT_STACK } from "./textFont";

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
    expect(fontStackOf("google", "mac")).toBe(WEB_FONT_STACK);
    expect(fontStackOf("Inter", "mac")).toBe(`"Inter", ${DEFAULT_STACK}`);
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

describe("Chinese, Japanese and Korean text", () => {
  const tokens = () => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "tokens.css"), "utf8");
  const cjkOf = (selector: string) => {
    const rule = tokens().split("\n").find((line) => line.trimStart().startsWith(selector));
    return rule?.match(/--cjk: ([^;]+);/)?.[1] ?? "";
  };

  it("keeps the CJK faces at the end of every text stack, ahead of the generic family", () => {
    for (const stack of [DEFAULT_STACK, WEB_FONT_STACK, fontStackOf("Inter") ?? ""]) expect(stack).toMatch(/var\(--cjk\), sans-serif$/);
    expect(tokens()).toMatch(/--mono: [^;]*Consolas, var\(--cjk\), monospace;/);
  });

  it("names the system faces for each language, with that language's own first", () => {
    expect(cjkOf("--cjk:")).toMatch(/^"PingFang SC".*"Hiragino Sans".*"Apple SD Gothic Neo".*"Microsoft YaHei".*"Malgun Gothic".*"Noto Sans CJK SC"$/);
    expect(cjkOf(':root[data-han="ja"]')).toMatch(/^"Hiragino Sans"/);
    expect(cjkOf(':root[data-han="ko"]')).toMatch(/^"Apple SD Gothic Neo"/);
    expect(cjkOf(':root[data-han="zh-Hant"]')).toMatch(/^"PingFang TC"/);
    expect(cjkOf(':root[data-han="zh-HK"]')).toMatch(/^"PingFang HK"/);
  });

  it("keeps the CJK tail when a chosen family is written on <html>", () => {
    setTextFont("Inter");
    expect(sans()).toMatch(/var\(--cjk\), sans-serif$/);
  });

  it("picks the Han variant from the person's language", () => {
    expect(hanVariantOf("ja-JP")).toBe("ja");
    expect(hanVariantOf("ko")).toBe("ko");
    expect(hanVariantOf("zh-CN")).toBe("zh-Hans");
    expect(hanVariantOf("zh")).toBe("zh-Hans");
    expect(hanVariantOf("zh-TW")).toBe("zh-Hant");
    expect(hanVariantOf("zh-MO")).toBe("zh-Hant");
    expect(hanVariantOf("zh-hant-tw")).toBe("zh-Hant");
    expect(hanVariantOf("zh-HK")).toBe("zh-HK");
    expect(hanVariantOf("not a language")).toBeNull();
    expect(hanVariantOf("de-DE")).toBeNull();
    expect(hanVariantOf("en-US")).toBeNull();
    expect(hanVariantOf("")).toBeNull();
    expect(hanVariantOf(undefined)).toBeNull();
  });

  it("keeps <html lang> truthful: the text is English whatever the browser's language", () => {
    for (const language of ["ja-JP", "ko-KR", "zh-CN", "zh-TW", "zh-HK", "de-DE", "en-US", "", null]) {
      const doc = document.implementation.createHTMLDocument("");
      doc.documentElement.setAttribute("lang", "en");
      syncHanVariant(doc, language);
      expect(doc.documentElement.getAttribute("lang")).toBe("en");
    }
    const bare = document.implementation.createHTMLDocument("");
    bare.documentElement.removeAttribute("lang");
    syncHanVariant(bare, "ja-JP");
    expect(bare.documentElement.hasAttribute("lang")).toBe(false);
    const chosen = document.implementation.createHTMLDocument("");
    chosen.documentElement.setAttribute("lang", "fr");
    syncHanVariant(chosen, "ja-JP");
    expect(chosen.documentElement.getAttribute("lang")).toBe("fr");
  });

  it("sets html[data-han] for the font stack, and clears it when the language needs none", () => {
    const doc = document.implementation.createHTMLDocument("");
    expect(syncHanVariant(doc, "ko-KR")).toBe("ko");
    expect(doc.documentElement.getAttribute("data-han")).toBe("ko");
    expect(syncHanVariant(doc, "ja")).toBe("ja");
    expect(doc.documentElement.getAttribute("data-han")).toBe("ja");
    expect(syncHanVariant(doc, "en-US")).toBeNull();
    expect(doc.documentElement.hasAttribute("data-han")).toBe(false);
    expect(syncHanVariant(null, "ja")).toBeNull();
  });

  it("loads on a page whose document is a thin stand-in without throwing", async () => {
    vi.resetModules();
    vi.stubGlobal("document", { documentElement: { classList: { toggle() {} }, style: {}, dataset: {} }, addEventListener() {} });
    try { await expect(import("./textFont")).resolves.toBeDefined(); } finally { vi.unstubAllGlobals(); }
  });
});
