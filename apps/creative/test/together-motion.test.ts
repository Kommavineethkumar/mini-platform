// How Build an app together moves (togetherMotion.ts, together.css): the pure rules the band plays its moments by, and the
// stylesheet's promise that nothing in it moves under reduced motion, Mini's own or the system's.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SPRINGS } from "@mini/kit";
import { missingReduced, movingSelectors } from "../../../ui/kit/src/kitMotion.scan";
import { yourTurnText } from "../src/together";
import { doingWords, doneSteps, newlyDone, nudgeFrames, ringMoment, springFrames, springPath, staggerDelay, TG_MOTION } from "../src/togetherMotion";

const ana = { id: "ana", name: "Ana Ruiz" };
const jun = { id: "jun", name: "Jun Park" };

describe("build together motion: the rules", () => {
  it("staggers things that arrive together one beat apart, the whole stagger capped", () => {
    expect(staggerDelay(0, 1)).toBe(0);
    expect([0, 1, 2].map((i) => staggerDelay(i, 3))).toEqual([0, TG_MOTION.beatMs, TG_MOTION.beatMs * 2]);
    // Forty parts at once: the last still starts by the cap, and they stay in order.
    const many = Array.from({ length: 40 }, (_, i) => staggerDelay(i, 40));
    expect(many.at(-1)).toBeLessThanOrEqual(TG_MOTION.staggerCapMs);
    expect(many).toEqual([...many].sort((a, b) => a - b));
    expect(staggerDelay(99, 40)).toBe(many.at(-1));
  });

  it("samples a kit spring from rest to its target, with the overshoot a glide has and a settle does not", () => {
    const glide = springPath(SPRINGS.glide);
    expect(glide.values[0]).toBe(0);
    expect(glide.values.at(-1)).toBe(1);
    expect(Math.max(...glide.values)).toBeGreaterThan(1);
    expect(glide.ms).toBeGreaterThan(200);
    expect(glide.ms).toBeLessThan(1200);
    const settle = springPath(SPRINGS.settle);
    expect(Math.max(...settle.values)).toBeLessThanOrEqual(1.0001);
  });

  it("turns a spring into keyframes on transform and opacity only, the opacity never past its ends", () => {
    const { frames, ms } = springFrames({ y: 16, scale: 0.98, opacity: 0 }, {}, SPRINGS.glide);
    expect(ms).toBeGreaterThan(0);
    expect(frames[0]).toMatchObject({ offset: 0, transform: "translate(0px, 16px) scale(0.98)", opacity: 0 });
    expect(frames.at(-1)).toMatchObject({ offset: 1, transform: "none", opacity: 1 });
    for (const f of frames) {
      expect(Object.keys(f).sort()).toEqual(["offset", "opacity", "transform"]);
      expect(f.opacity as number).toBeGreaterThanOrEqual(0);
      expect(f.opacity as number).toBeLessThanOrEqual(1);
    }
    // No opacity key when nothing fades.
    expect(Object.keys(springFrames({ x: 4 }, {}, SPRINGS.glide).frames[1] ?? {})).toEqual(["offset", "transform"]);
  });

  it("nudges out and back, starting and ending exactly in place", () => {
    const { frames } = nudgeFrames("y", -3, SPRINGS.pop, 0.06);
    expect(frames[0]?.transform).toBe("none");
    expect(frames.at(-1)?.transform).toBe("none");
    expect(frames.some((f) => String(f.transform).includes("-3px"))).toBe(true);
  });

  it("rings once for the way a turn ends, only when it ends while watched", () => {
    expect(ringMoment(null, { phase: "done", turn: "t1" })).toBeNull();
    expect(ringMoment({ phase: "writing", turn: "t1" }, { phase: "done", turn: "t1" })).toBe("built");
    expect(ringMoment({ phase: "writing", turn: "t1" }, { phase: "stopped", turn: "t1" })).toBe("stopped");
    expect(ringMoment({ phase: "checking", turn: "t1" }, { phase: "failed", turn: "t1" })).toBe("failed");
    expect(ringMoment({ phase: "done", turn: "t1" }, { phase: "done", turn: "t1" })).toBeNull();
    expect(ringMoment({ phase: "done", turn: "t1" }, { phase: "writing", turn: "t2" })).toBeNull();
  });

  it("ticks only the tickets done since the last look of the same turn", () => {
    expect(doneSteps(3, 1, "writing")).toEqual([0]);
    expect(doneSteps(3, 1, "done")).toEqual([0, 1, 2]);
    expect(newlyDone(null, { turn: "t1", done: [0] })).toEqual([]);
    expect(newlyDone({ turn: "t1", done: [0] }, { turn: "t1", done: [0, 1] })).toEqual([1]);
    expect(newlyDone({ turn: "t1", done: [0, 1] }, { turn: "t1", done: [0, 1, 2] })).toEqual([2]);
    expect(newlyDone({ turn: "t1", done: [0] }, { turn: "t2", done: [0, 1] })).toEqual([]);
  });

  it("reads the doing line as the eye does: spacing alone is not a change", () => {
    expect(doingWords("  Changing   the heading “Packing list” ")).toBe("Changing the heading “Packing list”");
    expect(doingWords(undefined)).toBe("");
  });

  it("says it is your turn to steer only when the wheel came to you", () => {
    expect(yourTurnText({ who: jun, by: ana, turns: 1 }, jun)).toBe("Your turn to steer, Jun");
    expect(yourTurnText({ who: jun, by: ana, turns: 0 }, jun)).toBe("Your turn to steer, Jun");
    expect(yourTurnText({ who: jun, by: jun, turns: 2 }, jun)).toBe("Your turn to steer, Jun");
    // Took the wheel with the bench: no "your turn".
    expect(yourTurnText({ who: jun, by: jun, turns: 0 }, jun)).toBeNull();
    expect(yourTurnText({ who: ana, by: jun, turns: 1 }, jun)).toBeNull();
    expect(yourTurnText(null, jun)).toBeNull();
  });
});

describe("build together motion: the stylesheet", () => {
  const raw = readFileSync(new URL("../src/together.css", import.meta.url), "utf8");
  const files = [{ f: "together.css", text: raw.replace(/\/\*[\s\S]*?\*\//g, "") }];

  it("gives every transition that moves something a reduced form, Mini's own and the system's", () => {
    expect(movingSelectors(files).length).toBeGreaterThan(0);
    expect(missingReduced(files, "own")).toEqual([]);
    expect(missingReduced(files, "system")).toEqual([]);
  });

  it("stops every new moment under reduced motion, in both forms, and draws no leaving picture", () => {
    const own = files[0]?.text.split("\n").filter((l) => l.startsWith(':root[data-motion="reduced"]')).join("\n") ?? "";
    const media = files[0]?.text.split("@media (prefers-reduced-motion: reduce)")[1]?.split("@media")[0] ?? "";
    for (const sel of [".tg-piece.tg-open", ".tg-slot.fresh", ".tg-ticket.ticked > svg", ".tg-doing-words", ".tg-phase.rung-failed", ".tg-leave", ".tg-slot.gone", ".tg-light"]) {
      expect(own, sel).toContain(sel);
      expect(media, sel).toContain(sel);
    }
  });

  it("moves only transform and opacity in its keyframes, apart from the slots that open and close and the check that draws", () => {
    const frames = [...raw.matchAll(/@keyframes ([\w-]+) \{([\s\S]*?)\}\s*\}/g)];
    const layout = new Set(["tg-row-open", "tg-row-close", "tg-piece-open", "tg-piece-close", "tg-check-draw", "tg-now", "tg-changed", "tg-glow-in", "tg-point-in", "tg-bloom"]);
    for (const [, name, body] of frames) {
      if (layout.has(name ?? "")) continue;
      const props = [...(body ?? "").matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]);
      expect(props.every((p) => p === "opacity" || p === "transform"), name).toBe(true);
    }
  });
});
