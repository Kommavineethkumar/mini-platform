// @vitest-environment happy-dom
// A number rolls to its new value, only the characters that changed move, and the text stays the number (roll.tsx).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { ROLL_EM, RollingNumber, applyMotion, changedFromRight, rollWay } from "./index";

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
});
