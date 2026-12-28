import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { criticallyDamped as sdkCurve } from "../../../../../sdk/js/src/island";
import { MIC_CHIP } from "../../state/island";
import { criticallyDamped, sampleCurve } from "./curve";
import { barClip, barRadius, centredRoom, clipInsets, clipPath, clipRadius, dockRect, geometry, LIQUID_FLOAT, PILL_READS, pillRoom, pillShift, stageClip, titleTaken } from "./geometry";
import { ModeController, type Box, type ModeEnv } from "./modeController";
import { firstTimeHere, globalShortcut, markRegistered, NO_SYSTEM_KEYS_TOLD, refusedWords, shortcut, watchShortcut } from "./hostState";
import { DEFAULT_SHORTCUT } from "./shortcut";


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
  it("ends the bar before the window buttons on Windows, and folds the stage to that same strip", () => {
    const g = geometry({ winW: 1440, winH: 900, sbw: 238, desktop: false, sidebarFull: true, right: 138 });
    expect(barClip(g)).toBe("inset(0px 138px 0px 0px)");
    expect(clipInsets(0, g).right).toBe(138);
    expect(clipInsets(1, g).right).toBe(0);
  });
  it("clips the stage's box to the bar strip at 0 and to nothing at 1", () => {
    expect(clipInsets(0, full)).toEqual({ top: 0, right: 0, bottom: 852, left: 0 });
    expect(clipInsets(1, full)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(clipPath(0.5, full)).toBe("inset(0px 0px 426px 0px)");
    expect(clipInsets(2, full).bottom).toBe(0);
    expect(clipInsets(-1, full).bottom).toBe(852);
  });
  it("keeps the shell's corner of the band (sidebar button, title) out of the clip, and never more than a third of it", () => {
    const g = geometry({ winW: 1440, winH: 900, sbw: 238, desktop: true, sidebarFull: true, keep: 120 });
    expect(g.keep).toBe(120);
    // the app lays its bar out past the kept corner, so nothing it draws is clipped on the left
    expect(g.safeLeft).toBe(132);
    expect(barClip(g)).toBe("inset(0px 0px 0px 120px)");
    expect(clipInsets(0, g).left).toBe(120);
    expect(clipInsets(1, g).left).toBe(0);
    expect(geometry({ winW: 300, winH: 400, sbw: 0, desktop: false, sidebarFull: false, keep: 500 }).keep).toBe(100);
    expect(barClip(full)).toBe("");
  });
  it("centres the docked pill in the band from its own height, not a fixed 9 px", () => {
    const g = geometry({ winW: 1440, winH: 900, sbw: 238, desktop: false, sidebarFull: true });
    expect(dockRect({ left: 600, width: 200, height: 30 }, { w: 200, h: 30 }, 1440, g).y).toBe(9);
    expect(dockRect({ left: 600, width: 200, height: 44 }, { w: 200, h: 44 }, 1440, g).y).toBe(2);
    expect(dockRect(null, { w: 200, h: 30 }, 1440, g).y).toBe(9);
  });
  it("finds the widest pill that stays centred on the band between its buttons", () => {
    // 390 px window: the sidebar button ends at 106, the bell starts at 274; the bell's side is the tighter one.
    expect(centredRoom({ left: 0, width: 390 }, { left: 108, right: 272 })).toBe(146);
    expect(centredRoom({ left: 252, width: 1188 }, { left: 420, right: 1130 })).toBe(560);
    expect(centredRoom({ left: 0, width: 390 }, { left: 220, right: 272 })).toBe(0);
  });
  it("gives the pill the room beside a view's buttons when the middle leaves it too little to say anything", () => {
    // Board at 1280 px with the sidebar open: 90 px in the middle, over 400 px before the buttons.
    const band = { left: 274, width: 1003 }, free = { left: 380, right: 824 };
    expect(centredRoom(band, free)).toBeLessThan(100);
    expect(pillRoom(band, free)).toBe(PILL_READS);
    const mid = band.left + band.width / 2, x = mid + pillShift(mid, free, PILL_READS);
    expect(x + PILL_READS / 2).toBeLessThanOrEqual(free.right - 8);
    expect(x - PILL_READS / 2).toBeGreaterThanOrEqual(free.left + 8);
    // An open note's name keeps its own share.
    expect(pillRoom(band, free, 250)).toBe(178);
    // A roomy middle stays as it is, and a tight band gives no more than it has.
    expect(pillRoom({ left: 252, width: 1188 }, { left: 420, right: 1130 })).toBe(560);
    expect(pillRoom({ left: 0, width: 390 }, { left: 108, right: 272 })).toBe(148);
  });
  it("moves the pill beside an app's buttons when they stand in the middle, and nowhere else", () => {
    expect(pillShift(776, { left: 510, right: 1100 }, 97)).toBe(0);
    const x = pillShift(776, { left: 510, right: 738 }, 97);
    expect(776 + x + 97 / 2).toBeLessThanOrEqual(730);
    expect(776 + x - 97 / 2).toBeGreaterThan(510);
    expect(pillShift(300, { left: 290, right: 500 }, 60)).toBe(28);
    // No room for it at all: it stays where it was.
    expect(pillShift(776, { left: 700, right: 738 }, 97)).toBe(0);
  });
  it("gives the title what the pill leaves of the band's left half, in steps a running clock does not move", () => {
    // Icon and margins before the title 12 px, its menu 38 px after it, a 213 px pill (106.5 px of it left of the middle).
    const taken = titleTaken({ lead: 12, after: 38, pill: 213 });
    expect(taken).toBe(178);
    expect(titleTaken({ lead: 12, after: 38, pill: 210 })).toBe(taken);
    // 1280 px with the sidebar open: the title may be 324 px, and ends clear of the pill.
    const half = 1005 / 2;
    expect(12 + (half - taken) + 38).toBeLessThan(half - 213 / 2);
  });
  it("keeps the docked pill between the band's buttons in a narrow window; the card below the band is not held to it", () => {
    const g = geometry({ winW: 390, winH: 800, sbw: 0, desktop: false, sidebarFull: false });
    const slot = { left: 135, width: 120, height: 30 };
    const room = { left: 108, right: 272 }; // sidebar button ends at 106, the inbox bell starts at 274
    // Unheld, a 520 px pill covers the whole band.
    expect(dockRect(slot, { w: 520, h: 30 }, 390, g)).toMatchObject({ x: 8, w: 374 });
    expect(dockRect(slot, { w: 520, h: 30 }, 390, g, room)).toMatchObject({ x: 108, w: 164 });
    // A pill that fits stays centred on the slot.
    expect(dockRect(slot, { w: 140, h: 30 }, 390, g, room)).toMatchObject({ x: 125, w: 140 });
    // Very little room: the pill keeps a readable minimum and starts where the room does.
    expect(dockRect(slot, { w: 520, h: 30 }, 390, g, { left: 150, right: 200 })).toMatchObject({ x: 150, w: 120 });
    expect(dockRect(slot, { w: 470, h: 300 }, 390, g, room)).toMatchObject({ x: 8, w: 374 });
  });
  it("survives a tiny window", () => {
    const g = geometry({ winW: 300, winH: 20, sbw: 400, desktop: false, sidebarFull: false });
    expect(g.bar.w).toBe(0);
    expect(g.stage.h).toBeGreaterThanOrEqual(48);
  });
  it("leaves the stage unclipped once all of it shows, and nothing floats, in Classic", () => {
    expect(full.float).toEqual({ gap: 0, radius: 0 });
    expect(stageClip(1, full)).toBe("");
    expect(stageClip(0.5, full)).toBe(clipPath(0.5, full));
    expect(barRadius(full)).toBe(0);
  });
});

describe("geometry under Liquid Glass", () => {
  const g = geometry({ winW: 1440, winH: 900, sbw: 252, desktop: true, sidebarFull: true, float: LIQUID_FLOAT });
  it("takes its gap and radius from liquid.css", () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "liquid.css"), "utf8");
    expect(css).toContain(`--lg-gap: ${LIQUID_FLOAT.gap}px; --lg-r: ${LIQUID_FLOAT.radius}px;`);
  });
  it("draws the bar as a capsule the height of the band's own (32 px in the 48 px band), a gap in from every side", () => {
    expect(g.bar).toEqual({ x: 252, y: 0, w: 1188, h: 48 }); // the box itself does not move: the app still lays out a 48 px bar
    expect(barRadius(g)).toBe(16);
    expect(barClip(g)).toBe("inset(8px 8px 8px 8px round 16px)");
    expect(clipPath(0, g)).toBe("inset(8px 8px 860px 8px round 16px)");
  });
  it("keeps the gap all round the open stage, with the panels' corners, and stays clipped there", () => {
    expect(clipInsets(1, g)).toEqual({ top: 8, right: 8, bottom: 8, left: 8 });
    expect(clipRadius(1, g)).toBe(18);
    expect(stageClip(1, g)).toBe("inset(8px 8px 8px 8px round 18px)");
  });
  it("moves the corner from the capsule to the panel as the stage opens", () => {
    expect(clipRadius(0.5, g)).toBe(17);
    expect(clipRadius(-1, g)).toBe(16);
    expect(clipRadius(2, g)).toBe(18);
  });
  it("adds the kept corner to the gap on the left", () => {
    const k = geometry({ winW: 1440, winH: 900, sbw: 252, desktop: true, sidebarFull: true, keep: 120, float: LIQUID_FLOAT });
    expect(barClip(k)).toBe("inset(8px 8px 8px 128px round 16px)");
  });
  it("ignores a gap that is not a number and never lets one close the bar up", () => {
    const at = (gap: number) => geometry({ winW: 1440, winH: 900, sbw: 252, desktop: true, sidebarFull: true, float: { gap, radius: 18 } });
    expect(at(Number.NaN).float).toEqual({ gap: 0, radius: 0 });
    expect(at(-4).float).toEqual({ gap: 0, radius: 0 });
    expect(at(400).float.gap).toBe(12);
    expect(barRadius(at(400))).toBe(12);
  });
});

describe("the fold curve", () => {
  it("is the same curve the SDK gives the app", () => {
    for (const u of [0, 0.03, 0.2, 0.5, 0.8, 1]) expect(criticallyDamped(u)).toBeCloseTo(sdkCurve(u), 12);
  });
  it("has no overshoot", () => {
    const s = sampleCurve(100);
    expect(Math.max(...s.map((x) => x.value))).toBe(1);
    expect(s.every((x, i) => i === 0 || x.value >= s[i - 1].value)).toBe(true);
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
    r.plays[0].done();
    expect(phases(r.posts)).toEqual(["start:rest>bar", "end:rest>bar"]);
    expect(r.posts[1].re).toBeUndefined();
    expect(r.ctl.settled).toBe("bar");
  });

  it("bar → stage: occludes native pages first, gives the stage's box clipped to the strip, and holds occlusion until it folds back", async () => {
    const r = rig();
    await r.ctl.request("bar"); r.plays[0].done();
    await r.ctl.request("stage", "a2");
    // the native pages are swapped for snapshots before anything covers them, and the stage box starts clipped to the bar strip
    expect(r.log.slice(-3)).toEqual(["occlude:voice-stage", "frames", "box:stage:0"]);
    expect([...r.holds]).toEqual(["voice-stage"]);
    expect(r.plays[1].step).toMatchObject({ from: 0, to: 1, plan: { kind: "unfold", durationMs: 540 } });
    expect(r.posts.at(-1)).toMatchObject({ re: "a2", phase: "start", mode: "stage", from: "bar", durationMs: 540 });
    r.plays[1].done();
    expect(r.box()).toBe("stage");
    expect([...r.holds]).toEqual(["voice-stage"]);
    await r.ctl.request("bar");
    expect(r.plays[2].step.plan.kind).toBe("fold");
    expect(r.box()).toBe("stage"); // the box only shrinks once the fold has landed
    r.plays[2].done();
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
    await r.ctl.request("bar"); r.plays[0].done();
    await r.ctl.request("stage"); // unfolding 0 → 1
    await r.ctl.request("bar");   // changes its mind
    expect(r.plays[1].cancelled).toBe(true);
    expect(r.plays[2].step).toMatchObject({ from: 0.4, to: 0, plan: { kind: "fold" } });
    // the cancelled animation's `done` must not land
    const before = r.posts.length;
    r.plays[1].done();
    expect(r.posts).toHaveLength(before);
    r.plays[2].done();
    expect(r.ctl.settled).toBe("bar");
    expect(r.released).toEqual(["voice-stage"]);
  });

  it("a stage request that is superseded while the native pages are being swapped never shows the stage", async () => {
    const r = rig();
    await r.ctl.request("bar"); r.plays[0].done();
    const first = r.ctl.request("stage");
    await r.ctl.request("rest");
    await first;
    expect(r.plays.filter((p) => p.step.plan.kind === "unfold")).toHaveLength(0);
    r.plays.at(-1)!.done();
    expect(r.ctl.settled).toBe("rest");
    expect([...r.holds]).toEqual([]);
  });

  it("rest → stage is staged: it rises into the bar, then unfolds the stage from it", async () => {
    const r = rig();
    await r.ctl.request("stage", "s1");
    expect(r.plays[0].step.plan).toMatchObject({ kind: "enter", during: "band", after: "band" });
    expect(r.posts[0]).toMatchObject({ re: "s1", phase: "start", mode: "bar", from: "rest" });
    // asking again for the stage while it is on its way there changes nothing
    await r.ctl.request("stage", "s2");
    expect(r.plays).toHaveLength(1);
    expect(r.posts.at(-1)).toMatchObject({ re: "s2", phase: "start", mode: "stage" });
    r.plays[0].done();
    await new Promise((ok) => setTimeout(ok, 0));
    expect(r.plays[1].step).toMatchObject({ from: 0, to: 1, plan: { kind: "unfold" } });
    expect([...r.holds]).toEqual(["voice-stage"]);
    r.plays[1].done();
    expect(r.ctl.settled).toBe("stage");
    expect(phases(r.posts.filter((p) => !p.re))).toEqual(["end:rest>bar", "start:bar>stage", "end:bar>stage"]);
  });

  it("rest from the stage is staged: it folds into the bar, un-occludes, then leaves and tells the app it cannot be seen", async () => {
    const r = rig();
    await r.ctl.request("bar"); r.plays[0].done();
    await r.ctl.request("stage"); r.plays[1].done();
    await r.ctl.request("rest");
    expect(r.plays[2].step.plan).toMatchObject({ kind: "fold", during: "stage", after: "band" });
    r.plays[2].done();
    expect(r.released).toEqual(["voice-stage"]);
    expect(r.plays[3].step.plan).toMatchObject({ kind: "leave", during: "band", after: "none" });
    r.plays[3].done();
    expect(r.box()).toBe("none");
    expect(r.log.at(-1)).toBe("visible:false");
    expect(r.ctl.settled).toBe("rest");
  });

  it("a new request during a staged change drops its second leg", async () => {
    const r = rig();
    await r.ctl.request("stage");
    await r.ctl.request("bar");
    r.plays[0].done();
    await new Promise((ok) => setTimeout(ok, 0));
    expect(r.plays).toHaveLength(1);
    expect(r.ctl.settled).toBe("bar");
  });

  it("Reduce Motion: rest from the stage is one short fade", async () => {
    const r = rig({ reduce: true });
    await r.ctl.request("stage"); r.plays[0].done();
    await r.ctl.request("rest");
    expect(r.plays[1].step.plan).toMatchObject({ kind: "leave", during: "stage", after: "none", durationMs: 160 });
    r.plays[1].done();
    expect(r.box()).toBe("none");
    expect(r.released).toEqual(["voice-stage"]);
  });

  it("Reduce Motion: every change is a short fade", async () => {
    const r = rig({ reduce: true });
    await r.ctl.request("bar"); r.plays[0].done();
    await r.ctl.request("stage");
    expect(r.posts.at(-1)).toMatchObject({ durationMs: 160, reduceMotion: true });
  });

  it("sync tells a reloaded app where things stand, without animating", async () => {
    const r = rig();
    await r.ctl.request("bar"); r.plays[0].done();
    r.ctl.sync();
    expect(r.posts.at(-1)).toMatchObject({ phase: "end", mode: "bar", from: "bar", durationMs: 0 });
    expect(r.posts.at(-1).re).toBeUndefined();
  });

  it("reset (the app went away) releases occlusion and puts everything back", async () => {
    const r = rig();
    await r.ctl.request("bar"); r.plays[0].done();
    await r.ctl.request("stage"); r.plays[1].done();
    r.ctl.reset();
    expect(r.box()).toBe("none");
    expect(r.released).toEqual(["voice-stage"]);
    expect(r.ctl.target).toBe("rest");
  });
});


describe("the system-wide shortcut registration", () => {
  it("registers once per chosen shortcut: the desktop's answers do not make it register again", () => {
    const sent: Record<string, unknown>[] = [];
    let told = 0;
    shortcut.value = DEFAULT_SHORTCUT;
    globalShortcut.value = { supported: true, registered: false };
    const stop = watchShortcut((m) => {
      sent.push(m);
      // what the desktop does for every register: a support note and a result, each of which the shell stores
      globalShortcut.value = { supported: true, registered: globalShortcut.value.registered };
      markRegistered();
      markRegistered();
    }, () => { told++; });
    expect(sent.length).toBe(1);
    expect(sent[0]).toMatchObject({ type: "shortcut.register", name: "voice" });
    expect(globalShortcut.value.registered).toBe(true);
    expect(told).toBeGreaterThan(0);
    shortcut.value = "Mod+Alt+KeyJ";
    expect(sent.length).toBe(2);
    expect(sent[1]).toMatchObject({ accelerator: expect.stringContaining("KeyJ") });
    stop();
    shortcut.value = DEFAULT_SHORTCUT;
  });
  it("says once per device that a desktop has no system-wide shortcuts", () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
    try {
      expect(firstTimeHere(NO_SYSTEM_KEYS_TOLD)).toBe(true);
      expect(firstTimeHere(NO_SYSTEM_KEYS_TOLD)).toBe(false);
    } finally { vi.unstubAllGlobals(); }
  });
  it("says of a key that another app holds that it works inside Mini, once, and of a new one that the old one stays", () => {
    const kept = new Map<string, string>(), label = (k: string) => k, taken = "Another application already uses that shortcut.";
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
    try {
      expect(refusedWords("Ctrl+J", "Ctrl+J", taken, label)).toBe("Ctrl+J starts Voice only inside Mini. Another application already uses that shortcut.");
      expect(refusedWords("Ctrl+J", "Ctrl+J", taken, label)).toBeNull();
      expect(refusedWords("Ctrl+K", "Ctrl+J", "It is taken", label)).toBe("Ctrl+K could not be used. It is taken. Keeping Ctrl+J.");
      expect(refusedWords("Ctrl+K", "Ctrl+J", undefined, label)).toBe("Ctrl+K could not be used. Keeping Ctrl+J.");
    } finally { vi.unstubAllGlobals(); }
  });
  it("marking registered twice keeps the same object", () => {
    globalShortcut.value = { supported: true, registered: false };
    markRegistered();
    const once = globalShortcut.value;
    markRegistered();
    expect(globalShortcut.value).toBe(once);
  });
});

describe("the Mic in use chip while Voice owns the band", () => {
  it("sits where the app is told to keep free", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("./voice.css", import.meta.url), "utf8");
    expect(css).toContain(`.vi-host:not([data-mode="rest"]) .vi-mic { right: ${MIC_CHIP.right}px; }`);
  });
});
