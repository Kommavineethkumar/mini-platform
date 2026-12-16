// @vitest-environment happy-dom
// Text font: the default, the system font and the installed families; how a choice reaches <html> and localStorage, and
// a choice made in another window of the same profile.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyTextFont, DEFAULT_STACK, documentLangOf, fontInstalled, fontOptions, fontStackOf, getTextFont, onTextFont, readFont, setTextFont, syncDocumentLang, systemFontName, WEB_FONT_STACK } from "./textFont";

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
    expect(cjkOf(":root:lang(ja)")).toMatch(/^"Hiragino Sans"/);
    expect(cjkOf(":root:lang(ko)")).toMatch(/^"Apple SD Gothic Neo"/);
    expect(cjkOf(":root:lang(zh-Hant)")).toMatch(/^"PingFang TC"/);
    expect(cjkOf(":root:lang(zh-HK)")).toMatch(/^"PingFang HK"/);
  });

  it("keeps the CJK tail when a chosen family is written on <html>", () => {
    setTextFont("Inter");
    expect(sans()).toMatch(/var\(--cjk\), sans-serif$/);
  });

  it("takes the page language from the browser's, as a well-formed tag", () => {
    expect(documentLangOf("zh-CN")).toBe("zh-CN");
    expect(documentLangOf("ja")).toBe("ja");
    expect(documentLangOf("zh-hant-tw")).toBe("zh-Hant-TW");
    expect(documentLangOf("not a language")).toBeNull();
    // Mini's words are English: another language would only mislabel them for a screen reader and the spell checker.
    expect(documentLangOf("de-DE")).toBeNull();
    expect(documentLangOf("en-US")).toBeNull();
    expect(documentLangOf("")).toBeNull();
    expect(documentLangOf(undefined)).toBeNull();
  });

  it("sets <html lang> from the browser's language in place of the default English", () => {
    const doc = document.implementation.createHTMLDocument("");
    doc.documentElement.setAttribute("lang", "en");
    expect(syncDocumentLang(doc, "ko-KR")).toBe("ko-KR");
    expect(doc.documentElement.getAttribute("lang")).toBe("ko-KR");
  });

  it("fills in a missing lang, and leaves another language a page chose for itself", () => {
    const bare = document.implementation.createHTMLDocument("");
    bare.documentElement.removeAttribute("lang");
    expect(syncDocumentLang(bare, "ja-JP")).toBe("ja-JP");
    const chosen = document.implementation.createHTMLDocument("");
    chosen.documentElement.setAttribute("lang", "fr");
    expect(syncDocumentLang(chosen, "ja-JP")).toBe("fr");
    const german = document.implementation.createHTMLDocument("");
    german.documentElement.setAttribute("lang", "en");
    expect(syncDocumentLang(german, "de-DE")).toBe("en");
  });

  it("keeps lang as it is when the browser gives no usable language or there is no document", () => {
    const doc = document.implementation.createHTMLDocument("");
    doc.documentElement.setAttribute("lang", "en");
    expect(syncDocumentLang(doc, "")).toBe("en");
    expect(syncDocumentLang(doc, null)).toBe("en");
    expect(syncDocumentLang(null, "ja")).toBeNull();
  });
});
