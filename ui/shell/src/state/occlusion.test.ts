import { describe, expect, it } from "vitest";
import { backdropHeld, createLink, createReadiness, HEARTBEAT_MS, liftable, lifted, moveSnapshot, occlude, occluded, occlusionReasons, parseOcclusionMsg, receiveOcclusion, RELEASE_DELAY_MS, snapshots, snapshotSrc } from "./occlusion";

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
  // "address-backdrop" joins the list: the address dropdown now has a click shield, so it is a backdrop kind.
  it.each(["menu-backdrop", "dialog-backdrop", "island", "palette", "sidebar-sheet", "address-backdrop"])("allows live pages only while %s catches outside clicks", (reason) => {
    const dismiss = occlude("menu");
    const release = occlude(reason);
    expect(liftable.value).toBe(true);
    expect(backdropHeld.value).toBe(true);
    release();
    expect(backdropHeld.value).toBe(false);
    dismiss();
  });
  it("no longer treats a bare \"address\" hold as one a live page can sit under", () => {
    const release = occlude("address");
    expect(liftable.value).toBe(false);
    expect(backdropHeld.value).toBe(false);
    release();
  });
  it("keeps the outside-click shield in heartbeats and drops it on a handoff", () => {
    const t = fakeTimers(); const sent: unknown[] = [];
    const link = createLink({ ...t.deps, post: (m) => sent.push(m) });
    const release = occlude("menu-backdrop");
    expect(liftable.value).toBe(true);
    link.set(true, true, true);
    release();
    t.advance(HEARTBEAT_MS);
    expect(sent).toEqual(Array(2).fill({ type: "occlude", on: true, lift: true, backdrop: true }));
    link.set(true, true, false);
    expect(sent.at(-1)).toEqual({ type: "occlude", on: true, lift: true });
    link.set(true, false, true);
    expect(sent.at(-1)).toEqual({ type: "occlude", on: true });
  });
  it("asks for a lift, says so again at once when that changes, and keeps it in the heartbeat", () => {
    const t = fakeTimers(); const sent: unknown[] = [];
    const link = createLink({ ...t.deps, post: (m) => sent.push(m) });
    link.set(true, true);
    expect(sent).toEqual([{ type: "occlude", on: true, lift: true }]);
    link.set(true, true);
    expect(sent.length).toBe(1); // unchanged: nothing new to say
    t.advance(HEARTBEAT_MS);
    expect(sent.at(-1)).toEqual({ type: "occlude", on: true, lift: true });
    // a non-liftable overlay joined: snapshots from now on, without waiting for the beat
    link.set(true, false);
    expect(sent.at(-1)).toEqual({ type: "occlude", on: true });
    expect(sent.length).toBe(3);
    t.advance(HEARTBEAT_MS);
    expect(sent.at(-1)).toEqual({ type: "occlude", on: true });
    expect(sent.length).toBe(4); // still one heartbeat, not two
  });
});

describe("liftable", () => {
  it("only while every holder is a box the shell can report", () => {
    expect(liftable.value).toBe(false);
    const menu = occlude("menu");
    expect(liftable.value).toBe(true);
    const edit = occlude("layout-edit");
    expect(liftable.value).toBe(false);
    edit();
    expect(liftable.value).toBe(true);
    const app = occlude("app");
    expect(liftable.value).toBe(false);
    app(); menu();
    expect(liftable.value).toBe(false);
  });
});

describe("messages from the desktop", () => {
  it("accepts well-formed snapshots and rejects junk", () => {
    const ok = parseOcclusionMsg({ seq: 2, pages: [{ id: "wv_1", x: 1, y: 2, w: 3, h: 4, png: "iVBORw0KGgo=" }] });
    expect(ok?.pages[0]).toEqual({ id: "wv_1", x: 1, y: 2, w: 3, h: 4, format: "image/png", data: "iVBORw0KGgo=" });
    expect(parseOcclusionMsg({ seq: 3, pages: [], done: true })?.done).toBe(true);
    expect(parseOcclusionMsg({ seq: "2", pages: [] })).toBeNull();
    expect(parseOcclusionMsg({ seq: 2, pages: [{ id: "x", x: 1, y: 2, w: 3, h: 4, png: "<script>" }] })).toBeNull();
    expect(parseOcclusionMsg({ seq: 2, pages: [{ id: 1, x: 1, y: 2, w: 3, h: 4, png: "" }] })).toBeNull();
    expect(parseOcclusionMsg(null)).toBeNull();
  });
  it("honours the message's format; without one the pictures are PNG", () => {
    const page = { id: "wv_1", x: 0, y: 0, w: 3, h: 4, png: "/9j/4AAQ" };
    expect(parseOcclusionMsg({ seq: 1, format: "image/jpeg", pages: [page] })?.pages[0]?.format).toBe("image/jpeg");
    expect(parseOcclusionMsg({ seq: 1, format: "image/png", pages: [page] })?.pages[0]?.format).toBe("image/png");
    expect(parseOcclusionMsg({ seq: 1, pages: [page] })?.pages[0]?.format).toBe("image/png");
    // An end message may carry a format too, and has no pages to apply it to.
    expect(parseOcclusionMsg({ seq: 2, format: "image/jpeg", pages: [], done: true })?.done).toBe(true);
    // Anything else is refused rather than guessed: a data URL's type is ours to choose, not the message's.
    for (const format of ["image/svg+xml", "text/html", "IMAGE/JPEG", "", null, 1]) {
      expect(parseOcclusionMsg({ seq: 1, format, pages: [page] }), String(format)).toBeNull();
    }
  });
  it("reads a lifted message, which has no pictures", () => {
    expect(parseOcclusionMsg({ seq: 5, lifted: true, pages: [] })).toEqual({ seq: 5, pages: [], done: false, lifted: true });
    expect(parseOcclusionMsg({ seq: 5, pages: [] })?.lifted).toBe(false);
    expect(parseOcclusionMsg({ seq: 5, lifted: true, pages: [{ id: "a", x: 0, y: 0, w: 1, h: 1, png: "iVBO" }] })).toBeNull();
  });
  it("a lift drops any pictures, and the end of that generation lowers it", () => {
    snapshots.value = { seq: 1, pages: [{ id: "a", x: 0, y: 0, w: 1, h: 1, format: "image/jpeg", data: "" }] };
    expect(receiveOcclusion({ seq: 2, lifted: true, pages: [] })).toBe(true);
    expect(lifted.value).toBe(2);
    expect(snapshots.value).toBeNull();
    // an older generation's end does not lower a newer lift
    expect(receiveOcclusion({ seq: 1, pages: [], done: true })).toBe(true);
    expect(lifted.value).toBe(2);
    expect(receiveOcclusion({ seq: 2, pages: [], done: true })).toBe(true);
    expect(lifted.value).toBeNull();
  });
  it("builds the picture's data URL from its format", () => {
    expect(snapshotSrc({ format: "image/jpeg", data: "/9j/4AAQ" })).toBe("data:image/jpeg;base64,/9j/4AAQ");
    expect(snapshotSrc({ format: "image/png", data: "iVBO" })).toBe("data:image/png;base64,iVBO");
  });
  it("moves a picture only for the current generation", () => {
    snapshots.value = { seq: 4, pages: [{ id: "a", x: 0, y: 0, w: 10, h: 10, format: "image/jpeg", data: "" }] };
    expect(moveSnapshot({ seq: 3, id: "a", x: 5, y: 5, w: 10, h: 10 })).toBe(false);
    expect(moveSnapshot({ seq: 4, id: "a", x: 5, y: 6, w: 7, h: 8 })).toBe(true);
    expect(snapshots.value?.pages[0]).toMatchObject({ x: 5, y: 6, w: 7, h: 8, format: "image/jpeg" });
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
