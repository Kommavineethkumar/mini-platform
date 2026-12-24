// @vitest-environment happy-dom
// Creative motion (Labs): the tokens in motion.css and the springs in motion.ts stay one system.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stepSpring } from "@mini/kit";
import { afterEach, describe, expect, it } from "vitest";
import { applyMotionLab, CR_SPRINGS, crAnimate, crMotion, MOMENTS, MOTION_ATTR, motionCss, motionLab, motionLabOn, roomTempo, applyRoomTempo, tempoFor, springCurve, stillFrames } from "../src/motion";

const css = readFileSync(join(__dirname, "../src/motion.css"), "utf8");
const block = (s: string, start: string, end: string) => {
  const from = s.indexOf(start);
  if (from < 0) return "";
  const at = from + start.length;
  return s.slice(at, s.indexOf(end, at)).trim();
};

afterEach(() => {
  document.documentElement.removeAttribute(MOTION_ATTR);
  document.documentElement.removeAttribute("data-cr-tempo");
});

describe("the lab", () => {
  it("is on only for exactly true", () => {
    expect(motionLab({ labsMotion: true })).toBe(true);
    expect(motionLab({ labsMotion: "true" })).toBe(false);
    expect(motionLab({})).toBe(false);
    expect(motionLab(null)).toBe(false);
  });
  it("marks the document while on, and clears the mark when off", () => {
    applyMotionLab(true);
    expect(motionLabOn()).toBe(true);
    applyMotionLab(false);
    expect(document.documentElement.hasAttribute(MOTION_ATTR)).toBe(false);
  });
});

describe("spring curves", () => {
  it("start at 0 and end at 1, and follow the spring they are sampled from", () => {
    for (const m of MOMENTS) {
      if (m === "leave") continue;
      const cfg = CR_SPRINGS[m];
      const c = springCurve(cfg);
      expect(c.points[0]).toBe(0);
      expect(c.points.at(-1)).toBe(1);
      // Halfway through, the curve is where the spring itself is.
      let s = { x: 0, v: 0 };
      for (let t = 0; t < c.ms / 2000 - 1e-9; t += 1 / 240) s = stepSpring(s, 1, cfg, 1 / 240);
      expect(Math.abs((c.points[(c.points.length - 1) / 2] ?? 0) - s.x)).toBeLessThan(0.01);
    }
  });
  it("overshoot only where the moment is meant to bounce", () => {
    const peak = (m: keyof typeof CR_SPRINGS) => Math.max(...springCurve(CR_SPRINGS[m]).points);
    expect(peak("settle")).toBeLessThanOrEqual(1);
    expect(peak("follow")).toBeLessThanOrEqual(1);
    expect(peak("arrive")).toBeGreaterThan(1.03);
    expect(peak("drop")).toBeGreaterThan(peak("arrive"));
    expect(peak("cheer")).toBeGreaterThan(peak("drop"));
    expect(peak("cheer")).toBeLessThan(1.25); // joyful, never cartoonish
  });
  it("are front-loaded: most of every move is done in its first third", () => {
    for (const m of MOMENTS) {
      if (m === "leave") continue;
      const p = springCurve(CR_SPRINGS[m]).points;
      expect(p[Math.round(p.length / 3)]).toBeGreaterThan(0.75);
    }
  });
  it("stay short enough not to hold anyone up", () => {
    for (const m of MOMENTS) if (m !== "leave") expect(springCurve(CR_SPRINGS[m]).ms).toBeLessThanOrEqual(700);
  });
});

describe("motion.css", () => {
  it("holds exactly the curves motion.ts samples (paste motionCss() between the markers after changing a spring)", () => {
    expect(block(css, "/* springs:start */", "/* springs:end */")).toBe(motionCss().trim());
  });
  it("gives every moment a time and a curve in each state: lab off, reduced (both forms)", () => {
    const off = block(css, ":root {", "}");
    const reduced = block(css, ':root[data-motion="reduced"] {', "}");
    const system = block(css, ':root:not([data-motion="full"]) {', "}");
    for (const m of MOMENTS) {
      for (const part of [off, reduced, system]) {
        expect(part).toContain(`--cr-${m}-dur:`);
        expect(part).toContain(`--cr-${m}-ease:`);
      }
    }
  });
  it("takes every travel and scale away under reduced motion, in both forms", () => {
    for (const sel of [':root[data-motion="reduced"] {', ':root:not([data-motion="full"]) {']) {
      const b = block(css, sel, "}");
      for (const want of ["--cr-rise: 0px", "--cr-pop-from: 1", "--cr-cheer-from: 1", "--cr-nudge-by: 0px", "--cr-lift-scale: 1", "--cr-lift-tilt: 0deg", "--cr-cascade-step: 0ms", "--cr-loop-play: paused"]) expect(b).toContain(want);
    }
  });
  it("has the lab's mark in the CSS that motion.ts sets", () => {
    expect(css).toContain(`:root[${MOTION_ATTR}]`);
  });
});

describe("crMotion and crAnimate", () => {
  it("lab off: the kit's values; lab on: the spring's time and curve", () => {
    expect(crMotion("arrive", { level: "full", lab: false })).toEqual({ duration: 170, easing: "cubic-bezier(.3,1.2,.5,1)", level: "full" });
    const on = crMotion("arrive", { level: "full", lab: true, tempo: 1 });
    expect(on.duration).toBe(springCurve(CR_SPRINGS.arrive).ms);
    expect(on.easing.startsWith("linear(0, ")).toBe(true);
  });
  it("a busy room moves faster, only with the lab on", () => {
    document.documentElement.setAttribute("data-cr-tempo", "0.7");
    expect(roomTempo()).toBe(0.7);
    expect(crMotion("drop", { level: "full", lab: true }).duration).toBe(Math.round(springCurve(CR_SPRINGS.drop).ms * 0.7));
    expect(crMotion("drop", { level: "full", lab: false }).duration).toBe(140);
  });
  it("reduced is a short fade, a camera cuts, off is at once", () => {
    expect(crMotion("arrive", { level: "reduced" }).duration).toBe(90);
    expect(crMotion("glide", { level: "reduced" }).duration).toBe(1);
    expect(crMotion("cheer", { level: "off" }).duration).toBe(1);
  });
  it("keeps only the fade of a keyframe list under reduced motion", () => {
    expect(stillFrames([{ opacity: 0, transform: "scale(.9)", translate: "0 6px" }, { opacity: 1, transform: "none" }])).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    const calls: Keyframe[][] = [];
    const el = { animate: (k: Keyframe[]) => { calls.push(k); return {} as Animation; } } as unknown as Element;
    crAnimate(el, [{ opacity: 0, transform: "scale(.9)" }, { opacity: 1 }], "arrive", { level: "reduced" });
    expect(calls[0]).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });
  it("does nothing with no element or no animate", () => {
    expect(crAnimate(null, [], "arrive")).toBeNull();
    expect(crAnimate({} as Element, [], "arrive")).toBeNull();
  });
});

describe("room tempo", () => {
  afterEach(() => applyRoomTempo(0));

  it("stays at full tempo for a small room and quickens as it fills", () => {
    expect(tempoFor(1)).toBe(1);
    expect(tempoFor(4)).toBe(1);
    expect(tempoFor(5)).toBe(0.85);
    expect(tempoFor(8)).toBe(0.85);
    expect(tempoFor(20)).toBe(0.72);
    expect(tempoFor(Number.NaN)).toBe(1);
  });

  it("marks the page, and clears the mark when the room empties", () => {
    applyRoomTempo(10);
    expect(document.documentElement.getAttribute("data-cr-tempo")).toBe("0.72");
    expect(document.documentElement.style.getPropertyValue("--cr-tempo")).toBe("0.72");
    expect(roomTempo()).toBe(0.72);
    applyRoomTempo(2);
    expect(document.documentElement.hasAttribute("data-cr-tempo")).toBe(false);
    expect(roomTempo()).toBe(1);
  });

  it("shortens a busy room's moments only with the lab on", () => {
    const calm = crMotion("drop", { level: "full", lab: true, tempo: 1 }).duration;
    expect(crMotion("drop", { level: "full", lab: true, tempo: 0.72 }).duration).toBe(Math.round(calm * 0.72));
    applyRoomTempo(12);
    expect(crMotion("drop", { level: "full", lab: false }).duration).toBe(140);
  });
});
