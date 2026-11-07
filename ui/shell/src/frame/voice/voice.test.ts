import { describe, expect, it } from "vitest";
import { criticallyDamped as sdkCurve } from "../../../../../sdk/js/src/island";
import { MIC_CHIP } from "../../state/island";
import { criticallyDamped, sampleCurve } from "./curve";
import { clipInsets, clipPath, geometry } from "./geometry";
import { ModeController, type Box, type ModeEnv } from "./modeController";
import { DEFAULT_SHORTCUT, isDown, isUp, readShortcut, shortcutLabel } from "./shortcut";

const key = (code: string, o: Partial<KeyboardEvent> = {}) => ({ code, key: code === "Space" ? " " : code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...o });

describe("geometry", () => {
  const full = geometry({ winW: 1440, winH: 900, sbw: 238, desktop: true, sidebarFull: true });
  it("the bar is the top band after the sidebar, the stage is everything to the right, top to bottom", () => {
    expect(full.bar).toEqual({ x: 238, y: 0, w: 1202, h: 48 });
    expect(full.stage).toEqual({ x: 238, y: 0, w: 1202, h: 900 });
  });
  it("keeps clear of the traffic lights only when the sidebar does not cover them", () => {
    expect(full.safeLeft).toBe(14);
    expect(geometry({ winW: 1440, winH: 900, sbw: 56, desktop: true, sidebarFull: false }).safeLeft).toBe(80);
    expect(geometry({ winW: 1440, winH: 900, sbw: 0, desktop: false, sidebarFull: false }).safeLeft).toBe(14);
  });
  it("clips the stage's box to the bar strip at 0 and to nothing at 1", () => {
    expect(clipInsets(0, full)).toEqual({ top: 0, right: 0, bottom: 852, left: 0 });
    expect(clipInsets(1, full)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(clipPath(0.5, full)).toBe("inset(0px 0px 426px 0px)");
    expect(clipInsets(2, full).bottom).toBe(0);
    expect(clipInsets(-1, full).bottom).toBe(852);
  });
  it("survives a tiny window", () => {
    const g = geometry({ winW: 300, winH: 20, sbw: 400, desktop: false, sidebarFull: false });
    expect(g.bar.w).toBe(0);
    expect(g.stage.h).toBeGreaterThanOrEqual(48);
  });
});

describe("the fold curve", () => {
  it("is the same curve the SDK gives the app", () => {
    for (const u of [0, 0.03, 0.2, 0.5, 0.8, 1]) expect(criticallyDamped(u)).toBeCloseTo(sdkCurve(u), 12);
  });
  it("has no overshoot", () => {
    const s = sampleCurve(100);
    expect(Math.max(...s.map((x) => x.value))).toBe(1);
    expect(s.every((x, i) => i === 0 || x.value >= s[i - 1]!.value)).toBe(true);
  });
});

describe("shortcut", () => {
  it("accepts only the known forms; anything else is the default", () => {
    expect(readShortcut("F9")).toBe("F9");
    expect(readShortcut("Space")).toBe(DEFAULT_SHORTCUT);
    expect(readShortcut("Meta+K")).toBe(DEFAULT_SHORTCUT);
    expect(readShortcut(undefined)).toBe(DEFAULT_SHORTCUT);
  });
  it("matches the key down exactly (a bare space is never a shortcut)", () => {
    expect(isDown(key("Space", { altKey: true }), "Alt+Space")).toBe(true);
    expect(isDown(key("Space"), "Alt+Space")).toBe(false);
    expect(isDown(key("Space", { altKey: true, metaKey: true }), "Alt+Space")).toBe(false);
    expect(isDown(key("Space", { ctrlKey: true, altKey: true }), "Ctrl+Alt+Space")).toBe(true);
    expect(isDown(key("Space", { ctrlKey: true, altKey: true }), "Ctrl+Space")).toBe(false);
    expect(isDown(key("F9"), "F9")).toBe(true);
  });
  it("ends on the main key or on a modifier going up first", () => {
    expect(isUp(key("Space"), "Alt+Space")).toBe(true);
    expect(isUp(key("AltLeft", { key: "Alt" }), "Alt+Space")).toBe(true);
    expect(isUp(key("ControlLeft", { key: "Control" }), "Alt+Space")).toBe(false);
    expect(isUp(key("Space"), "F9")).toBe(false);
  });
  it("prints the label with Mac symbols", () => {
    expect(shortcutLabel("Alt+Space", true)).toBe("⌥Space");
    expect(shortcutLabel("Alt+Space", false)).toBe("Alt+Space");
  });
});

// ---------------------------------------------------------------- the handshake, with a fake page
function rig(opts: { reduce?: boolean } = {}) {
  const log: string[] = [];
  const posts: any[] = [];
  const released: string[] = [];
  const holds = new Set<string>();
  const plays: { done: () => void; step: any; cancelled: boolean }[] = [];
  const geo = geometry({ winW: 1200, winH: 800, sbw: 238, desktop: false, sidebarFull: true });
  let box: Box = "none";
  const env: ModeEnv = {
    geometry: () => geo,
    reduceMotion: () => !!opts.reduce,
    setBox: (b, a) => { box = b; log.push(`box:${b}:${a}`); },
    play: (step, done) => {
      const p = { done, step, cancelled: false };
      plays.push(p);
      return { cancel: () => { p.cancelled = true; return step.from + (step.to - step.from) * 0.4; } };
    },
    occlude: (r) => { holds.add(r); log.push(`occlude:${r}`); return () => { holds.delete(r); released.push(r); }; },
    post: (m) => posts.push(m),
    frames: async () => { log.push("frames"); },
    visible: (on) => log.push(`visible:${on}`),
  };
  return { ctl: new ModeController(env), log, posts, holds, released, plays, box: () => box };
}
const phases = (posts: any[]) => posts.map((p) => `${p.phase}:${p.from}>${p.mode}`);

describe("island.mode handshake", () => {
  it("rest → bar: shows the band, answers start with the geometry, then end", async () => {
    const r = rig();
    await r.ctl.request("bar", "a1");
    expect(r.box()).toBe("band");
    expect(r.log).toContain("visible:true");
    expect(r.posts[0]).toMatchObject({ type: "island.mode", re: "a1", mode: "bar", from: "rest", phase: "start", durationMs: 300, reduceMotion: false, safeLeft: 14, chip: MIC_CHIP });
    expect(r.posts[0].bar).toEqual({ x: 238, y: 0, w: 962, h: 48 });
    expect(r.posts[0].stage.h).toBe(800);
    r.plays[0]!.done();
    expect(phases(r.posts)).toEqual(["start:rest>bar", "end:rest>bar"]);
    expect(r.posts[1].re).toBeUndefined();
    expect(r.ctl.settled).toBe("bar");
  });

  it("bar → stage: occludes native pages first, gives the stage's box clipped to the strip, and holds occlusion until it folds back", async () => {
    const r = rig();
    await r.ctl.request("bar"); r.plays[0]!.done();
    await r.ctl.request("stage", "a2");
    // the native pages are swapped for snapshots before anything covers them, and the stage box starts clipped to the bar strip
    expect(r.log.slice(-3)).toEqual(["occlude:voice-stage", "frames", "box:stage:0"]);
    expect([...r.holds]).toEqual(["voice-stage"]);
    expect(r.plays[1]!.step).toMatchObject({ from: 0, to: 1, plan: { kind: "unfold", durationMs: 540 } });
    expect(r.posts.at(-1)).toMatchObject({ re: "a2", phase: "start", mode: "stage", from: "bar", durationMs: 540 });
    r.plays[1]!.done();
    expect(r.box()).toBe("stage");
    expect([...r.holds]).toEqual(["voice-stage"]);
    await r.ctl.request("bar");
    expect(r.plays[2]!.step.plan.kind).toBe("fold");
    expect(r.box()).toBe("stage"); // the box only shrinks once the fold has landed
    r.plays[2]!.done();
    expect(r.box()).toBe("band");
    expect(r.released).toEqual(["voice-stage"]);
    expect(r.posts.at(-1)).toMatchObject({ phase: "end", mode: "bar" });
  });

  it("asking for the mode it is already in answers `end` at once and does nothing else", async () => {
    const r = rig();
    await r.ctl.request("rest", "x");
    expect(r.posts).toHaveLength(1);
    expect(r.posts[0]).toMatchObject({ re: "x", phase: "end", mode: "rest" });
    expect(r.plays).toHaveLength(0);
  });

  it("retargets mid-fold from where the animation had got to, without snapping", async () => {
    const r = rig();
    await r.ctl.request("bar"); r.plays[0]!.done();
    await r.ctl.request("stage"); // unfolding 0 → 1
    await r.ctl.request("bar");   // changes its mind
    expect(r.plays[1]!.cancelled).toBe(true);
    expect(r.plays[2]!.step).toMatchObject({ from: 0.4, to: 0, plan: { kind: "fold" } });
    // the cancelled animation's `done` must not land
    const before = r.posts.length;
    r.plays[1]!.done();
    expect(r.posts).toHaveLength(before);
    r.plays[2]!.done();
    expect(r.ctl.settled).toBe("bar");
    expect(r.released).toEqual(["voice-stage"]);
  });

  it("a stage request that is superseded while the native pages are being swapped never shows the stage", async () => {
    const r = rig();
    await r.ctl.request("bar"); r.plays[0]!.done();
    const first = r.ctl.request("stage");
    await r.ctl.request("rest");
    await first;
    expect(r.plays.filter((p) => p.step.plan.kind === "unfold")).toHaveLength(0);
    r.plays.at(-1)!.done();
    expect(r.ctl.settled).toBe("rest");
    expect([...r.holds]).toEqual([]);
  });

  it("rest from the stage fades out, un-occludes, hides the box and tells the app it cannot be seen", async () => {
    const r = rig();
    await r.ctl.request("stage"); r.plays[0]!.done();
    await r.ctl.request("rest");
    expect(r.plays[1]!.step.plan).toMatchObject({ kind: "leave", during: "stage", after: "none" });
    r.plays[1]!.done();
    expect(r.box()).toBe("none");
    expect(r.log.at(-1)).toBe("visible:false");
    expect(r.released).toEqual(["voice-stage"]);
  });

  it("Reduce Motion: every change is a short fade", async () => {
    const r = rig({ reduce: true });
    await r.ctl.request("bar"); r.plays[0]!.done();
    await r.ctl.request("stage");
    expect(r.posts.at(-1)).toMatchObject({ durationMs: 160, reduceMotion: true });
  });

  it("sync tells a reloaded app where things stand, without animating", async () => {
    const r = rig();
    await r.ctl.request("bar"); r.plays[0]!.done();
    r.ctl.sync();
    expect(r.posts.at(-1)).toMatchObject({ phase: "end", mode: "bar", from: "bar", durationMs: 0 });
    expect(r.posts.at(-1).re).toBeUndefined();
  });

  it("reset (the app went away) releases occlusion and puts everything back", async () => {
    const r = rig();
    await r.ctl.request("stage"); r.plays[0]!.done();
    r.ctl.reset();
    expect(r.box()).toBe("none");
    expect(r.released).toEqual(["voice-stage"]);
    expect(r.ctl.target).toBe("rest");
  });
});
