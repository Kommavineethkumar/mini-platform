// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { installWindowsMouse, stripScroll } from "./windowsMouse";

let off = () => {};
afterEach(() => { off(); off = () => {}; document.body.innerHTML = ""; });

const strip = () => {
  document.body.innerHTML = '<div role="tablist"><div role="tab"><button>a.ts</button></div></div><p>text</p>';
  const el = document.querySelector<HTMLElement>('[role="tablist"]')!;
  Object.defineProperties(el, { scrollWidth: { value: 900 }, clientWidth: { value: 300 }, scrollHeight: { value: 30 }, clientHeight: { value: 30 } });
  return el;
};
const press = (el: Element, button: number) => { const e = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button }); el.dispatchEvent(e); return e.defaultPrevented; };

describe("Windows mouse habits", () => {
  it("keeps the autoscroll cursor away from a middle press on a tab, and only there", () => {
    strip();
    off = installWindowsMouse(document, "windows");
    expect(press(document.querySelector("button")!, 1)).toBe(true);
    expect(press(document.querySelector("button")!, 0)).toBe(false);
    expect(press(document.querySelector("p")!, 1)).toBe(false);
  });

  it("turns the wheel into a sideways move over a full tab strip", () => {
    const el = strip();
    off = installWindowsMouse(document, "windows");
    document.querySelector("button")!.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 100 }));
    expect(el.scrollLeft).toBe(100);
  });

  it("does nothing on a Mac or on Linux", () => {
    const el = strip();
    for (const p of ["mac", "linux"] as const) {
      off = installWindowsMouse(document, p);
      expect(press(document.querySelector("button")!, 1)).toBe(false);
      document.querySelector("button")!.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 100 }));
      expect(el.scrollLeft).toBe(0);
    }
  });

  it("leaves zoom, a sideways wheel and a strip that fits alone", () => {
    const full = { scrollWidth: 900, clientWidth: 300, scrollHeight: 30, clientHeight: 30 };
    const turn = { deltaX: 0, deltaY: 100, deltaMode: 0, ctrlKey: false, metaKey: false };
    expect(stripScroll(turn, full)).toBe(100);
    expect(stripScroll({ ...turn, deltaY: 3, deltaMode: 1 }, full)).toBe(96);
    expect(stripScroll({ ...turn, ctrlKey: true }, full)).toBe(0);
    expect(stripScroll({ ...turn, deltaX: 40 }, full)).toBe(0);
    expect(stripScroll(turn, { ...full, scrollWidth: 300 })).toBe(0);
    expect(stripScroll(turn, { ...full, scrollHeight: 400 })).toBe(0);
  });
});
