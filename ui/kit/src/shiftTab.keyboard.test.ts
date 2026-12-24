// @vitest-environment happy-dom
// WebKitGTK names Shift+Tab "Unidentified": the kit gives it its name back before any other key listener of the window.
import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isUnnamedTab, nameShiftTab } from "@mini/types/shiftTab";

const heard: string[] = [];
window.addEventListener("keydown", (e) => { heard.push(e.key); }, true);
const press = (init: KeyboardEventInit & { keyCode?: number }, type = "keydown") => {
  const e = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
  if (init.keyCode !== undefined) Object.defineProperty(e, "keyCode", { value: init.keyCode });
  document.body.dispatchEvent(e);
  return e;
};

describe("Shift+Tab on Linux", () => {
  beforeEach(() => { heard.length = 0; });

  it("is left unnamed without the kit, and is Tab once the kit is loaded", async () => {
    const w = new EventTarget() as unknown as Window;
    let key = "";
    nameShiftTab(w);
    w.addEventListener("keydown", (e) => { key = e.key; }, true);
    w.dispatchEvent(new KeyboardEvent("keydown", { key: "Unidentified", code: "Tab", shiftKey: true }));
    expect(key).toBe("Tab"); // a listener added after it hears the name
    expect(press({ key: "Unidentified", code: "Tab", shiftKey: true }).key).toBe("Unidentified");
    await import("./index");
    expect(press({ key: "Unidentified", code: "Tab", shiftKey: true }).key).toBe("Tab");
    expect(press({ key: "ISO_Left_Tab", code: "Tab", shiftKey: true }).key).toBe("Tab");
    expect(press({ key: "Unidentified", code: "Tab", shiftKey: true }, "keyup").key).toBe("Tab");
  }, 60_000);

  it("leaves a real Tab, other keys and an input method alone, and installs once per window", () => {
    expect(isUnnamedTab({ key: "Tab", code: "Tab", shiftKey: true, isComposing: false, keyCode: 9 })).toBe(false);
    expect(isUnnamedTab({ key: "Unidentified", code: "KeyA", shiftKey: true, isComposing: false, keyCode: 65 })).toBe(false);
    expect(isUnnamedTab({ key: "Unidentified", code: "Tab", shiftKey: true, isComposing: true, keyCode: 9 })).toBe(false);
    expect(isUnnamedTab({ key: "Unidentified", code: "Tab", shiftKey: true, isComposing: false, keyCode: 229 })).toBe(false);
    let n = 0;
    const w = { addEventListener: () => { n++; } } as unknown as Window;
    nameShiftTab(w); nameShiftTab(w);
    expect(n).toBe(2); // keydown and keyup, once each
    expect(() => nameShiftTab(undefined)).not.toThrow();
  });

  it("is the kit's first import, and a bundler may not drop it", () => {
    const at = (p: string) => readFileSync(join(__dirname, p), "utf8");
    expect(at("index.ts").match(/^import "[^"]+"/m)?.[0]).toBe('import "./shiftTab"');
    expect((JSON.parse(at("../package.json")) as { sideEffects: string[] }).sideEffects).toContain("src/shiftTab.ts");
  });
});
