// Picking several parts at once: what a click, a key and a right-click take, what is refused, and that nothing stays on the page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { treeOfAnswer } from "./pagePartTree";
import { PICKER_IDLE_MS, PICKER_OUTLINE, PICKER_SAY, PICKER_STOP, PICKER_WIDEN, parsePicker, partsPickerScript, pickerDropScript, pickerKeyScript } from "./partsPicker";

const run = (script: string): unknown => (0, eval)(script);
const say = (max = 4) => parsePicker(run(PICKER_SAY), max);
const at = (sel: string) => { document.elementFromPoint = () => document.querySelector(sel); };
const click = (sel: string) => { at(sel); window.dispatchEvent(new MouseEvent("mousemove", { clientX: 5, clientY: 5 })); const e = new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }); document.querySelector(sel)!.dispatchEvent(e); return e; };
const key = (k: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key: k, cancelable: true }));
const start = (o: { max?: number; at?: { x: number; y: number }; one?: boolean; deep?: boolean } = {}) => run(partsPickerScript({ max: 4, tip: "tip", ...o }));

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = `<main id="m"><section id="s"><b id="score">241/4</b><i id="overs">38.2 overs</i></section><p id="p">Text</p><input id="q" value="my words"><div id="none"></div><img id="pic"></main>`;
});
afterEach(() => { run(PICKER_STOP); vi.useRealTimers(); });

describe("picking parts", () => {
  it("takes what is clicked, in order, and keeps the click from the page", () => {
    const pressed = vi.fn(); document.querySelector("#score")!.addEventListener("click", pressed);
    expect(start()).toBe(true);
    expect(click("#score").defaultPrevented).toBe(true); click("#p");
    expect(say()).toEqual({ parts: [{ path: "#score", says: "241/4" }, { path: "#p", says: "Text" }] });
    expect(pressed).not.toHaveBeenCalled();
  });
  it("lets one go on a second click, or by its place", () => {
    start(); click("#score"); click("#p"); click("#score");
    expect(say()?.parts.map((p) => p.path)).toEqual(["#p"]);
    run(pickerDropScript("#p"));
    expect(say()?.parts).toEqual([]);
  });
  it("widens the last one, and a part around others stands in their place", () => {
    start(); click("#p"); click("#score"); click("#overs");
    run(PICKER_WIDEN);
    expect(say()?.parts.map((p) => p.path)).toEqual(["#p", "#s"]);
  });
  it("starts with the part a right-click was on", () => {
    at("#overs"); start({ at: { x: 1, y: 1 } });
    expect(say()?.parts.map((p) => p.path)).toEqual(["#overs"]);
  });
  it("takes no field people type in, nothing empty and no more than fit, and says why each time", () => {
    start({ max: 1 }); click("#q");
    expect(say()).toEqual({ parts: [], refused: { why: "typed", n: 1 } });
    click("#none"); expect(say()?.refused).toEqual({ why: "empty", n: 2 });
    click("#pic"); expect(say(1)?.parts).toEqual([{ path: "#pic", says: "" }]);
    click("#p"); expect(say(1)?.refused).toEqual({ why: "full", n: 3 });
  });
  it("never says what somebody typed in a field inside a part", () => {
    start(); click("#m");
    expect(JSON.stringify(say())).not.toContain("my words");
  });
  it("ends with Enter once something is picked, and with Escape", () => {
    start(); key("Enter"); expect(say()?.end).toBeUndefined();
    click("#p"); key("Enter"); expect(say()).toMatchObject({ end: "done", parts: [{ path: "#p" }] });
    start(); key("Escape"); expect(say()?.end).toBe("stopped");
  });
  it("with room for one, takes the next part in place of the last, and a smaller one inside it", () => {
    start({ max: 1, one: true }); click("#p"); click("#s");
    expect(say()?.parts.map((p) => p.path)).toEqual(["#s"]);
    click("#score"); expect(say()?.parts.map((p) => p.path)).toEqual(["#score"]);
    click("#score"); expect(say()?.parts).toEqual([]);
  });
  // Walking with the arrows, components and frames are held in a real browser (partsPicker.browser.mjs).
  it("marks the picked part in the page it hands over, and names a deep part for here alone", () => {
    start({ max: 1, one: true, deep: true }); click("#score");
    const path = say()?.parts[0]?.path ?? "";
    expect(path).toMatch(/^#mini-part-/);
    const tree = treeOfAnswer(run(PICKER_OUTLINE));
    expect(tree && tree.picked !== null && tree.els[tree.picked]?.at.id).toBe("score");
    run(pickerDropScript(path)); expect(say()?.parts).toEqual([]);
    run(PICKER_STOP); expect(run(PICKER_OUTLINE)).toBeNull();
  });
  it("leaves the page as it was when it stops, also when nobody asks any more", () => {
    const before = document.documentElement.children.length;
    start(); click("#p"); expect(document.documentElement.children.length).toBe(before + 1);
    run(PICKER_STOP); expect(document.documentElement.children.length).toBe(before); expect(say()).toBeNull();
    start(); vi.advanceTimersByTime(PICKER_IDLE_MS + 1000);
    expect(document.documentElement.children.length).toBe(before); expect(say()).toBeNull();
    expect(click("#p").defaultPrevented).toBe(false);
  });
});

it("checks what the page answers", () => {
  expect(parsePicker(null, 4)).toBeNull();
  expect(parsePicker({ parts: [{ path: "x{}", says: "a" }, { path: "#a", says: " a " }, { path: "#a", says: "twice" }, { path: "#b", says: "b" }, { path: "#c", says: "c" }], end: "other", refused: { why: "evil", n: 1 } }, 4))
    .toEqual({ parts: [{ path: "#a", says: "a" }, { path: "#b", says: "b" }] });
});

describe("one part after another", () => {
  const each = () => run(partsPickerScript({ max: 1, tip: "tip", each: true }));
  const hand = () => say()?.hand;
  it("hands each pressed part over at once and goes on, also a field and an empty part", () => {
    each(); click("#score"); expect(hand()).toEqual({ path: "#score", n: 1 }); expect(say()?.parts).toEqual([]);
    click("#q"); expect(hand()).toEqual({ path: "#q", n: 2 }); click("#none"); expect(hand()).toEqual({ path: "#none", n: 3 });
    expect(say()?.end).toBeUndefined(); expect(JSON.stringify(say())).not.toContain("my words");
  });
  it("the arrow keys go around, inside and beside, also from the Browser's bar, and Enter hands it over", () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 50, 20));
    each(); at("#score"); run(pickerKeyScript("ArrowRight")); expect(say()?.over).toBe("241/4");
    key("ArrowRight"); expect(say()?.over).toBe("38.2 overs"); key("ArrowUp"); expect(say()?.over).toContain("241/4"); key("ArrowDown"); key("Enter");
    expect(hand()?.path).toBe("#overs"); key("Escape"); expect(say()?.end).toBe("done");
    vi.restoreAllMocks();
  });
  it("live cards' picking has none of it", () => { start(); click("#p"); run(pickerKeyScript("Enter")); expect(say()).toEqual({ parts: [{ path: "#p", says: "Text" }] }); });
});
