// @vitest-environment happy-dom
// Labs, Ask from where it asked, round fifty (core/askAnchor.ts markScript with `no`): Don't allow turns the outline into the same
// small chip a yes leaves, grey with each glyph struck through, run here in a real DOM. It goes with the page, like Allow once's.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASK_ATTR, ASK_MARK_ATTR, MARK_NO_CSS, MARK_STRIKE, locateScript, markGlyph, markScript } from "./askAnchor";
import { runScript } from "./testScript";

const run = (script: string): unknown => runScript(script);
const at = (el: Element, b: { x: number; y: number; w: number; h: number }) => {
  el.getBoundingClientRect = () => ({ left: b.x, top: b.y, width: b.w, height: b.h, right: b.x + b.w, bottom: b.y + b.h, x: b.x, y: b.y }) as DOMRect;
  return el;
};
const join = () => {
  const b = at(document.body.appendChild(Object.assign(document.createElement("button"), { textContent: "Join with camera" })), { x: 100, y: 200, w: 120, h: 32 });
  (b as HTMLButtonElement).focus();
  return b;
};

let roots: ShadowRoot[] = [];
beforeEach(() => {
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL("https://meet.example.com/room");
  document.body.innerHTML = "";
  roots = [];
  const own = HTMLElement.prototype.attachShadow;
  vi.spyOn(HTMLElement.prototype, "attachShadow").mockImplementation(function (this: HTMLElement, init: ShadowRootInit) { const r = own.call(this, init); roots.push(r); return r; });
});
afterEach(() => { document.querySelectorAll(`[${ASK_ATTR}],[${ASK_MARK_ATTR}]`).forEach((n) => { n.remove(); }); vi.restoreAllMocks(); });

describe("the chip Don't allow leaves on the button", () => {
  it("is the yes chip in grey, each glyph struck, and the outline goes", () => {
    join();
    run(locateScript("https://meet.example.com", "n1", { gesture: true, draw: true }));
    expect(run(markScript("n1", ["camera", "microphone"], { once: true, no: true }))).toBe(true);
    expect(document.querySelector(`[${ASK_ATTR}]`)).toBeNull();
    const host = document.querySelector(`[${ASK_MARK_ATTR}]`) as HTMLElement;
    expect(host.getAttribute(ASK_MARK_ATTR)).toBe("n1");
    expect(host.style.pointerEvents).toBe("none");
    const chip = roots[roots.length - 1]?.firstElementChild as HTMLElement;
    expect(chip.hasAttribute("data-no")).toBe(true);
    const paths = [...chip.querySelectorAll("path")].map((p) => p.getAttribute("d"));
    expect(paths).toEqual([`${markGlyph("camera")}${MARK_STRIKE}`, `${markGlyph("microphone")}${MARK_STRIKE}`]);
    // Goes with the page, same-document moves included.
    window.dispatchEvent(new Event("popstate"));
    expect(document.querySelector(`[${ASK_MARK_ATTR}]`)).toBeNull();
  });

  it("a yes's chip is unchanged: blue, no strike, no data-no", () => {
    const yes = markScript("y1", ["camera"], { once: true });
    expect(yes).not.toContain("NO=true");
    expect(yes).not.toContain(MARK_NO_CSS);
    expect(yes).not.toContain(MARK_STRIKE);
    expect(markScript("n1", ["camera"], { once: true, no: true })).toContain(MARK_NO_CSS);
  });
});
