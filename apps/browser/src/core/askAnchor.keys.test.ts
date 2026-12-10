// @vitest-environment happy-dom
// Labs, Ask from where it asked, round thirty-seven (core/askAnchor.ts ASK_HELD_KEYS): while a request waits on the person's own
// tab, their keys wait too, except on what asked; Tab, a modifier alone and Ctrl or Cmd shortcuts go through. Run in a real DOM.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ASK_ATTR, ASK_HELD_KEYS, ASK_HELD_LINE, ASK_PASSED_KEYS, clearScript, locateScript, markScript } from "./askAnchor";
import { runScript } from "./testScript";

const run = (script: string) => runScript(script);
const at = (el: Element, b: { x: number; y: number; w: number; h: number }) => {
  el.getBoundingClientRect = () => ({ left: b.x, top: b.y, width: b.w, height: b.h, right: b.x + b.w, bottom: b.y + b.h, x: b.x, y: b.y }) as DOMRect;
  return el;
};
/** A key event the person made (happy-dom marks dispatched events untrusted; the page's own events stay that way). */
const trusted = <E extends Event>(e: E): E => { Object.defineProperty(e, "isTrusted", { value: true }); return e; };
const key = (type: string, k: string, mods: KeyboardEventInit = {}) => trusted(new KeyboardEvent(type, { key: k, bubbles: true, composed: true, cancelable: true, ...mods }));

let animate: ReturnType<typeof vi.fn>;
let field: HTMLInputElement;
let button: HTMLButtonElement;
let seen: string[];
let off: AbortController;

beforeEach(() => {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL("https://meet.example.com/room");
  document.body.innerHTML = "";
  Object.defineProperty(window, "innerWidth", { value: 1000, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: 600, configurable: true });
  animate = vi.fn();
  (HTMLElement.prototype as { animate?: unknown }).animate = animate;
  field = document.body.appendChild(Object.assign(document.createElement("input"), { type: "text" }));
  at(field, { x: 10, y: 10, w: 200, h: 24 });
  button = at(document.body.appendChild(Object.assign(document.createElement("button"), { textContent: "Join with camera" })), { x: 100, y: 200, w: 120, h: 32 }) as HTMLButtonElement;
  button.focus();
  seen = [];
  off = new AbortController();
  for (const t of ASK_HELD_KEYS) document.addEventListener(t, (e) => seen.push(`${t}${(e as KeyboardEvent).key ? `:${(e as KeyboardEvent).key}` : ""}`), { signal: off.signal });
});
afterEach(() => {
  off.abort();
  for (const n of document.querySelectorAll(`[${ASK_ATTR}]`)) n.remove();
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
  vi.restoreAllMocks();
});

const hold = (id = "r1", opts: { hold?: boolean } = { hold: true }) => run(locateScript("https://meet.example.com", id, { gesture: true, draw: true, ...opts }));

describe("round thirty-seven: the keys wait with the page", () => {
  it("a key typed into the page while the request waits goes no further and pulses the outline once", () => {
    expect(hold()).toMatchObject({ kind: "element", held: true });
    const down = key("keydown", "a");
    field.dispatchEvent(down);
    field.dispatchEvent(key("keypress", "a"));
    field.dispatchEvent(key("keyup", "a"));
    expect(seen).toEqual([]);
    expect(down.defaultPrevented).toBe(true);
    expect(animate).toHaveBeenCalledTimes(1);
    // A key held down repeats without pulsing again.
    field.dispatchEvent(key("keydown", "a", { repeat: true }));
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it("text put in by paste, cut or an input method's insertion waits too", () => {
    hold();
    const paste = trusted(new Event("paste", { bubbles: true, composed: true, cancelable: true }));
    field.dispatchEvent(paste);
    field.dispatchEvent(trusted(new Event("cut", { bubbles: true, composed: true, cancelable: true })));
    const ins = trusted(new InputEvent("beforeinput", { bubbles: true, composed: true, cancelable: true, inputType: "insertText", data: "x" }));
    field.dispatchEvent(ins);
    expect(seen).toEqual([]);
    expect(paste.defaultPrevented).toBe(true);
    expect(ins.defaultPrevented).toBe(true);
  });

  it("what asked still takes Enter and Space from the keyboard", () => {
    hold();
    const enter = key("keydown", "Enter");
    button.dispatchEvent(enter);
    button.dispatchEvent(key("keydown", " "));
    expect(seen).toEqual(["keydown:Enter", "keydown: "]);
    expect(enter.defaultPrevented).toBe(false);
    expect(animate).not.toHaveBeenCalled();
  });

  it("Tab, a modifier alone and Ctrl or Cmd shortcuts go through, so the person is never trapped; Ctrl+Enter waits", () => {
    hold();
    field.dispatchEvent(key("keydown", "Tab"));
    field.dispatchEvent(key("keydown", "Tab", { shiftKey: true }));
    field.dispatchEvent(key("keydown", "Shift", { shiftKey: true }));
    field.dispatchEvent(key("keydown", "Meta", { metaKey: true }));
    field.dispatchEvent(key("keydown", "w", { metaKey: true }));
    field.dispatchEvent(key("keydown", "c", { ctrlKey: true }));
    expect(seen).toEqual(["keydown:Tab", "keydown:Tab", "keydown:Shift", "keydown:Meta", "keydown:w", "keydown:c"]);
    seen.length = 0;
    // A send shortcut in the page, and AltGr's Ctrl+Alt typing, wait like any other key.
    field.dispatchEvent(key("keydown", "Enter", { ctrlKey: true }));
    field.dispatchEvent(key("keydown", "@", { ctrlKey: true, altKey: true }));
    expect(seen).toEqual([]);
    expect(ASK_PASSED_KEYS).toContain("Tab");
    expect(ASK_PASSED_KEYS).not.toContain("Enter");
  });

  it("keys the page makes itself are never held", () => {
    hold();
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true }));
    expect(seen).toEqual(["keydown:a"]);
  });

  it("the keys go with the outline: cleared, turned into a yes's mark, or never held at all", () => {
    hold("r1");
    run(clearScript("r1"));
    field.dispatchEvent(key("keydown", "a"));
    hold("r2");
    expect(run(markScript("r2", ["camera"], { once: true }))).toBe(true);
    field.dispatchEvent(key("keydown", "b"));
    // No hold asked for (a tab an agent run drives): keys reach the page.
    hold("r3", {});
    field.dispatchEvent(key("keydown", "c"));
    expect(seen).toEqual(["keydown:a", "keydown:b", "keydown:c"]);
    expect(animate).not.toHaveBeenCalled();
  });

  it("the card says typing waits too", () => {
    expect(ASK_HELD_LINE).toBe("The rest of the page waits for your answer, typing included. It still scrolls.");
  });

  it("the engine's page layer holds the same keys and lets the same keys through", () => {
    const agent = readFileSync(join(__dirname, "..", "..", "..", "..", "assets", "automation", "page-agent.js"), "utf8");
    expect(agent).toContain(`var ASK_HELD_KEYS = [${ASK_HELD_KEYS.map((e) => `'${e}'`).join(", ")}];`);
    expect(agent).toContain(`var ASK_PASSED_KEYS = [${ASK_PASSED_KEYS.map((e) => `'${e}'`).join(", ")}];`);
  });
});
