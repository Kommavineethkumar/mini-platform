// @vitest-environment happy-dom
// Labs, Ask from where it asked, round thirty-one (core/askBeforeMark.ts): the mark a lasting answer leaves on the button that
// asked, run here in a real DOM; and the pure rules for what it shows and how long it holds.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASK_MARK_ATTR, clearMarkScript } from "./askAnchor";
import { beforeMarkDrawn, beforeMarkHolds, beforeMarkId, beforeMarkPerms, beforeMarkScript } from "./askBeforeMark";
import { runScript } from "./testScript";

const run = (script: string): unknown => runScript(script);
const at = (el: Element, b: { x: number; y: number; w: number; h: number }) => {
  el.getBoundingClientRect = () => ({ left: b.x, top: b.y, width: b.w, height: b.h, right: b.x + b.w, bottom: b.y + b.h, x: b.x, y: b.y }) as DOMRect;
  return el;
};
const setActivation = (v: { isActive: boolean } | undefined) => Object.defineProperty(navigator, "userActivation", { value: v, configurable: true });
const join = () => at(document.body.appendChild(Object.assign(document.createElement("button"), { textContent: "Join with camera" })), { x: 100, y: 200, w: 120, h: 32 }) as HTMLButtonElement;
const marks = () => [...document.querySelectorAll(`[${ASK_MARK_ATTR}]`)] as HTMLElement[];
const ME = "https://meet.example.com";

beforeEach(() => {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL("https://meet.example.com/room");
  document.body.innerHTML = "";
  setActivation(undefined);
});
afterEach(() => { for (const n of marks()) n.remove(); vi.restoreAllMocks(); });

describe("beforeMarkScript, in the page", () => {
  it("marks the button just used when a lasting yes settled its request, under its own id, ignoring the pointer", () => {
    join().focus();
    expect(beforeMarkDrawn(run(beforeMarkScript({ requestId: "r1", origin: ME, perms: ["camera"], decision: "allow" })))).toBe(true);
    const [m] = marks();
    expect(m?.getAttribute(ASK_MARK_ATTR)).toBe(beforeMarkId("r1"));
    expect(m?.getAttribute(ASK_MARK_ATTR)).toBe("before:r1");
    expect(m?.getAttribute("aria-hidden")).toBe("true");
    expect(m?.style.pointerEvents).toBe("none");
    // The Browser clears it by its id; a yes's mark of the request id is another mark.
    expect(run(clearMarkScript("r1"))).toBe(0);
    expect(run(clearMarkScript("before:r1"))).toBe(1);
  });

  it("draws the same mark again under the same id rather than a second one", () => {
    join().focus();
    run(beforeMarkScript({ requestId: "r1", origin: ME, perms: ["camera"], decision: "allow" }));
    run(beforeMarkScript({ requestId: "r1", origin: ME, perms: ["camera"], decision: "allow" }));
    expect(marks()).toHaveLength(1);
  });

  it("goes when the page navigates, same-document moves included, and when the page goes", () => {
    join().focus();
    run(beforeMarkScript({ requestId: "r1", origin: ME, perms: ["camera"], decision: "allow" }));
    window.dispatchEvent(new Event("hashchange"));
    expect(marks()).toHaveLength(0);
    join().focus();
    run(beforeMarkScript({ requestId: "r2", origin: ME, perms: ["camera"], decision: "deny" }));
    window.dispatchEvent(new Event("pagehide"));
    expect(marks()).toHaveLength(0);
  });

  it("draws nothing for another origin than the page's, with no recent gesture, or with nothing used", () => {
    join().focus();
    expect(beforeMarkDrawn(run(beforeMarkScript({ requestId: "r1", origin: "https://ads.example.net", perms: ["camera"], decision: "allow" })))).toBe(false);
    setActivation({ isActive: false });
    expect(beforeMarkDrawn(run(beforeMarkScript({ requestId: "r2", origin: ME, perms: ["camera"], decision: "allow" })))).toBe(false);
    setActivation({ isActive: true });
    (document.activeElement as HTMLElement | null)?.blur();
    vi.spyOn(document, "querySelectorAll").mockImplementation(((sel: string) => (sel === ":hover" ? [] : Document.prototype.querySelectorAll.call(document, sel))) as unknown as typeof document.querySelectorAll);
    expect(beforeMarkDrawn(run(beforeMarkScript({ requestId: "r3", origin: ME, perms: ["camera"], decision: "allow" })))).toBe(false);
    expect(marks()).toHaveLength(0);
  });

  it("with the engine's box, marks the control found at that spot only when its box matches", () => {
    const b = join();
    document.elementFromPoint = vi.fn(() => b);
    expect(beforeMarkDrawn(run(beforeMarkScript({ requestId: "r1", origin: ME, perms: ["camera"], decision: "allow", at: { x: 101, y: 199, w: 120, h: 33 } })))).toBe(true);
    expect(document.elementFromPoint).toHaveBeenCalledWith(161, 215.5);
    // Something else sits there now (moved, or another control): no mark, and no guess either.
    b.focus();
    expect(beforeMarkDrawn(run(beforeMarkScript({ requestId: "r2", origin: ME, perms: ["camera"], decision: "allow", at: { x: 400, y: 200, w: 120, h: 32 } })))).toBe(false);
    document.elementFromPoint = vi.fn(() => null);
    expect(beforeMarkDrawn(run(beforeMarkScript({ requestId: "r3", origin: ME, perms: ["camera"], decision: "allow", at: { x: 100, y: 200, w: 120, h: 32 } })))).toBe(false);
    expect(marks()).toHaveLength(1);
    delete (document as Partial<Document>).elementFromPoint;
  });

  it("not allowed as before: the chip is grey and each glyph is struck through", () => {
    const roots: ShadowRoot[] = [];
    const own = Element.prototype.attachShadow;
    vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init: ShadowRootInit) { const r = own.call(this, { ...init, mode: "open" }); roots.push(r); return r; });
    join().focus();
    run(beforeMarkScript({ requestId: "r1", origin: ME, perms: ["camera", "microphone"], decision: "deny" }));
    const chip = roots[0]?.firstElementChild as HTMLElement;
    expect(chip.hasAttribute("data-no")).toBe(true);
    const svgs = [...chip.querySelectorAll("svg")];
    expect(svgs).toHaveLength(2);
    for (const svg of svgs) expect([...svg.querySelectorAll("path")].map((x) => x.getAttribute("d"))).toContain("M2.6 13.4L13.4 2.6");
    for (const n of marks()) n.remove();
    join().focus();
    run(beforeMarkScript({ requestId: "r2", origin: ME, perms: ["camera"], decision: "allow" }));
    const yes = roots[1]?.firstElementChild as HTMLElement;
    expect(yes.hasAttribute("data-no")).toBe(false);
    expect(yes.querySelectorAll("path")).toHaveLength(1);
  });

  it("round fifty-seven: given glyphs and quiet, the chip is grey with those glyphs and no strike", () => {
    const roots: ShadowRoot[] = [];
    const own = Element.prototype.attachShadow;
    vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init: ShadowRootInit) { const r = own.call(this, { ...init, mode: "open" }); roots.push(r); return r; });
    const b = join();
    const G = "M9.2 2.4h4.4v4.4M13.6 2.4L8 8";
    document.elementFromPoint = vi.fn(() => b);
    expect(beforeMarkDrawn(run(beforeMarkScript({ requestId: "popup:t2", origin: ME, perms: [], decision: "allow", glyphs: [G], quiet: true, at: { x: 100, y: 200, w: 120, h: 32 } })))).toBe(true);
    expect(marks()[0]?.getAttribute(ASK_MARK_ATTR)).toBe("before:popup:t2");
    const chip = roots[roots.length - 1]?.firstElementChild as HTMLElement;
    expect(chip.hasAttribute("data-no")).toBe(false);
    expect(chip.style.cssText).toContain("92, 96, 108");
    expect([...chip.querySelectorAll("path")].map((x) => x.getAttribute("d"))).toEqual([G]);
    delete (document as Partial<Document>).elementFromPoint;
  });

  it("a malformed engine box is ignored, and at most three glyphs are drawn", () => {
    const s = beforeMarkScript({ requestId: "r1", origin: ME, perms: ["camera", "microphone", "geolocation", "notifications"], decision: "allow", at: { x: Number.NaN, y: 0, w: 1, h: 1 } });
    expect(s).toContain("AT=null");
    const paths = JSON.parse(/PATHS=(\[[^\]]*\])/.exec(s)?.[1] ?? "[]");
    expect(paths).toHaveLength(3);
  });
});

describe("what the mark shows and how long it holds", () => {
  it("shows every permission of an allowed request, only the blocked ones of a refused request", () => {
    expect(beforeMarkPerms(["camera", "microphone"], "allow", { camera: "allow", microphone: "allow" })).toEqual(["camera", "microphone"]);
    expect(beforeMarkPerms(["camera", "microphone"], "deny", { camera: "allow", microphone: "deny" })).toEqual(["microphone"]);
    expect(beforeMarkPerms(["camera"], "deny", undefined)).toEqual([]);
  });

  it("holds while every permission it shows keeps the same lasting answer", () => {
    const m = { perms: ["camera", "microphone"], decision: "allow" as const };
    expect(beforeMarkHolds(m, { camera: "allow", microphone: "allow" })).toBe(true);
    expect(beforeMarkHolds(m, { camera: "allow" })).toBe(false); // Ask again for the microphone
    expect(beforeMarkHolds(m, { camera: "allow", microphone: "deny" })).toBe(false); // the other answer given since
    expect(beforeMarkHolds(m, undefined)).toBe(false); // Forget this site
    expect(beforeMarkHolds({ perms: [], decision: "deny" }, {})).toBe(false);
  });

  it("reads only a drawn answer as drawn", () => {
    expect(beforeMarkDrawn({ drawn: true })).toBe(true);
    expect(beforeMarkDrawn({ drawn: "yes" })).toBe(false);
    expect(beforeMarkDrawn(null)).toBe(false);
    expect(beforeMarkDrawn(true)).toBe(false);
  });
});
