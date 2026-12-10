// @vitest-environment happy-dom
// Labs, Ask from where it asked, round thirty-four (core/askAnchor.ts): a card drawn after the gesture finds again, by its box and
// name, the control that was pressed as the request arrived (askEarly.ts), and looking without drawing leaves outlines alone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASK_ATTR, anchorLine, locateScript } from "./askAnchor";
import { runScript } from "./testScript";

/** What locateScript leaves as its value, as far as these tests read it. */
type Located = { kind: string; name?: string; box?: { x: number; y: number; w: number; h: number } };
const run = (script: string) => runScript<Located>(script);
const at = (el: Element, b: { x: number; y: number; w: number; h: number }) => {
  el.getBoundingClientRect = () => ({ left: b.x, top: b.y, width: b.w, height: b.h, right: b.x + b.w, bottom: b.y + b.h, x: b.x, y: b.y }) as DOMRect;
  return el;
};
const button = (text: string, b: { x: number; y: number; w: number; h: number }) => at(document.body.appendChild(Object.assign(document.createElement("button"), { textContent: text })), b);
/** What the page has at a point, top first (happy-dom does no layout). */
const stackAt = (els: Element[]) => { document.elementsFromPoint = vi.fn(() => els); };
const found = { box: { x: 100, y: 200, w: 120, h: 32 }, name: "Join with camera" };
const ORIGIN = "https://meet.example.com";

beforeEach(() => {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL("https://meet.example.com/room");
  document.body.innerHTML = "";
  Object.defineProperty(navigator, "userActivation", { value: { isActive: false }, configurable: true });
});
afterEach(() => { for (const n of document.querySelectorAll(`[${ASK_ATTR}]`)) n.remove(); Reflect.deleteProperty(document, "elementsFromPoint"); vi.restoreAllMocks(); });

describe("locateScript with `at`: the control found as the request arrived", () => {
  it("finds it again at its box by its name and outlines it, with no gesture now", () => {
    const b = button("Join  with camera", found.box);
    stackAt([b, document.body]);
    const r = run(locateScript(ORIGIN, "r2", { gesture: false, draw: true, at: found }));
    expect(r).toMatchObject({ kind: "element", name: "Join with camera", box: found.box });
    expect(document.querySelector(`[${ASK_ATTR}]`)?.getAttribute(ASK_ATTR)).toBe("r2");
  });

  it("a different control at that box now is not outlined; the one control with that name elsewhere is", () => {
    const other = button("Leave call", found.box);
    stackAt([other]);
    expect(run(locateScript(ORIGIN, "r2", { gesture: false, draw: true, at: found })).kind).toBe("none");
    expect(document.querySelector(`[${ASK_ATTR}]`)).toBeNull();
    const moved = button("Join with camera", { x: 400, y: 260, w: 120, h: 32 });
    const r = run(locateScript(ORIGIN, "r2", { gesture: false, draw: true, at: found }));
    expect(r).toMatchObject({ kind: "element", box: { x: 400, y: 260 } });
    expect(moved.isConnected).toBe(true);
  });

  it("two controls with that name elsewhere are ambiguous, and an off-screen one does not count", () => {
    stackAt([]);
    button("Join with camera", { x: 10, y: 10, w: 100, h: 20 });
    button("Join with camera", { x: 10, y: 60, w: 100, h: 20 });
    expect(run(locateScript(ORIGIN, "r2", { gesture: false, draw: true, at: found })).kind).toBe("none");
    document.body.innerHTML = "";
    button("Join with camera", { x: 10, y: 9000, w: 100, h: 20 });
    expect(run(locateScript(ORIGIN, "r2", { gesture: false, draw: true, at: found })).kind).toBe("none");
  });

  it("a name cut short on the card matches the start of the control's name", () => {
    const b = button("Share your screen with everyone in the meeting room right now please", found.box);
    stackAt([b]);
    const r = run(locateScript(ORIGIN, "r2", { gesture: false, draw: false, at: { box: found.box, name: "Share your screen with everyone in the meeting room…" } }));
    expect(r.kind).toBe("element");
  });

  it("another origin's request still looks only for its frame", () => {
    const b = button("Join with camera", found.box);
    stackAt([b]);
    expect(run(locateScript("https://ads.example.net", "r2", { gesture: false, draw: true, at: found })).kind).toBe("none");
  });

  it("looking without drawing leaves another request's outline up", () => {
    const b = button("Join with camera", found.box);
    (b as HTMLButtonElement).focus();
    Object.defineProperty(navigator, "userActivation", { value: { isActive: true }, configurable: true });
    run(locateScript(ORIGIN, "r1", { gesture: true, draw: true }));
    expect(run(locateScript(ORIGIN, "r2", { gesture: true, draw: false })).kind).toBe("element");
    expect(document.querySelector(`[${ASK_ATTR}]`)?.getAttribute(ASK_ATTR)).toBe("r1");
  });
});

describe("anchorLine for a control found as the request arrived but not on the page now", () => {
  const a = { kind: "element" as const, box: found.box, name: "Join with camera", vw: 1000, vh: 600 };
  it("names it and claims no outline", () => {
    expect(anchorLine(a, "the agent", false)).toBe("Asked right after the agent used “Join with camera”. It has moved or left the page since.");
    expect(anchorLine({ ...a, name: "" }, "you", false)).toBe("Asked right after you used a control that has moved or left the page since.");
    expect(anchorLine(a, "you")).toBe("Asked right after you used “Join with camera”, outlined on the page.");
  });
});
