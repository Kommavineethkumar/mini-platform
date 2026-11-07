import type { IslandMode, IslandModeEvent } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { ModeClient, initialView, reduceView, type IslandLike } from "../src/core/modes";

const rect = { x: 0, y: 0, w: 900, h: 48 };
const ev = (o: Partial<IslandModeEvent>): IslandModeEvent => ({ mode: "bar", from: "rest", phase: "start", durationMs: 300, reduceMotion: false, bar: rect, stage: { ...rect, h: 600 }, safeLeft: 80, chip: { right: 196, width: 100 }, ...o });

/** A shell that answers the way the real one does: `start` straight away, `end` when asked to. */
function fakeShell() {
  const listeners = new Set<(e: IslandModeEvent) => void>();
  const asked: IslandMode[] = [];
  let mode: IslandMode = "rest";
  const island: IslandLike = {
    on: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    async setMode(m) {
      asked.push(m);
      if (m === "stage" && mode === "rest") { const e = ev({ mode: "rest", from: "rest", phase: "refused", reason: "Nothing to show." }); for (const l of listeners) l(e); return e; }
      const e = ev({ mode: m, from: mode });
      mode = m;
      for (const l of listeners) l(e);
      return e;
    },
  };
  return { island, asked, send: (e: IslandModeEvent) => { for (const l of listeners) l(e); } };
}

describe("view state", () => {
  it("follows start and end", () => {
    let s = reduceView(initialView(), ev({ mode: "stage", from: "bar", durationMs: 540 }));
    expect(s).toMatchObject({ mode: "rest", target: "stage", moving: { from: "bar", to: "stage", durationMs: 540 } });
    s = reduceView(s, ev({ mode: "stage", from: "bar", phase: "end", durationMs: 0 }));
    expect(s).toMatchObject({ mode: "stage", target: "stage", moving: null });
  });
  it("a refusal changes nothing in flight", () => {
    const moving = reduceView(initialView(), ev({ mode: "bar" }));
    const s = reduceView(moving, ev({ mode: "rest", phase: "refused", reason: "no" }));
    expect(s.target).toBe("bar");
    expect(s.moving).not.toBeNull();
  });
});

describe("ModeClient", () => {
  it("asks once for a mode and not again while it is there", async () => {
    const sh = fakeShell();
    const c = new ModeClient(sh.island);
    expect(c.state.target).toBe("rest");
    expect(await c.request("rest")).toBeNull();
    await c.request("bar");
    expect(c.state.target).toBe("bar");
    expect(await c.request("bar")).toBeNull();
    expect(sh.asked).toEqual(["bar"]);
  });

  it("rejects when the shell refuses, and keeps what is in force", async () => {
    const sh = fakeShell();
    const c = new ModeClient(sh.island);
    await expect(c.request("stage")).rejects.toMatchObject({ code: "refused", message: "Nothing to show." });
    expect(c.state.target).toBe("rest");
  });

  it("tells listeners every message, after the state moved", async () => {
    const sh = fakeShell();
    const c = new ModeClient(sh.island);
    const seen: string[] = [];
    c.events((e) => seen.push(`${e.phase}:${e.mode}:${c.state.target}`));
    await c.request("bar");
    sh.send(ev({ mode: "bar", from: "rest", phase: "end", durationMs: 0 }));
    expect(seen).toEqual(["start:bar:bar", "end:bar:bar"]);
    expect(c.state.mode).toBe("bar");
  });

  it("takes the shell's own sync after a reload (no request)", () => {
    const sh = fakeShell();
    const c = new ModeClient(sh.island);
    sh.send(ev({ mode: "stage", from: "stage", phase: "end", durationMs: 0, unsolicited: true }));
    expect(c.state).toMatchObject({ mode: "stage", target: "stage" });
  });

  it("stops listening when disposed", () => {
    const sh = fakeShell();
    const c = new ModeClient(sh.island);
    c.dispose();
    sh.send(ev({ mode: "bar", phase: "end" }));
    expect(c.state.mode).toBe("rest");
  });
});
