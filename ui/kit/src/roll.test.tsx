// @vitest-environment happy-dom
// A number rolls to its new value, only the characters that changed move, and the text stays the number (roll.tsx).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Chip, PageHead, ROLL_EM, ROLL_MAX_PX, RollingFigures, RollingNumber, applyMotion, changedFromRight, figureValue, markActed, rollWay } from "./index";

let played: { el: HTMLElement; frames: Keyframe[]; opts: KeyframeAnimationOptions }[] = [];
let root: HTMLElement;
const proto = HTMLElement.prototype as unknown as { animate?: unknown };

const show = (v: number | string) => act(() => { render(<RollingNumber class="n" value={v} />, root); });
const first = () => { const p = played[0]; if (!p) throw new Error("nothing played"); return p; };

beforeEach(() => {
  played = [];
  proto.animate = function (this: HTMLElement, frames: Keyframe[], opts: KeyframeAnimationOptions) { played.push({ el: this, frames, opts }); return {}; };
  root = document.createElement("div");
  document.body.appendChild(root);
  applyMotion("full");
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); delete proto.animate; applyMotion("system"); });

describe("changedFromRight and rollWay", () => {
  it("lines the units up and finds the places that changed", () => {
    expect(changedFromRight("19", "20")).toEqual([0, 1]);
    expect(changedFromRight("12", "13")).toEqual([0]);
    expect(changedFromRight("9", "10")).toEqual([0, 1]);
    expect(changedFromRight("5", "5")).toEqual([]);
  });
  it("rolls up when the number grew and down when it shrank", () => {
    expect(rollWay("3", "4")).toBe("up");
    expect(rollWay("10", "9")).toBe("down");
    expect(rollWay("99", "99+")).toBe("up");
  });
  it("reads an amount however a language writes it", () => {
    expect(figureValue("$1,250.50")).toBe(1250.5);
    expect(figureValue("1.250,50 €")).toBe(1250.5);
    expect(figureValue("1 250,50 €")).toBe(1250.5);
    expect(figureValue("CHF 1’250")).toBe(1250);
    expect(figureValue("₹12,34,567")).toBe(1234567);
    expect(figureValue("-$5")).toBe(-5);
    expect(rollWay("1.200,50", "1.199,00")).toBe("down");
    expect(rollWay("999,00", "1.200,50")).toBe("up");
  });
});

describe("RollingNumber", () => {
  it("keeps the text exactly the number, one span per character, with the outer span's attributes", () => {
    show(1234);
    const el = root.querySelector(".n");
    expect(el?.textContent).toBe("1234");
    expect(el?.children.length).toBe(4);
  });
  it("does not move a number that is simply there", () => {
    show(7);
    show(7);
    expect(played.length).toBe(0);
  });
  it("rolls only the characters that changed, in from below when it grew", () => {
    show(12);
    show(13);
    expect(played.length).toBe(1);
    expect(first().el.textContent).toBe("3");
    expect(String(first().frames[0]?.transform)).toBe(`translateY(${ROLL_EM}em)`);
    expect(first().frames[1]?.transform).toBe("none");
    expect(root.querySelector(".n")?.textContent).toBe("13");
  });
  it("rolls in from above when it shrank, units first", () => {
    show(20);
    show(19);
    expect(played.map((p) => p.el.textContent)).toEqual(["9", "1"]);
    expect(String(first().frames[0]?.transform)).toBe(`translateY(-${ROLL_EM}em)`);
    expect(played[1]?.opts.delay).toBeGreaterThan(played[0]?.opts.delay ?? 0);
  });
  it("a longer figure that gains a place rolls as one, so half of an amount is never read", () => {
    show("$950");
    show("$1,050");
    expect(played.map((p) => p.el.textContent).sort()).toEqual([..."$1,050"].sort());
    expect(new Set(played.map((p) => p.opts.delay))).toEqual(new Set([0]));
  });
  it("in a sentence, only the figures roll, and only after a press", () => {
    const say = (text: string) => act(() => { render(<p><RollingFigures text={text} /></p>, root); });
    say("About $40 to come in 2 days");
    markActed();
    say("About $45 to come in 2 days");
    expect(played.map((p) => p.el.textContent)).toEqual(["5"]);
    expect(root.textContent).toBe("About $45 to come in 2 days");
  });
  it("takes figures such as 99+", () => {
    show(99);
    show("99+");
    expect(root.querySelector(".n")?.textContent).toBe("99+");
    expect(played.length).toBeGreaterThan(0);
  });
  it("reduced motion dips the opacity and moves nothing", () => {
    applyMotion("reduced");
    show(1);
    show(2);
    expect(played.length).toBe(1);
    expect(first().frames[0]?.transform).toBeUndefined();
    expect(first().frames[1]?.opacity).toBe(1);
  });
  it("motion off plays nothing", () => {
    applyMotion("off");
    show(1);
    show(2);
    expect(played.length).toBe(0);
    expect(root.querySelector(".n")?.textContent).toBe("2");
  });
  it("travels no further in large type than its cap", () => {
    act(() => { render(<RollingNumber class="n" value={1} style={{ fontSize: "48px" }} />, root); });
    act(() => { render(<RollingNumber class="n" value={2} style={{ fontSize: "48px" }} />, root); });
    expect(String(first().frames[0]?.transform)).toBe(`translateY(${ROLL_MAX_PX}px)`);
  });
  it("keeps the width of a space", () => {
    show("3 of 12");
    const spans = Array.from(root.querySelector(".n")?.children ?? []) as HTMLElement[];
    expect(spans.map((s) => s.style.whiteSpace)).toEqual(["", "pre", "", "", "pre", "", ""]);
  });
});

describe("a count the kit draws", () => {
  const forget = () => document.body.appendChild(document.createElement("textarea")).dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
  const chip = (n: number) => act(() => { render(<Chip pressed={false} count={n} onClick={() => {}}>Mine</Chip>, root); });
  const count = () => root.querySelector(".mini-chip-n");
  afterEach(() => { vi.useRealTimers(); document.querySelectorAll("textarea").forEach((t) => { t.remove(); }); });

  it("rolls in a Chip after a press, and is plain text again once it has", () => {
    vi.useFakeTimers();
    chip(12);
    expect(count()?.children.length).toBe(0);
    markActed();
    chip(13);
    expect(played.map((p) => p.el.textContent)).toEqual(["3"]);
    expect(count()?.textContent).toBe("13");
    act(() => { vi.advanceTimersByTime(1000); });
    expect(count()?.children.length).toBe(0);
    expect(count()?.textContent).toBe("13");
  });
  it("is simply the new count when nobody pressed anything, or while someone types", () => {
    markActed();
    forget();
    chip(12);
    chip(13);
    expect(played.length).toBe(0);
    expect(count()?.textContent).toBe("13");
  });
  it("rolls beside a page's title too", () => {
    markActed();
    act(() => { render(<PageHead title="Board" count={4} />, root); });
    expect(played.length).toBe(0);
    act(() => { render(<PageHead title="Board" count={5} />, root); });
    expect(played.map((p) => p.el.textContent)).toEqual(["5"]);
  });
});
