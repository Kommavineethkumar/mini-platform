// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bootCalm, CALM, calmBootSource, STILL_CSS } from "../src/core/app/calm";
import { APP_KIT_CSS, appKitStyle } from "../src/core/app/kit";
import { applyStyle, DEFAULT_STYLE } from "../src/core/app/look";
import { appBootSource } from "../src/core/app/runtime";
import { buildAppDoc } from "../src/core/preview";

const NEW_APP = applyStyle("<!doctype html><html><head><title>List</title></head><body><p>Hello</p></body></html>", DEFAULT_STYLE);

interface Played { el: Element; from: Record<string, unknown>; ms: number; part?: string }
let played: Played[] = [];
let off: (() => void)[] = [];
let still = false;
const whole = () => played.map((p) => `${p.el.className || p.el.tagName}: ${p.el.textContent}`.trim());
const kinds = (text: string) => played.filter((p) => p.el.textContent?.includes(text)).map((p) => ("backgroundColor" in p.from ? "lit" : "opacity" in p.from ? "in" : String(p.from.transform)));

/** The rows of the test app, one under the other and 40px high, each list 100px under the one before. */
const box = function (this: Element) {
  const list = this.closest("ul"), at = list ? [...document.querySelectorAll("ul")].indexOf(list) * 100 : 0;
  const y = this.matches("li") ? at + [...(list?.children ?? [])].indexOf(this) * 40 : at;
  const w = this.closest("[hidden]") ? 0 : this.matches("input,button") ? 20 : 300;
  return { left: 0, top: y, width: w, height: 40, right: w, bottom: y + 40, x: 0, y } as DOMRect;
};

beforeEach(() => {
  played = [];
  still = false;
  document.documentElement.removeAttribute("data-motion");
  document.body.innerHTML = '<div id="app"></div><button id="act">Do it</button><nav><button id="tab" role="tab">Other</button></nav>';
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(box);
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((el) => (el === document.body ? { ...real(el), animationDuration: still ? "0.001s" : "0s" } : real(el)));
  Element.prototype.animate = function (this: Element, frames: Keyframe[], o: KeyframeAnimationOptions) {
    played.push({ el: this, from: frames[0] as Record<string, unknown>, ms: Number(o.duration), ...(o.pseudoElement ? { part: o.pseudoElement } : {}) });
    return { cancel() {}, currentTime: 0, onfinish: null, oncancel: null } as unknown as Animation;
  } as typeof Element.prototype.animate;
  const add = window.addEventListener.bind(window);
  vi.spyOn(window, "addEventListener").mockImplementation((type: string, fn: EventListenerOrEventListenerObject, how?: boolean | AddEventListenerOptions) => {
    add(type, fn, how);
    off.push(() => window.removeEventListener(type, fn, how));
  });
  bootCalm(window as never, { ...CALM, waitMs: 40 }, () => true);
});
afterEach(async () => {
  await rest();
  for (const f of off) f();
  off = [];
  vi.restoreAllMocks();
  delete (Element.prototype as { animate?: unknown }).animate;
});

type Item = { n: string; done?: boolean; v?: number };
/** Builds every row again, as made apps do. */
const draw = (...lists: Item[][]) => {
  const app = document.getElementById("app") as HTMLElement;
  app.replaceChildren(...lists.map((items) => {
    const ul = document.createElement("ul");
    ul.innerHTML = items.map((i) => `<li class="item"><input type="checkbox"${i.done ? " checked" : ""}>${i.n}${i.v === undefined ? "" : `<div class="meter-bar" style="--v:${i.v}"></div>`}</li>`).join("");
    return ul;
  }));
};
const press = async (then: () => void, id = "act") => {
  const el = document.getElementById(id) as HTMLElement;
  el.addEventListener("click", then, { once: true });
  el.click();
  await new Promise((r) => setTimeout(r, 0));
};
/** Until what changes no longer counts as the press's doing. */
const rest = () => new Promise((r) => setTimeout(r, 60));
const A = { n: "Apples" }, B = { n: "Bread" }, C = { n: "Cheese" }, D = { n: "Dates" };

describe("calm motion in a made app", () => {
  it("shows the one row that was added, and moves the others from where they were", async () => {
    draw([A, B]);
    await press(() => draw([C, A, B]));
    expect(kinds("Cheese")).toEqual(["in", "lit"]);
    expect(kinds("Apples")).toEqual(["translate(0px,-40px)"]);
    expect(kinds("Bread")).toEqual(["translate(0px,-40px)"]);
  });

  it("closes the gap of a row that was removed, and Undo brings it back to its place", async () => {
    draw([A, B, C]);
    await press(() => draw([A, C]));
    expect(kinds("Cheese")).toEqual(["translate(0px,40px)"]);
    expect(kinds("Apples")).toEqual([]);
    played = [];
    await press(() => draw([A, B, C]));
    expect(kinds("Bread")).toEqual(["in", "lit"]);
    expect(kinds("Cheese")).toEqual(["translate(0px,-40px)"]);
  });

  it("lights the row that says something else after a save", async () => {
    draw([A, B, C]);
    await press(() => draw([A, { n: "Brown bread" }, C]));
    expect(whole()).toEqual(["item: Brown bread"]);
    expect(kinds("Brown")).toEqual(["lit"]);
  });

  it("a finished row eases into its new list, also when the app builds every list again", async () => {
    draw([A, B], [C]);
    const tick = document.querySelectorAll("input")[1] as HTMLInputElement;
    tick.addEventListener("click", () => draw([A], [{ ...B, done: true }, C]), { once: true });
    tick.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(kinds("Bread")).toEqual(["in", "lit"]);
    expect(kinds("Cheese")).toEqual(["translate(0px,-40px)"]);
    // The tick settles at once and goes on in the row that took its place.
    expect(played.filter((p) => p.el.matches("input")).map((p) => p.from.transform)).toEqual(["scale(.78)", "scale(.78)"]);
  });

  it("a bar goes on from where it was, and from no other bar", async () => {
    draw([{ n: "Paint 20%", v: 0.2 }, { n: "Floor 50%", v: 0.5 }]);
    await press(() => draw([{ n: "Paint 60%", v: 0.6 }, { n: "Floor 50%", v: 0.5 }]));
    expect(played.filter((p) => p.part).map((p) => [p.from.transform, p.part])).toEqual([["scaleX(0.2)", "::before"]]);
  });

  it("shows the first thing of one's own when the examples go with it", async () => {
    draw([A, B, C, D]);
    await press(() => draw([{ n: "Milk" }]));
    expect(kinds("Milk")).toEqual(["in", "lit"]);
  });

  it("leaves everything still for another view, another record, many rows at once and what comes by itself", async () => {
    draw([A, B]);
    await press(() => draw([A, B, C]), "tab");
    await rest();
    draw([A]);
    await press(() => draw([A, B, C, D, { n: "Eggs" }]));
    // Another open row: what the page says beside it is other content.
    await rest();
    draw([A, B], [C]);
    await press(() => { draw([A, B], [D]); document.querySelectorAll("li")[1]?.setAttribute("aria-current", "true"); });
    expect(played).toEqual([]);
    await rest();
    draw([A, B, C]);
    await new Promise((r) => setTimeout(r, 0));
    expect(played).toEqual([]);
  });

  it("moves nothing for a person who wants no motion, and leaves nothing behind in the page", async () => {
    draw([A, B]);
    await press(() => draw([C, A, B]));
    expect(played.length).toBeGreaterThan(0);
    expect(document.getElementById("app")?.innerHTML).not.toMatch(/data-|style=|class="(?!item")/);
    played = [];
    still = true;
    await press(() => draw([C, A]));
    expect(played).toEqual([]);
  });

  it("tells the app's own script what the person chose in Mini", () => {
    const asks = window.matchMedia("(prefers-reduced-motion: reduce)");
    document.documentElement.setAttribute("data-motion", "reduced");
    expect(asks.matches).toBe(true);
    expect(window.matchMedia("(prefers-reduced-motion: no-preference)").matches).toBe(false);
    document.documentElement.setAttribute("data-motion", "full");
    expect(asks.matches).toBe(false);
  });
});

describe("holding still", () => {
  it("follows Mini's setting and the computer's, and Full wins over the computer's, in every app", () => {
    const css = STILL_CSS.join("\n");
    expect(css).toContain(':root[data-motion="reduced"] *::before');
    expect(css).toMatch(/@media \(prefers-reduced-motion:reduce\)\{:root:not\(\[data-motion="full"\]\)/);
    expect(css).toContain("animation-duration:1ms!important");
    for (const page of [NEW_APP, "<html><head></head><body><p>An app from before styles</p></body></html>"]) expect(appKitStyle(page)).toContain(css);
    // One rule for it: a second one without Mini's setting would stop what the person asked for.
    expect(APP_KIT_CSS).not.toContain("prefers-reduced-motion");
  });

  it("is in the page of every app, and the preview starts with Mini's setting", () => {
    expect(appBootSource()).toContain(calmBootSource());
    expect(buildAppDoc(NEW_APP, { theme: "light", motion: "reduced" })).toContain('"motion":"reduced"');
  });
});
