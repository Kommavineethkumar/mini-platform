// @vitest-environment happy-dom
// The keys a person moved, in the app's frame: the app hears its own key when the new one is pressed, and nothing when the old one is.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppKeyMove } from "@mini/types/appKeyMoves";
import { APP_KEYS } from "@mini/types/appKeys";
import { installAppKeys, keyCodeOf, keyTyped, type AppKeysRuntime } from "../src/appKeys";

const press = (key: string, code: string, mods: Partial<Record<"ctrl" | "alt" | "shift" | "meta", true>> = {}) => ({ key, code, ctrl: false, alt: false, shift: false, meta: false, ...mods });
const saveToAltless: AppKeyMove = { from: press("Mod+E", "KeyE", { ctrl: true }), to: press("Mod+Shift+Y", "KeyY", { ctrl: true, shift: true }), was: "Mod+E", now: "Mod+Shift+Y" };

let rt: AppKeysRuntime;
let heard: string[];
const onKey = (e: KeyboardEvent) => { heard.push(`${e.ctrlKey ? "C-" : ""}${e.shiftKey ? "S-" : ""}${e.key}/${e.code}/${e.keyCode}`); if (e.ctrlKey) e.preventDefault(); };
function type(code: string, key: string, init: KeyboardEventInit = {}, on: EventTarget = document.body): KeyboardEvent {
  const e = new KeyboardEvent("keydown", { code, key, bubbles: true, cancelable: true, composed: true, ...init });
  Object.defineProperty(e, "isTrusted", { value: true });
  on.dispatchEvent(e);
  return e;
}

beforeEach(() => { heard = []; rt = installAppKeys(document); window.addEventListener("keydown", onKey, true); });
afterEach(() => { rt.stop(); window.removeEventListener("keydown", onKey, true); document.body.innerHTML = ""; });

describe("an app's keys as the person has them", () => {
  it("leaves every press alone until one is moved", () => {
    type("KeyE", "e", { ctrlKey: true });
    expect(heard).toEqual(["C-e/KeyE/0"]);
  });

  it("turns the new key into the app's own, on the same element, and stops the old one", () => {
    rt.set([saveToAltless]);
    const box = document.body.appendChild(document.createElement("textarea"));
    let at: EventTarget | null = null;
    box.addEventListener("keydown", (e) => { at = e.target; });
    const made = type("KeyY", "Y", { ctrlKey: true, shiftKey: true }, box);
    expect(heard).toEqual(["C-e/KeyE/69"]);
    expect(at).toBe(box);
    expect(made.defaultPrevented).toBe(true);
    heard = [];
    expect(type("KeyE", "e", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(heard).toEqual([]);
  });

  it("trades two keys without going round in circles", () => {
    const j = press("J", "KeyJ"), k = press("K", "KeyK");
    rt.set([{ from: j, to: k, was: "J", now: "K" }, { from: k, to: j, was: "K", now: "J" }]);
    type("KeyK", "k"); type("KeyJ", "j");
    expect(heard).toEqual(["j/KeyJ/74", "k/KeyK/75"]);
  });

  it("lets a letter be typed in a field, and stops it elsewhere", () => {
    rt.set([{ from: press("C", "KeyC"), to: null, was: "C", now: null }]);
    const box = document.body.appendChild(document.createElement("input"));
    type("KeyC", "c", {}, box);
    expect(heard).toEqual(["c/KeyC/0"]);
    type("KeyC", "c");
    expect(heard).toHaveLength(1);
  });

  it("ignores presses a script makes, and goes back when the list is empty", () => {
    rt.set([saveToAltless]);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyE", key: "e", ctrlKey: true, bubbles: true }));
    expect(heard).toHaveLength(1);
    rt.set([]);
    type("KeyE", "e", { ctrlKey: true });
    expect(heard).toHaveLength(2);
    expect("__miniMovedKeys" in window).toBe(false);
  });

  it("says what a key types", () => {
    expect(keyTyped({ code: "BracketRight", shift: true })).toBe("}");
    expect(keyTyped({ code: "Digit1", shift: true })).toBe("!");
    expect(keyTyped({ code: "ArrowUp", shift: true })).toBe("ArrowUp");
    expect([keyCodeOf("KeyA"), keyCodeOf("F2"), keyCodeOf("Slash"), keyCodeOf("Digit0")]).toEqual([65, 113, 191, 48]);
  });
});

describe("the table of the apps' keys", () => {
  it("names each key once in an app", () => {
    for (const [app, rows] of Object.entries(APP_KEYS)) {
      expect(new Set(rows.map((r) => r.id)).size, app).toBe(rows.length);
      for (const mac of [false, true]) {
        const keys = rows.map((r) => (((mac && r.mac) || r.key)));
        expect(keys.filter((k, i) => keys.indexOf(k) !== i), `${app} ${mac ? "mac" : "other"}`).toEqual([]);
      }
    }
  });
});
