import { describe, expect, it } from "vitest";
import { keyParams, toPage, toUrl, wheelParams } from "../src/input";

const none = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };

describe("toUrl edge cases", () => {
  it("falls back to about:blank for blank input", () => {
    expect(toUrl("")).toBe("about:blank");
    expect(toUrl("   \t ")).toBe("about:blank");
  });
  it("keeps explicit schemes untouched, case-insensitively", () => {
    expect(toUrl("HTTPS://Example.com/A")).toBe("HTTPS://Example.com/A");
    expect(toUrl("chrome://settings")).toBe("chrome://settings");
  });
  it("sends text with spaces to search, encoded", () => {
    expect(toUrl("a b&c")).toBe(`https://duckduckgo.com/?q=${encodeURIComponent("a b&c")}`);
  });
  it("treats a dotted word as a host but a bare word as a search", () => {
    expect(toUrl("example.com")).toBe("https://example.com");
    expect(toUrl("localhostt")).toContain("duckduckgo.com/?q=");
  });
});

describe("toPage edge cases", () => {
  it("scales by viewport/rect and applies the rect offset", () => {
    const rect = { left: 100, top: 50, width: 200, height: 100 };
    expect(toPage(200, 100, rect, { width: 400, height: 400 })).toEqual({ x: 200, y: 200 });
  });
});

describe("wheelParams and keyParams edge cases", () => {
  it("never reports a printable text for ctrl/meta shortcuts", () => {
    const p = keyParams("down", { ...none, ctrlKey: true, key: "a", code: "KeyA", keyCode: 65, repeat: false });
    expect(p.type).not.toBe("keyDown");
    expect(p.text).toBeUndefined();
  });
  it("flags repeats as autoRepeat", () => {
    expect(keyParams("down", { ...none, key: "ArrowLeft", code: "ArrowLeft", keyCode: 37, repeat: true })).toMatchObject({ autoRepeat: true });
  });
  it("gives wheel events the mouseWheel type", () => {
    expect(wheelParams({ ...none, deltaX: 1, deltaY: 2, deltaMode: 0 }, { x: 3, y: 4 })).toMatchObject({ type: "mouseWheel", deltaX: 1, deltaY: 2 });
  });
});
