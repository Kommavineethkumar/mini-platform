import { afterEach, describe, expect, it } from "vitest";
import { Bridge, type BridgeEnv } from "../src/bridge";
import { makeUi } from "../src/ui";
import { makeShell, tick } from "./harness";

describe("mini.ui.occlude", () => {
  it("posts {mini:1, type:'occlude', on} to the shell", () => {
    const sent: Record<string, unknown>[] = [];
    const env: BridgeEnv = { parent: { postMessage: (m) => { sent.push(m as Record<string, unknown>); } }, isTop: false, listen: () => () => {} };
    const ui = makeUi(new Bridge(env));
    ui.occlude(true);
    ui.occlude(false);
    expect(sent).toEqual([{ mini: 1, type: "occlude", on: true }, { mini: 1, type: "occlude", on: false }]);
  });
});

describe("mini.ui.overlayRects and liveOverlays", () => {
  const open = (init: Record<string, unknown> | null = null) => {
    const sent: Record<string, unknown>[] = [];
    const env: BridgeEnv = { parent: { postMessage: (m) => { sent.push(m as Record<string, unknown>); } }, isTop: false, listen: () => () => {} };
    const bridge = new Bridge(env);
    bridge.initMessage = init ? { mini: 1, type: "init", ...init } : null;
    return { sent, ui: makeUi(bridge) };
  };

  it("is not live until the shell says so", () => {
    expect(open().ui.liveOverlays()).toBe(false);
    expect(open({}).ui.liveOverlays()).toBe(false);
    expect(open({ liveOverlays: "yes" }).ui.liveOverlays()).toBe(false);
    expect(open({ liveOverlays: true }).ui.liveOverlays()).toBe(true);
  });

  it("posts the boxes, with modal only when asked", () => {
    const { sent, ui } = open();
    ui.overlayRects({ rects: [{ x: 1, y: 2, w: 30, h: 40, r: 8 }] });
    ui.overlayRects({ rects: [{ x: 1, y: 2, w: 30, h: 40 }], modal: true });
    expect(sent).toEqual([
      { mini: 1, type: "overlay.rects", rects: [{ x: 1, y: 2, w: 30, h: 40, r: 8 }] },
      { mini: 1, type: "overlay.rects", rects: [{ x: 1, y: 2, w: 30, h: 40 }], modal: true },
    ]);
  });

  it("sends an empty list to clear, for null and for no rectangles", () => {
    const { sent, ui } = open();
    ui.overlayRects(null);
    ui.overlayRects({ rects: [], modal: true });
    expect(sent).toEqual([
      { mini: 1, type: "overlay.rects", rects: [] },
      { mini: 1, type: "overlay.rects", rects: [] },
    ]);
  });

  it("drops what the shell would refuse: non-finite, empty, huge, and past sixteen boxes", () => {
    const { sent, ui } = open();
    const ok = { x: 0, y: 0, w: 10, h: 10 };
    ui.overlayRects({
      rects: [ok, { x: Number.NaN, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: 0, h: 5 }, { x: 0, y: 0, w: 1e9, h: 5 }, { x: 0, y: 0, w: 4, h: 4, r: -3 }, { x: 0, y: 0, w: 4, h: 4, r: 1e6 }],
    });
    expect(sent[0].rects).toEqual([ok, { x: 0, y: 0, w: 4, h: 4 }, { x: 0, y: 0, w: 4, h: 4, r: 1000 }]);
    ui.overlayRects({ rects: Array.from({ length: 40 }, () => ok) });
    expect(sent[1].rects).toHaveLength(16);
  });
});

describe("mini.ui.onLiveOverlays (the shell takes live overlays back)", () => {
  const shells: ReturnType<typeof makeShell>[] = [];
  afterEach(() => { shells.splice(0).forEach((s) => { s.close(); }); });
  const start = async (liveOverlays: boolean) => {
    const s = makeShell({ init: { liveOverlays } });
    shells.push(s);
    const bridge = new Bridge(s.bridge);
    await bridge.handshake(500);
    return { s, ui: makeUi(bridge) };
  };

  it("follows overlay.live after the handshake and tells the watchers", async () => {
    const { s, ui } = await start(true);
    const seen: boolean[] = [];
    const stop = ui.onLiveOverlays((live) => seen.push(live));
    expect(ui.liveOverlays()).toBe(true);
    s.send({ type: "overlay.live", on: false });
    await tick();
    expect(ui.liveOverlays()).toBe(false);
    expect(seen).toEqual([false]);
    stop();
    s.send({ type: "overlay.live", on: true });
    await tick();
    expect(ui.liveOverlays()).toBe(true);
    expect(seen).toEqual([false]);
  });

  it("keeps the answer even when nobody used mini.ui yet, and ignores a malformed message", async () => {
    const s = makeShell({ init: { liveOverlays: true } });
    shells.push(s);
    const bridge = new Bridge(s.bridge);
    await bridge.handshake(500);
    s.send({ type: "overlay.live", on: "no" });
    s.send({ type: "overlay.live", on: false });
    await tick();
    expect(makeUi(bridge).liveOverlays()).toBe(false);
    const { s: s2, ui } = await start(true);
    s2.send({ type: "overlay.live", on: 0 });
    await tick();
    expect(ui.liveOverlays()).toBe(true);
  });

  it("a watcher that throws does not stop the others", async () => {
    const { s, ui } = await start(true);
    const seen: boolean[] = [];
    ui.onLiveOverlays(() => { throw new Error("mine"); });
    ui.onLiveOverlays((live) => seen.push(live));
    s.send({ type: "overlay.live", on: false });
    await tick();
    expect(seen).toEqual([false]);
  });
});

describe("mini.ui.keepClear", () => {
  it("sends at most four usable boxes, and an empty list to let go", () => {
    const posted: Record<string, unknown>[] = [];
    const env: BridgeEnv = { parent: { postMessage: (m) => { posted.push(m as Record<string, unknown>); } }, isTop: false, listen: () => () => {} };
    const ui = makeUi(new Bridge(env));
    const box = { x: 1, y: 2, w: 30, h: 40 };
    ui.keepClear([{ ...box, r: 8 } as typeof box, { ...box, w: 0 }]);
    ui.keepClear([box, box, box, box, box]);
    ui.keepClear(null);
    expect(posted.map((m) => m.rects)).toEqual([[box], [box, box, box, box], []]);
    expect(posted.every((m) => m.type === "keepClear")).toBe(true);
  });
});
