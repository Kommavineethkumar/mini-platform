import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyFrameHidden, applyMotion, frameHidden, getMotion, motionLevel, onFrameHidden, onMotion, reducedMotion, setMotion } from "./motion";

const attrs = new Map<string, string>();
const g = globalThis as any;

beforeEach(() => {
  attrs.clear();
  const mem = new Map<string, string>();
  g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
  g.document = { documentElement: { setAttribute: (k: string, v: string) => void attrs.set(k, v), removeAttribute: (k: string) => void attrs.delete(k), getAttribute: (k: string) => attrs.get(k) ?? null } };
  g.matchMedia = (q: string) => ({ matches: q.includes("reduce") && g.__osReduce === true });
});
afterEach(() => { delete g.localStorage; delete g.document; delete g.matchMedia; delete g.__osReduce; });

describe("motion preference", () => {
  it("defaults to the system and follows it", () => {
    expect(getMotion()).toBe("system");
    expect(reducedMotion()).toBe(false);
    g.__osReduce = true;
    expect(reducedMotion()).toBe(true);
  });
  it("stores a choice, marks the document and overrides the system", () => {
    g.__osReduce = true;
    setMotion("full");
    expect(getMotion()).toBe("full");
    expect(attrs.get("data-motion")).toBe("full");
    expect(reducedMotion()).toBe(false);
    setMotion("reduced");
    expect(reducedMotion()).toBe(true);
    setMotion("system");
    expect(attrs.has("data-motion")).toBe(false);
  });
  it("tells listeners and ignores junk in storage", () => {
    const seen: string[] = [];
    const off = onMotion((p) => seen.push(p));
    applyMotion("reduced");
    off();
    applyMotion("full");
    expect(seen).toEqual(["reduced"]);
    g.localStorage.setItem("mini.motion", "{bad");
    expect(getMotion()).toBe("system");
  });
});

describe("motion off", () => {
  it("is reduced with a second mark, so every reduced rule still applies", () => {
    setMotion("off");
    expect(getMotion()).toBe("off");
    expect(attrs.get("data-motion")).toBe("reduced");
    expect(attrs.has("data-motion-off")).toBe(true);
    expect(reducedMotion()).toBe(true);
    expect(motionLevel()).toBe("off");
  });
  it("leaving off takes the second mark away", () => {
    setMotion("off");
    setMotion("reduced");
    expect(attrs.has("data-motion-off")).toBe(false);
    expect(motionLevel()).toBe("reduced");
    setMotion("off");
    setMotion("system");
    expect(attrs.has("data-motion")).toBe(false);
    expect(attrs.has("data-motion-off")).toBe(false);
    expect(motionLevel()).toBe("full");
  });
  it("the level follows the system when nothing was picked", () => {
    expect(motionLevel()).toBe("full");
    g.__osReduce = true;
    expect(motionLevel()).toBe("reduced");
    setMotion("full");
    expect(motionLevel()).toBe("full");
  });
});

describe("frame hidden", () => {
  it("reads the mark and tells listeners only when it changes", () => {
    const seen: boolean[] = [];
    const off = onFrameHidden((h) => seen.push(h));
    expect(frameHidden()).toBe(false);
    applyFrameHidden(true);
    applyFrameHidden(true);
    expect(frameHidden()).toBe(true);
    applyFrameHidden(false);
    off();
    applyFrameHidden(true);
    expect(seen).toEqual([true, false]);
  });
  it("leaves a theme pack's frame mark alone: the shell's document keeps data-frame=\"island\" through a hidden window", () => {
    attrs.set("data-frame", "island");
    const seen: boolean[] = [];
    const off = onFrameHidden((h) => seen.push(h));
    applyFrameHidden(true);
    expect(attrs.get("data-frame")).toBe("island");
    expect(frameHidden()).toBe(true);
    applyFrameHidden(false);
    expect(attrs.get("data-frame")).toBe("island");
    expect(frameHidden()).toBe(false);
    off();
    expect(seen).toEqual([true, false]);
  });
  it("a pack chosen while the window was hidden is still there when it is shown", () => {
    applyFrameHidden(true);
    expect(attrs.get("data-frame")).toBe("hidden");
    attrs.set("data-frame", "poster"); // the shell paints the pack (state/themePack.ts)
    applyFrameHidden(false);
    expect(attrs.get("data-frame")).toBe("poster");
    expect(frameHidden()).toBe(false);
  });
  it("a frame the shell starts parked (`init` with visible: false) stays hidden when the window's visibility changes", async () => {
    const parent = {};
    const on = new Map<string, (e: unknown) => void>();
    g.window = { parent, addEventListener: (t: string, f: (e: unknown) => void) => on.set(t, f) };
    g.document.visibilityState = "visible";
    g.document.addEventListener = (t: string, f: (e: unknown) => void) => on.set(`doc:${t}`, f);
    try {
      vi.resetModules();
      const fresh = await import("./motion");
      on.get("message")?.({ source: parent, data: { type: "init", visible: false } });
      expect(fresh.frameHidden()).toBe(true);
      on.get("doc:visibilitychange")?.({});
      expect(fresh.frameHidden()).toBe(true);
      on.get("message")?.({ source: parent, data: { type: "visibility", visible: true } });
      expect(fresh.frameHidden()).toBe(false);
    } finally { delete g.window; }
  });
});
