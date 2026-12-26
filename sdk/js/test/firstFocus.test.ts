// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installFirstFocus } from "../src/firstFocus";

// happy-dom gives focus whenever asked. WebKit does not in a frame nobody has pressed a key in: `refuse` stands in for that.
const proto = HTMLElement.prototype;
const native = proto.focus;
let refuse = true;
const engine = function (this: HTMLElement, o?: FocusOptions) { if (!refuse) native.call(this, o); };
let stop = () => {};

const field = () => { const el = document.createElement("input"); document.body.append(el); el.getClientRects = () => [{}] as unknown as DOMRectList; return el; };
/** The person's key press: the browser lifts its refusal before the page hears it. */
const press = (key: string, init: KeyboardEventInit = {}, trusted = true) => {
  if (trusted) refuse = false;
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  if (trusted) Object.defineProperty(e, "isTrusted", { value: true });
  document.body.dispatchEvent(e);
  return e;
};

beforeEach(() => { refuse = true; proto.focus = engine; stop = installFirstFocus(document); });
afterEach(() => { stop(); proto.focus = native; document.body.innerHTML = ""; });

describe("the first key in an app just opened", () => {
  it("reaches the field the app focused while the browser refused it", () => {
    const el = field();
    el.focus();
    expect(document.activeElement).toBe(document.body);
    const e = press("e");
    expect(document.activeElement).toBe(el);
    expect(e.defaultPrevented).toBe(false); // the browser goes on to type the character, now into the field
  });
  it("follows the last field asked for, and leaves one that has gone or is disabled alone", () => {
    const a = field(), b = field();
    a.focus(); b.focus();
    press("x");
    expect(document.activeElement).toBe(b);
    stop(); b.blur(); refuse = true; proto.focus = engine; stop = installFirstFocus(document);
    const gone = field();
    gone.focus(); gone.remove();
    press("x");
    expect(document.activeElement).toBe(document.body);
  });
  it("gives the field's own listener Enter and the arrows once, and keeps what it decided", () => {
    const el = field(), heard: string[] = [], page = vi.fn();
    el.addEventListener("keydown", (e) => { heard.push(e.key); e.preventDefault(); });
    document.addEventListener("keydown", page);
    el.focus();
    expect(press("ArrowUp").defaultPrevented).toBe(true);
    expect(heard).toEqual(["ArrowUp"]);
    expect(page).toHaveBeenCalledTimes(1);
    document.removeEventListener("keydown", page);
  });
  it("leaves Tab, a script's key and a press of the pointer alone", () => {
    const el = field();
    el.focus();
    press("a", {}, false);
    expect(document.activeElement).toBe(document.body);
    press("Tab");
    expect(document.activeElement).toBe(document.body);
    expect(proto.focus).toBe(engine);
    stop(); refuse = true; stop = installFirstFocus(document);
    el.focus();
    window.dispatchEvent(new Event("pointerdown"));
    press("a");
    expect(document.activeElement).toBe(document.body);
  });
  it("takes itself away at the first focus the browser allows", () => {
    refuse = false;
    expect(proto.focus).not.toBe(engine);
    field().focus();
    expect(proto.focus).toBe(engine);
  });
});
