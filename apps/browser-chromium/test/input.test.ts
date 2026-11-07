import { describe, expect, it } from "vitest";
import { keyParams, modifiers, mouseParams, toPage, toUrl, wheelParams } from "../src/input";

const none = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };

describe("input mapping", () => {
  it("encodes modifiers as CDP bits", () => {
    expect(modifiers(none)).toBe(0);
    expect(modifiers({ altKey: true, ctrlKey: true, metaKey: true, shiftKey: true })).toBe(15);
    expect(modifiers({ ...none, shiftKey: true })).toBe(8);
  });
  it("maps clicks and moves", () => {
    const down = mouseParams("mousePressed", { ...none, button: 0, buttons: 1, detail: 2 }, { x: 10.4, y: 20.6 });
    expect(down).toMatchObject({ type: "mousePressed", x: 10, y: 21, button: "left", clickCount: 2 });
    const move = mouseParams("mouseMoved", { ...none, button: 0, buttons: 2, detail: 0 }, { x: 1, y: 1 });
    expect(move).toMatchObject({ button: "right", clickCount: 0 });
  });
  it("scales wheel lines to pixels", () => {
    expect(wheelParams({ ...none, deltaX: 0, deltaY: 3, deltaMode: 1 }, { x: 0, y: 0 })).toMatchObject({ type: "mouseWheel", deltaY: 120 });
  });
  it("converts canvas coordinates to page pixels", () => {
    expect(toPage(110, 70, { left: 10, top: 20, width: 400, height: 300 }, { width: 800, height: 600 })).toEqual({ x: 200, y: 100 });
  });
  it("types printable keys, sends shortcuts raw, Enter submits", () => {
    expect(keyParams("down", { ...none, key: "a", code: "KeyA", keyCode: 65 })).toMatchObject({ type: "keyDown", text: "a", windowsVirtualKeyCode: 65 });
    expect(keyParams("down", { ...none, ctrlKey: true, key: "a", code: "KeyA", keyCode: 65 })).toMatchObject({ type: "rawKeyDown", modifiers: 2 });
    expect(keyParams("down", { ...none, key: "Enter", code: "Enter", keyCode: 0 })).toMatchObject({ type: "keyDown", text: "\r", windowsVirtualKeyCode: 13 });
    expect(keyParams("down", { ...none, key: "ArrowLeft", code: "ArrowLeft", keyCode: 0 })).toMatchObject({ type: "rawKeyDown", windowsVirtualKeyCode: 37 });
    expect(keyParams("up", { ...none, key: "a", code: "KeyA", keyCode: 65 })).toMatchObject({ type: "keyUp" });
  });
  it("turns address bar input into URLs", () => {
    expect(toUrl("example.com")).toBe("https://example.com");
    expect(toUrl("127.0.0.1:8080/x")).toBe("http://127.0.0.1:8080/x");
    expect(toUrl("http://a.b")).toBe("http://a.b");
    expect(toUrl("mini browser engines")).toMatch(/^https:\/\/duckduckgo\.com\/\?q=mini%20browser%20engines$/);
    expect(toUrl("  ")).toBe("about:blank");
  });
});

import { keyInput, mouseInput, wheelInput } from "../src/input";

describe("host.webview input events", () => {
  it("builds mouse, wheel and key events in the host's shape", () => {
    const m = mouseInput("down", { ...none, button: 0, buttons: 1, detail: 2 }, { x: 10.6, y: 4 });
    expect(m).toEqual({ type: "mouse", action: "down", x: 11, y: 4, button: "left", buttons: 1, clickCount: 2, modifiers: 0 });
    const w = wheelInput({ ...none, deltaX: 0, deltaY: 3, deltaMode: 1 }, { x: 1, y: 2 });
    expect(w).toMatchObject({ type: "wheel", deltaY: 120 });
    const k = keyInput("down", { ...none, key: "Enter", code: "Enter", keyCode: 0 });
    expect(k).toMatchObject({ type: "key", action: "down", keyCode: 13 });
  });
});
