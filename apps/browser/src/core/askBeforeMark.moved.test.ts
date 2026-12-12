// @vitest-environment happy-dom
// Labs, Ask from where it asked, round sixty-eight (core/askBeforeMark.ts `name`): a chip drawn at the box the engine named found
// nothing when the control had moved since (the page scrolled while the card waited, or laid itself out again before the answer),
// so the person's own no, the agent's no, a lasting answer, a pop-up's opener and a download's button were left with the address
// mark only. Now the control is found again by the name it had: under the box's middle first, then as the one control on the page
// with that name, never a guess past that. Run here in a real DOM.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASK_MARK_ATTR } from "./askAnchor";
import { BEFORE_NAME_SCAN, beforeMarkDrawn, beforeMarkScript } from "./askBeforeMark";
import { runScript } from "./testScript";

const run = (script: string): unknown => runScript(script);
type Box = { x: number; y: number; w: number; h: number };
const at = <T extends Element>(el: T, b: Box): T => {
  el.getBoundingClientRect = () => ({ left: b.x, top: b.y, width: b.w, height: b.h, right: b.x + b.w, bottom: b.y + b.h, x: b.x, y: b.y }) as DOMRect;
  return el;
};
const button = (text: string, b: Box) => at(document.body.appendChild(Object.assign(document.createElement("button"), { textContent: text })), b);
const marks = () => [...document.querySelectorAll(`[${ASK_MARK_ATTR}]`)] as HTMLElement[];
// The chip's own root, opened for the test, to read where it was placed.
const openRoots = () => {
  const roots: ShadowRoot[] = [];
  const own = Element.prototype.attachShadow;
  vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init: ShadowRootInit) { const r = own.call(this, { ...init, mode: "open" }); roots.push(r); return r; });
  return () => (roots[roots.length - 1]?.firstElementChild as HTMLElement | null)?.style.transform ?? "";
};
const stackAt = (els: Element[]) => { document.elementsFromPoint = vi.fn(() => els); document.elementFromPoint = vi.fn(() => els[0] ?? null); };
const ME = "https://meet.example.com";
// Where the engine said the control was when the request arrived.
const THEN: Box = { x: 100, y: 200, w: 120, h: 32 };
const chip = (extra: Partial<Parameters<typeof beforeMarkScript>[0]> = {}) =>
  beforeMarkDrawn(run(beforeMarkScript({ requestId: "r1", origin: ME, perms: ["camera"], decision: "deny", at: THEN, ...extra })));

beforeEach(() => {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL("https://meet.example.com/room");
  document.body.innerHTML = "";
});
afterEach(() => {
  for (const n of marks()) n.remove();
  Reflect.deleteProperty(document, "elementsFromPoint");
  Reflect.deleteProperty(document, "elementFromPoint");
  vi.restoreAllMocks();
});

describe("a chip at the engine's box, when the control has moved since", () => {
  it("the page scrolled while the card waited: the one control on the page with that name keeps the chip", () => {
    const placed = openRoots();
    button("Join with camera", { x: 100, y: 40, w: 120, h: 32 });
    button("Find a room near me", THEN);
    stackAt([]);
    expect(chip({ name: "Join with camera" })).toBe(true);
    expect(marks()).toHaveLength(1);
    // On the top right corner of the control it found by name, not at the old box (a 16 by 15 chip, 4 px out and 5 px down).
    expect(placed()).toBe("translate(208px,30px)");
  });

  it("under the box's middle first, when the control there still has that name but changed size", () => {
    const placed = openRoots();
    button("Join with camera", { x: 600, y: 600, w: 120, h: 32 });
    const join = button("Join with camera", { x: 96, y: 198, w: 140, h: 36 });
    stackAt([join]);
    // Two controls on the page share the name, but the one under the box's middle is the one.
    expect(chip({ name: "Join with camera" })).toBe(true);
    expect(document.elementsFromPoint).toHaveBeenCalledWith(160, 216);
    expect(marks()).toHaveLength(1);
    expect(placed()).toBe("translate(224px,188px)");
  });

  it("names are matched loosely in case and spacing, and a cut name by its start", () => {
    button("  JOIN with\n camera ", { x: 10, y: 10, w: 120, h: 32 });
    stackAt([]);
    expect(chip({ name: "Join with camera" })).toBe(true);
    for (const n of marks()) n.remove();
    document.body.innerHTML = "";
    button("Join the design review with camera and microphone", { x: 10, y: 10, w: 300, h: 32 });
    expect(chip({ name: "Join the design review with…" })).toBe(true);
  });

  it("no guess: two controls with that name, another name, or a control that is not drawn get nothing", () => {
    button("Join with camera", { x: 10, y: 10, w: 120, h: 32 });
    button("Join with camera", { x: 10, y: 60, w: 120, h: 32 });
    stackAt([]);
    expect(chip({ name: "Join with camera" })).toBe(false);
    document.body.innerHTML = "";
    button("Leave call", { x: 10, y: 10, w: 120, h: 32 });
    expect(chip({ name: "Join with camera" })).toBe(false);
    document.body.innerHTML = "";
    button("Join with camera", { x: 10, y: 10, w: 0, h: 0 });
    expect(chip({ name: "Join with camera" })).toBe(false);
    // With no name, the box alone, as before.
    button("Join with camera", { x: 10, y: 60, w: 120, h: 32 });
    expect(chip()).toBe(false);
    expect(marks()).toHaveLength(0);
  });

  it("a page with more controls than it searches through is not searched", () => {
    for (let i = 0; i < BEFORE_NAME_SCAN; i++) document.body.appendChild(document.createElement("button"));
    button("Join with camera", { x: 10, y: 10, w: 120, h: 32 });
    stackAt([]);
    expect(chip({ name: "Join with camera" })).toBe(false);
  });

  it("another origin than the page's still gets nothing, and the name is only read beside the engine's box", () => {
    button("Join with camera", { x: 10, y: 10, w: 120, h: 32 });
    stackAt([]);
    expect(chip({ name: "Join with camera", origin: "https://ads.example.net" })).toBe(false);
    const s = beforeMarkScript({ requestId: "r2", origin: ME, perms: ["camera"], decision: "deny", name: "Join with camera" });
    expect(s).toContain('NAME=""');
    expect(beforeMarkScript({ requestId: "r3", origin: ME, perms: ["camera"], decision: "deny", at: THEN, name: " Join \n with camera " })).toContain('NAME="Join with camera"');
  });
});
