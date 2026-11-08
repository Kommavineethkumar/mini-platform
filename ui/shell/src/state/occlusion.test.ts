import { describe, expect, it } from "vitest";
import { createLink, createReadiness, HEARTBEAT_MS, moveSnapshot, occlude, occluded, occlusionReasons, parseOcclusionMsg, RELEASE_DELAY_MS, snapshots } from "./occlusion";

function fakeTimers() {
  let now = 0; let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void; every?: number }>();
  return {
    deps: {
      setTimeout: (fn: () => void, ms: number) => { const id = ++seq; timers.set(id, { at: now + ms, fn }); return id; },
      clearTimeout: (t: unknown) => { timers.delete(t as number); },
      setInterval: (fn: () => void, ms: number) => { const id = ++seq; timers.set(id, { at: now + ms, fn, every: ms }); return id; },
      clearInterval: (t: unknown) => { timers.delete(t as number); },
    },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [id, t] = due;
        now = t.at;
        if (t.every) t.at += t.every; else timers.delete(id);
        t.fn();
      }
      now = end;
    },
  };
}

describe("occlusion holders", () => {
  it("is held while any overlay is open and released once", () => {
    const a = occlude("menu"), b = occlude("palette");
    expect(occluded.value).toBe(true);
    expect(occlusionReasons.value.sort()).toEqual(["menu", "palette"]);
    a(); a();
    expect(occluded.value).toBe(true);
    b();
    expect(occluded.value).toBe(false);
  });
});

describe("desktop link", () => {
  it("sends on, a heartbeat while held, and a slightly delayed off", () => {
    const t = fakeTimers(); const sent: unknown[] = [];
    const link = createLink({ ...t.deps, post: (m) => sent.push(m) });
    link.set(true);
    expect(sent).toEqual([{ type: "occlude", on: true }]);
    t.advance(HEARTBEAT_MS * 2 + 10);
    expect(sent.length).toBe(3);
    link.set(false);
    expect(sent.length).toBe(3);
    t.advance(RELEASE_DELAY_MS);
    expect(sent.at(-1)).toEqual({ type: "occlude", on: false });
    t.advance(HEARTBEAT_MS * 3);
    expect(sent.length).toBe(4); // heartbeat stopped
  });
  it("menu → dialog hand-over does not release in between", () => {
    const t = fakeTimers(); const sent: any[] = [];
    const link = createLink({ ...t.deps, post: (m) => sent.push(m) });
    link.set(true); link.set(false); t.advance(RELEASE_DELAY_MS / 2); link.set(true);
    t.advance(RELEASE_DELAY_MS * 2);
    expect(sent.filter((m) => m.on === false)).toEqual([]);
    expect(link.on).toBe(true);
  });
});

describe("messages from the desktop", () => {
  it("accepts well-formed snapshots and rejects junk", () => {
    const ok = parseOcclusionMsg({ seq: 2, pages: [{ id: "wv_1", x: 1, y: 2, w: 3, h: 4, png: "iVBORw0KGgo=" }] });
    expect(ok?.pages[0]?.id).toBe("wv_1");
    expect(parseOcclusionMsg({ seq: 3, pages: [], done: true })?.done).toBe(true);
    expect(parseOcclusionMsg({ seq: "2", pages: [] })).toBeNull();
    expect(parseOcclusionMsg({ seq: 2, pages: [{ id: "x", x: 1, y: 2, w: 3, h: 4, png: "<script>" }] })).toBeNull();
    expect(parseOcclusionMsg({ seq: 2, pages: [{ id: 1, x: 1, y: 2, w: 3, h: 4, png: "" }] })).toBeNull();
    expect(parseOcclusionMsg(null)).toBeNull();
  });
  it("moves a picture only for the current generation", () => {
    snapshots.value = { seq: 4, pages: [{ id: "a", x: 0, y: 0, w: 10, h: 10, png: "" }] };
    expect(moveSnapshot({ seq: 3, id: "a", x: 5, y: 5, w: 10, h: 10 })).toBe(false);
    expect(moveSnapshot({ seq: 4, id: "a", x: 5, y: 6, w: 7, h: 8 })).toBe(true);
    expect(snapshots.value?.pages[0]).toMatchObject({ x: 5, y: 6, w: 7, h: 8 });
    snapshots.value = null;
  });
});

import { parseAppMessage } from "./bridgeMsg";
describe("app → shell occlude message", () => {
  const src = {};
  const ev = (data: unknown) => ({ data, source: src, origin: "null" });
  it("is validated", () => {
    expect(parseAppMessage(ev({ mini: 1, type: "occlude", on: true }), src)).toEqual({ type: "occlude", on: true });
    expect(parseAppMessage(ev({ mini: 1, type: "occlude", on: false }), src)).toEqual({ type: "occlude", on: false });
    expect(parseAppMessage(ev({ mini: 1, type: "occlude", on: "yes" }), src)).toBeNull();
    expect(parseAppMessage(ev({ mini: 1, type: "occlude" }), src)).toBeNull();
  });
});

describe("createReadiness (the voice stage waits for the pictures)", () => {
  it("resolves at once when nothing is held or the pictures are already up", async () => {
    const ft = fakeTimers();
    const r = createReadiness(ft.deps, 700);
    await r.wait();
    r.hold();
    r.paint();
    await r.wait();
  });
  it("waits for paint, and releases the waiter when it comes", async () => {
    const ft = fakeTimers();
    const r = createReadiness(ft.deps, 700);
    r.hold();
    let done = false;
    void r.wait().then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);
    r.paint();
    await Promise.resolve();
    expect(done).toBe(true);
  });
  it("gives up after the timeout (a hidden window never paints) and when the last overlay closes", async () => {
    const ft = fakeTimers();
    const r = createReadiness(ft.deps, 700);
    r.hold();
    let a = false, b = false;
    void r.wait().then(() => { a = true; });
    ft.advance(699);
    await Promise.resolve();
    expect(a).toBe(false);
    ft.advance(2);
    await Promise.resolve();
    expect(a).toBe(true);
    r.hold();
    void r.wait().then(() => { b = true; });
    r.release();
    await Promise.resolve();
    expect(b).toBe(true);
  });
});
