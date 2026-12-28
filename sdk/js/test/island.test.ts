import { describe, expect, it } from "vitest";
import type { BridgeEnv } from "../src/bridge";
import { ISLAND_HOLD, criticallyDamped, makeIsland, parseIslandModeEvent, parseIslandState, sampleCurve, span } from "../src/island";

const rects = { bar: { x: 56, y: 0, w: 900, h: 48 }, stage: { x: 56, y: 0, w: 900, h: 700 } };
const ev = (o: Record<string, unknown> = {}) => ({ mini: 1, type: "island.mode", mode: "bar", from: "rest", phase: "start", durationMs: 540, reduceMotion: false, safeLeft: 12, chip: { right: 196, width: 100 }, ...rects, ...o });

function fakeShell() {
  const sent: any[] = [];
  let cb: ((data: unknown, fromParent: boolean) => void) | null = null;
  const env: BridgeEnv = {
    parent: { postMessage: (m) => { sent.push(m); } },
    isTop: false,
    listen: (f) => { cb = f; return () => { cb = null; }; },
  };
  return { env, sent, send: (d: unknown, fromParent = true) => cb?.(d, fromParent) };
}

describe("island.setMode handshake", () => {
  it("posts island.mode with an id and resolves with the shell's first answer", async () => {
    const s = fakeShell();
    const island = makeIsland(s.env, 200);
    const p = island.setMode("bar");
    expect(s.sent).toEqual([{ mini: 1, type: "island.mode", id: expect.any(String), mode: "bar" }]);
    s.send(ev({ re: s.sent[0].id }));
    const a = await p;
    expect(parseIslandModeEvent(ev({ safeRight: 138 }))?.safeRight).toBe(138);
    expect(parseIslandModeEvent(ev({ safeRight: "138" }))?.safeRight).toBeUndefined();
    expect(a).toMatchObject({ mode: "bar", from: "rest", phase: "start", durationMs: 540, safeLeft: 12, unsolicited: false });
    expect(island.mode).toBe("bar");
  });

  it("delivers the unsolicited `end` to listeners, not to the pending request", async () => {
    const s = fakeShell();
    const island = makeIsland(s.env, 200);
    const seen: string[] = [];
    island.on((e) => seen.push(`${e.phase}:${e.mode}`));
    const p = island.setMode("stage");
    s.send(ev({ mode: "stage", from: "bar", re: s.sent[0].id }));
    await p;
    s.send(ev({ mode: "stage", from: "bar", phase: "end" }));
    expect(seen).toEqual(["start:stage", "end:stage"]);
    expect(island.info?.unsolicited).toBe(true);
  });

  it("a refused request keeps the current mode and says why", async () => {
    const s = fakeShell();
    const island = makeIsland(s.env, 200);
    island.on(() => {});
    s.send(ev({ phase: "end", mode: "bar" }));
    const p = island.setMode("stage");
    s.send(ev({ mode: "bar", from: "bar", phase: "refused", reason: "not_allowed", re: s.sent[0].id }));
    expect(await p).toMatchObject({ phase: "refused", mode: "bar", reason: "not_allowed" });
    expect(island.mode).toBe("bar");
  });

  it("ignores messages from anywhere but the parent, malformed ones, and other types", async () => {
    const s = fakeShell();
    const island = makeIsland(s.env, 40);
    const seen: unknown[] = [];
    island.on((e) => seen.push(e));
    const p = island.setMode("bar");
    s.send(ev({ re: s.sent[0].id }), false);
    s.send(ev({ re: s.sent[0].id, mode: "sideways" }));
    s.send(ev({ re: s.sent[0].id, bar: { x: 1 } }));
    s.send({ ...ev({ re: s.sent[0].id }), type: "theme" });
    s.send({ ...ev({ re: s.sent[0].id }), mini: 2 });
    await expect(p).rejects.toMatchObject({ code: "timeout" });
    expect(seen).toEqual([]);
  });

  it("rejects an unknown mode before sending, and outside the shell", async () => {
    const s = fakeShell();
    await expect(makeIsland(s.env).setMode("full" as never)).rejects.toMatchObject({ code: "invalid_input" });
    expect(s.sent).toEqual([]);
    await expect(makeIsland({ parent: null, isTop: true, listen: () => () => {} }).setMode("bar")).rejects.toMatchObject({ code: "not_in_mini" });
  });
});

describe("parseIslandModeEvent", () => {
  it("fills the chip with zeros when the shell sends none", () => {
    const { chip: _c, ...rest } = ev();
    expect(parseIslandModeEvent(rest)?.chip).toEqual({ right: 0, width: 0 });
  });
  it("clamps a negative duration", () => { expect(parseIslandModeEvent(ev({ durationMs: -5 }))?.durationMs).toBe(0); });
});

describe("the fold curve", () => {
  it("starts at 0, ends at 1, never overshoots, never goes backwards", () => {
    const s = sampleCurve(60);
    expect(s[0]!.value).toBe(0);
    expect(s.at(-1)!.value).toBe(1);
    for (let i = 1; i < s.length; i++) { expect(s[i]!.value).toBeGreaterThanOrEqual(s[i - 1]!.value); expect(s[i]!.value).toBeLessThanOrEqual(1); }
  });
  it("starts with zero velocity and covers most of the way in the first half", () => {
    expect(criticallyDamped(0.01)).toBeLessThan(0.01);
    expect(criticallyDamped(0.5)).toBeGreaterThan(0.8);
  });
  it("span is a smooth 0..1 ramp", () => {
    expect(span(0, 0.45, 1)).toBe(0);
    expect(span(1, 0.45, 1)).toBe(1);
    expect(span(0.725, 0.45, 1)).toBeCloseTo(0.5, 5);
  });
});

describe("island presenter messages", () => {
  const item = { key: "a/b", appId: "a", appName: "A", id: "b", kind: "timer", title: "Tea", priority: "normal", stale: false, seq: 1 };
  it("delivers island.state to listeners and replays the last one to a late listener", () => {
    const s = fakeShell();
    const island = makeIsland(s.env, 200);
    const seen: number[] = [];
    island.onState((e) => seen.push(e.items.length));
    s.send({ mini: 1, type: "island.state", v: 1, now: 5, items: [item], reduceMotion: true });
    s.send({ mini: 1, type: "island.state", v: 2, now: 5, items: [], reduceMotion: false }); // unknown version: ignored
    s.send({ mini: 1, type: "island.state", v: 1, now: 5, items: [item, { nope: 1 }], reduceMotion: false }); // malformed items dropped
    s.send({ mini: 1, type: "island.state", v: 1, now: 5, items: [item] }, false); // not from the shell
    expect(seen).toEqual([1, 1]);
    const late: number[] = [];
    island.onState((e) => late.push(e.items.length));
    expect(late).toEqual([1]);
  });
  it("posts dock sizes clamped, and actions with the key", () => {
    const s = fakeShell();
    const island = makeIsland(s.env, 200);
    island.dock(9999, -5);
    island.act("action", "a/b", "stop");
    island.act("dismiss", "a/b");
    expect(s.sent).toEqual([
      { mini: 1, type: "island.dock", w: 560, h: 0 },
      { mini: 1, type: "island.act", op: "action", key: "a/b", action: "stop" },
      { mini: 1, type: "island.act", op: "dismiss", key: "a/b" },
    ]);
  });
  it("reads whether a hold opens the shell's controls: only an explicit true", () => {
    expect(parseIslandState({ v: 1, now: 1, items: [], reduceMotion: false, hold: true })?.hold).toBe(true);
    expect(parseIslandState({ v: 1, now: 1, items: [], reduceMotion: false })?.hold).toBe(false);
    expect(parseIslandState({ v: 1, now: 1, items: [], reduceMotion: false, hold: "yes" })?.hold).toBe(false);
    expect(parseIslandState({ v: 1, now: 1, items: [], reduceMotion: false, timers: true })?.timers).toBe(true);
    expect(parseIslandState({ v: 1, now: 1, items: [], reduceMotion: false })?.timers).toBe(false);
    expect(parseIslandState({ v: 1, now: 1, items: [], reduceMotion: false, add: true })?.add).toBe(true);
    expect(parseIslandState({ v: 1, now: 1, items: [], reduceMotion: false, add: 1 })?.add).toBe(false);
  });
  it("posts a press and hold on the pill as a gesture only, and nothing for an unknown phase or outside Mini", () => {
    const s = fakeShell();
    const island = makeIsland(s.env, 200);
    island.hold("start");
    island.hold("held");
    island.hold("end");
    island.hold("later" as never);
    expect(s.sent).toEqual([
      { mini: 1, type: "island.hold", phase: "start" },
      { mini: 1, type: "island.hold", phase: "held" },
      { mini: 1, type: "island.hold", phase: "end" },
    ]);
    const top = makeIsland({ ...s.env, isTop: true }, 200);
    top.hold("held");
    expect(s.sent).toHaveLength(3);
    expect(ISLAND_HOLD).toEqual({ ms: 500, slop: 8 });
  });
});
