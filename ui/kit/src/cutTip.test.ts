// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CUT_TIP, installCutTips, syncCutTip } from "./cutTip";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

let host: HTMLElement;
let stop: () => void;
/** happy-dom lays nothing out: give an element the widths a browser would measure. */
const size = (el: HTMLElement, scroll: number, client: number, scrollH = 20, clientH = 20) => {
  Object.defineProperty(el, "scrollWidth", { value: scroll, configurable: true });
  Object.defineProperty(el, "clientWidth", { value: client, configurable: true });
  Object.defineProperty(el, "scrollHeight", { value: scrollH, configurable: true });
  Object.defineProperty(el, "clientHeight", { value: clientH, configurable: true });
};
const name = (text: string) => { const s = document.createElement("span"); s.setAttribute(CUT_TIP, ""); s.textContent = text; host.append(s); return s; };
const over = (el: Element) => el.dispatchEvent(new Event("pointerover", { bubbles: true }));

beforeEach(() => { host = document.createElement("div"); document.body.append(host); stop = installCutTips(document); });
afterEach(() => { stop(); host.remove(); });

describe("tooltip only when cut", () => {
  it("gives a title with the whole text to a name that overflows its box", () => {
    const el = name("Quarterly Planning and Roadmap Review for the Entire Extended Leadership Team"); size(el, 300, 120);
    expect(el.title).toBe("");
    over(el);
    expect(el.title).toBe("Quarterly Planning and Roadmap Review for the Entire Extended Leadership Team");
  });
  it("leaves a name that fits without one, and takes a stale one off when the room has grown", () => {
    const el = name("Notes"); size(el, 40, 120);
    over(el);
    expect(el.hasAttribute("title")).toBe(false);
    el.title = "old long name"; over(el);
    expect(el.hasAttribute("title")).toBe(false);
  });
  it("counts a line clamp (taller inside than outside) as cut", () => {
    const el = name("A long subtitle that wraps onto three lines"); size(el, 100, 100, 60, 40);
    over(el);
    expect(el.title).toBe("A long subtitle that wraps onto three lines");
  });
  it("finds the marked element from one of its children, and on focus", () => {
    const el = name("x"); el.innerHTML = "<b>Pneumonoultramicroscopicsilicovolcanoconiosis</b>"; size(el, 300, 100);
    over(present(el.firstElementChild));
    expect(el.title).toBe("Pneumonoultramicroscopicsilicovolcanoconiosis");
    el.removeAttribute("title");
    present(el.firstElementChild).dispatchEvent(new Event("focusin", { bubbles: true }));
    expect(el.title).not.toBe("");
  });
  it("ignores elements that are not marked, and stops when told to", () => {
    const plain = document.createElement("span"); plain.textContent = "x".repeat(100); host.append(plain); size(plain, 500, 50);
    over(plain);
    expect(plain.hasAttribute("title")).toBe(false);
  });
  it("stops listening when told to (a document of its own, since the kit installs one on the page at import)", () => {
    const doc = document.implementation.createHTMLDocument("x");
    const off = installCutTips(doc);
    const el = doc.createElement("span"); el.setAttribute(CUT_TIP, ""); el.textContent = "y".repeat(100); doc.body.append(el); size(el, 500, 50);
    el.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(el.title).toBe("y".repeat(100));
    el.removeAttribute("title"); off();
    el.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(el.hasAttribute("title")).toBe(false);
  });
  it("syncCutTip never writes a title for an empty element", () => {
    const el = name("   "); size(el, 100, 10);
    syncCutTip(el);
    expect(el.hasAttribute("title")).toBe(false);
  });
});
