// @vitest-environment happy-dom
// Canvas over `mini.collab`: drawing and moving reach teammates, drags travel live on presence and land as one durable
// write, conflicts and room status are shown, view-only roles send nothing, and a personal workspace stays on the device.
// The rooms are the SDK's real ones; the transport (a relay with the portal's ifSeq and merge rules), `mini.kv` and the
// 2D context are faked.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { request as httpRequest } from "node:http";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";
import { act } from "preact/test-utils";
import type { CollabRoomOptions } from "@mini/sdk";
import { COLLAB_LIMITS, capabilitiesFor, collabScopeKey, personalCollabScope, type CollabRole, type CollabScope } from "@mini/types";

// `activeInterval` as the SDK's with `resume: "always"`: a timer only while `mocks.active`, and one run at once on show.
type Ticker = { fn: () => void; ms: number; t: ReturnType<typeof setInterval> | undefined; runs: number };
const mocks = vi.hoisted(() => ({ call: undefined as ((action: string, input: unknown) => Promise<unknown>) | undefined, commands: new Set<(command: { name: string; args: unknown }) => void>(), workspace: "ws_1", collab: undefined as unknown, kv: undefined as unknown, messages: undefined as unknown, active: true, tickers: new Set<Ticker>(), settings: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get call() { return mocks.call; },
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return mocks.messages; }, get context() { return { workspace: mocks.workspace }; }, get settings() { return mocks.settings; }, view: { params: {} }, on: (event: string, fn: (command: { name: string; args: unknown }) => void) => {
      if (event !== "command") return () => {};
      mocks.commands.add(fn);
      return () => { mocks.commands.delete(fn); };
    }, ui: { setTitle: vi.fn(), toast: vi.fn() },
    activeInterval(fn: () => void, ms: number) {
      const k: Ticker = { fn: () => { k.runs++; fn(); }, ms, t: undefined, runs: 0 };
      if (mocks.active) k.t = setInterval(k.fn, ms);
      mocks.tickers.add(k);
      return () => { clearInterval(k.t); mocks.tickers.delete(k); };
    },
  },
}));
function setActive(active: boolean): void {
  mocks.active = active;
  for (const k of mocks.tickers) {
    if (!active) { clearInterval(k.t); k.t = undefined; } else if (k.t === undefined) { k.t = setInterval(k.fn, k.ms); k.fn(); }
  }
}
// A small cap, read by the app from COLLAB_LIMITS, so the warning shows without writing 1800 shapes.
vi.mock("@mini/types", async (actual) => {
  const real = await actual<typeof import("@mini/types")>();
  return { ...real, COLLAB_LIMITS: { ...real.COLLAB_LIMITS, roomEntries: 10 } };
});
import { MiniApiError, createCollabRoom, makeMessages, mini, type CollabHost, type MiniCollab, type MiniMessages } from "@mini/sdk";
import type { Message, MiniEvent, WireOp } from "@mini/types";
import { App } from "../src/App";
import { LINK_GONE, linkParams } from "../src/links";
import { liveView } from "../src/follow";
import { openCanvasChannel } from "../src/chat";
import * as canvasRules from "../src/collab";
import type { CanvasRoom } from "../src/collab";
import { isBox, type BoxShape as Shape, type Connector } from "../src/model";
import { FEEDBACK_ROOM, newReply, newThread, noteId, resolution, validNote, type Note, type ThreadId } from "../src/feedback";
import { VERSIONS_ROOM, validVersion, type Version } from "../src/nextVersion";
import { WORKSHOP_ROOM, newSession, sessionId, validEntry, type WorkshopEntry } from "../src/workshop";
const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

// ---- the 2D context records what it is asked to draw
const drawn: unknown[][] = [];
const ctx2d = new Proxy({} as Record<string | symbol, unknown>, {
  get: (t, k) => (k in t ? t[k] : k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : (...args: unknown[]) => { drawn.push([k, ...args]); }),
  set: (t, k, v) => { t[k] = v; return true; },
});
HTMLCanvasElement.prototype.getContext = (() => ctx2d) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as any;

import { ChatPanel, type CanvasChat } from "../src/ChatPanel";
import { loadEvery } from "../src/late";
import { closeMenus, moreOffers, moreRow, pickShape, reach } from "./fixtures/boardMenus";
import { fakeCollab, fakeKv, relay, teamScope } from "./teamNet";
import { leave } from "./leave";

// What is fetched when it is first used is here already; its coming has a test of its own (late.ui.test.tsx).
beforeAll(loadEvery, 60_000);

const host = document.createElement("div");
document.body.append(host);
const opened: { close(): void }[] = [];
let net: ReturnType<typeof relay>;
beforeEach(() => { net = relay(); drawn.length = 0; });
afterEach(() => { render(null, host); opened.splice(0).forEach((r) => { r.close(); }); mocks.collab = undefined; mocks.kv = undefined; mocks.messages = undefined; mocks.call = undefined; mocks.active = true; mocks.settings = {}; vi.restoreAllMocks(); });

// vi.waitFor gives up after 1s by default; the composers load their saved drafts asynchronously and a busy machine
// (the whole suite runs in parallel) can take longer. A wait that is met returns at once, so a roomy limit costs nothing.
const waitFor: typeof vi.waitFor = (fn, o) => vi.waitFor(fn, typeof o === "number" ? o : { timeout: 4000, interval: 20, ...o });
// Opening a reply races the effect that closes any open reply when the focused frame changes: that effect can land just
// after the click and wipe it (only under load). Click again until the reply editor is really there.
const openReply = async (who = "Asha") => {
  await waitFor(async () => {
    if (!field(`Reply to ${who}`)) { const b = button("Reply"); if (b) await click(b); }
    expect(field(`Reply to ${who}`)).toBeTruthy();
  });
};
const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const mount = async (scope: CollabScope, configure?: (client: ReturnType<typeof fakeCollab>) => void) => {
  const c = fakeCollab(scope, net);
  configure?.(c);
  mocks.collab = c.collab;
  await act(async () => { render(<App />, host); });
  await tick(40);
  // These drags are about what is written and shared, to the pixel: backtick held turns snapping off (tidy.ui.test.tsx covers it).
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "`", code: "Backquote", bubbles: true }));
  return c;
};
const teammate = async (name = "Asha", role: CollabRole = "member", id = `usr_${name.toLowerCase()}`) => {
  const c = fakeCollab(teamScope(role, { id, name }), net);
  const room = (await c.collab.room<Shape, never>("canvas")) as CanvasRoom;
  opened.push(room);
  return room;
};
const rect = (o: Partial<Shape> = {}): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });

const canvas = () => need(host.querySelector("canvas"), "host.querySelector('canvas')");
/** The view starts at world (-40, -40), zoom 1, and the canvas sits at the page origin: client = world + 40. */
const pointer = async (type: string, wx: number, wy: number, o: PointerEventInit = {}) => {
  await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: wx + 40, clientY: wy + 40, bubbles: true, button: 0, pointerId: 1, ...o })); });
};
const drag = async (from: [number, number], to: [number, number]) => {
  await pointer("pointerdown", ...from);
  await pointer("pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
  await pointer("pointermove", ...to);
  await pointer("pointerup", ...to);
  await tick();
};
const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) ?? null;
/** A row of Layers by its visible words; for a screen reader it goes on with the frame it is in. */
const layerRow = (label: string) => [...host.querySelectorAll<HTMLButtonElement>(".layers button")].find((b) => b.querySelector(".layer-name")?.textContent === label) ?? null;
const tab = (label: string) => [...host.querySelectorAll('button[role="tab"]')].find((b) => b.textContent === label) ?? null;
const click = async (b: Element | null) => { expect(b).toBeTruthy(); await act(async () => { (b as HTMLElement).click(); }); await tick(); };
/** A toolbar control as a person reaches it: on the bar, or a row of the shape picker or the More menu. */
const reachButton = async (label: string) => button(label) ?? await reach(label, host);
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...o })); }); await tick(); };
// A stroked edge is drawn on the middle of its screen pixel (render.ts `crispRect`): the pixel is where the shape is.
const rectsDrawn = () => drawn.filter((d) => d[0] === "rect").map((d) => d.slice(1).map((v) => Math.floor(v as number)));
const peerOf = (room: CanvasRoom, id: string) => room.presence().find((p) => p.id === id);

describe("Canvas in a team workspace", () => {
  it("clears a teammate's drag preview without saving when Canvas loses the active pointer capture", async () => {
    const asha = await teammate();
    const shape = "asha1:1";
    await asha.update(shape, rect({ x: 100, y: 100 }));
    await mount(teamScope("member"));
    const preview = () => {
      const me = peerOf(asha, "usr_me");
      return me ? canvasRules.liveDrag(me) : null;
    };
    const before = net.log.length;
    const event = (type: string, x: number, y: number) => new PointerEvent(type,
      { clientX: x + 40, clientY: y + 40, bubbles: true, button: 0, pointerId: 1 });
    await act(() => {
      canvas().dispatchEvent(event("pointerdown", 140, 125));
      canvas().dispatchEvent(event("pointermove", 200, 145));
    });
    await waitFor(() => expect(preview()).toMatchObject({ ids: [shape], dx: 60, dy: 20 }));
    expect(asha.get(shape)?.value).toMatchObject({ x: 100, y: 100 });
    await pointer("lostpointercapture", 200, 145, { pointerId: 2 });
    expect(preview()).toMatchObject({ ids: [shape], dx: 60, dy: 20 });
    await act(() => {
      canvas().dispatchEvent(event("lostpointercapture", 200, 145));
      canvas().dispatchEvent(event("pointerup", 200, 145));
    });
    await waitFor(() => expect(preview()).toBeNull());
    expect(asha.get(shape)?.value).toMatchObject({ x: 100, y: 100 });
    expect(net.log).toHaveLength(before);
    await drag([140, 125], [200, 145]);
    await waitFor(() => expect(asha.get(shape)?.value).toMatchObject({ x: 160, y: 120 }));
    await pointer("lostpointercapture", 200, 145);
    expect(asha.get(shape)?.value).toMatchObject({ x: 160, y: 120 });
    expect(net.log).toHaveLength(before + 1);
    await act(() => {
      canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: 240, clientY: 185, bubbles: true }));
    });
    const editor = host.querySelector<HTMLTextAreaElement>("textarea.text-edit");
    expect(editor).toBeTruthy();
    await pointer("lostpointercapture", 200, 145);
    expect(host.querySelector("textarea.text-edit")).toBe(editor);
    expect(net.log).toHaveLength(before + 1);
  });

  it("discards the old selection and undo stack when an identical canvas replaces this one", async () => {
    await mount(teamScope("member"));
    await click(tab("Rectangle"));
    await drag([10, 20], [130, 100]);
    await waitFor(() => expect(button("Undo")?.disabled).toBe(false));
    expect(canvas().getAttribute("aria-label")).toContain("1 selected");
    const count = net.log.length;
    net.replace();
    await waitFor(() => expect(button("Undo")?.disabled).toBe(true));
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape");
    expect(net.log.length).toBe(count);
  });

  it.each([
    { input: "pixel", mode: 0, deltaX: 80, deltaY: 48, panX: 80, panY: 48 },
    { input: "line", mode: 1, deltaX: 5, deltaY: 3, panX: 80, panY: 48 },
    { input: "page", mode: 2, deltaX: 1, deltaY: 1, panX: 800, panY: 600 },
  ])("pans by the actual $input wheel unit before the next board selection", async ({ mode, deltaX, deltaY, panX, panY }) => {
    const asha = await teammate();
    await asha.batch([
      { op: "set", id: "asha1:1", value: rect({ x: 90, y: 90, w: 20, h: 20, parent: { id: "root", pos: "A" } }), ifSeq: 0 },
      { op: "set", id: "asha1:2", value: rect({ x: 90 + panX, y: 90 + panY, w: 20, h: 20, parent: { id: "root", pos: "B" } }), ifSeq: 0 },
    ]);
    await mount(teamScope("member"));
    const before = net.log.length;
    const wheel = new WheelEvent("wheel", { deltaMode: mode, deltaX, deltaY, bubbles: true, cancelable: true });
    await act(() => { canvas().dispatchEvent(wheel); });
    expect(wheel.defaultPrevented).toBe(true);
    await pointer("pointerdown", 100, 100);
    await pointer("pointerup", 100, 100);
    await click(await reachButton("Layers"));
    expect([...host.querySelectorAll<HTMLButtonElement>('.layers button[aria-pressed="true"]')].map(b => b.dataset.layerId)).toEqual(["asha1:2"]);
    expect(net.log).toHaveLength(before);
  });

  it("leaves Space for a focused Layers button and still pans on the Canvas", async () => {
    const asha = await teammate();
    await asha.batch([
      { op: "set", id: "asha1:1", value: rect({ parent: { id: "root", pos: "A" } }), ifSeq: 0 },
      { op: "set", id: "asha1:2", value: rect({ kind: "ellipse", parent: { id: "root", pos: "B" }, x: 200 }), ifSeq: 0 },
    ]);
    await mount(teamScope("member"));
    await click(await reachButton("Layers"));
    const layer = must(host.querySelector<HTMLButtonElement>('.layers [data-layer-id="asha1:2"]'), "exact ellipse layer");
    const writes = net.log.length;
    const space = (type = "keydown") => new KeyboardEvent(type, { key: " ", code: "Space", bubbles: true, cancelable: true });
    layer.focus();
    const activate = space();
    await act(() => { layer.dispatchEvent(activate); layer.dispatchEvent(space("keyup")); });
    expect(activate.defaultPrevented, "the board must leave the layer button's native Space activation alone").toBe(false);
    // Happy DOM does not synthesize the browser's Space-to-click action; exercise the same button handler separately.
    await click(layer);
    expect(document.activeElement).toBe(layer);
    expect(layer.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelectorAll('.layers [aria-pressed="true"]')).toHaveLength(1);
    expect(net.log).toHaveLength(writes);

    await click(button("Rectangle"));
    canvas().focus();
    const pan = space();
    await act(() => { canvas().dispatchEvent(pan); });
    expect(pan.defaultPrevented).toBe(true);
    await drag([400, 280], [480, 360]);
    expect(net.log, "a Space-drag must pan, not draw a shared shape").toHaveLength(writes);
    await act(() => { canvas().dispatchEvent(space("keyup")); });
    await drag([400, 280], [480, 360]);
    await waitFor(() => expect(net.log).toHaveLength(writes + 1));
  });

  it("keeps Layers keyboard focus usable when a teammate removes the focused shape", async () => {
    const asha = await teammate();
    await asha.batch([
      { op: "set", id: "asha1:1", value: rect({ parent: { id: "root", pos: "A" } }), ifSeq: 0 },
      { op: "set", id: "asha1:2", value: rect({ kind: "ellipse", parent: { id: "root", pos: "B" } }), ifSeq: 0 },
    ]);
    await mount(teamScope("member"));
    const toggle = must(button("More"));
    await click(await reachButton("Layers"));
    const rows = () => [...host.querySelectorAll<HTMLButtonElement>(".layers button[data-layer-id]")];
    const [lost, kept] = rows();
    expect(lost.textContent).toBe("Ellipse");
    expect(kept.textContent).toBe("Rectangle");
    lost.focus();
    await click(lost);
    expect(document.activeElement).toBe(lost);
    expect(lost.getAttribute("aria-pressed")).toBe("true");

    const before = net.log.length;
    await act(async () => { await asha.remove("asha1:2"); });
    await waitFor(() => expect(rows()).toEqual([kept]));
    expect(document.activeElement, "focus must move to the surviving row, not the document").toBe(kept);
    expect(kept.getAttribute("aria-pressed")).toBe("false");
    expect(net.log.length).toBe(before + 1);
    await act(async () => { await asha.remove("asha1:1"); });
    await waitFor(() => expect(rows()).toHaveLength(0));
    expect(document.activeElement).toBe(canvas());
    expect(net.log.length).toBe(before + 2);

    // If focus had already moved out of Layers, another teammate edit cannot pull it back.
    await act(async () => { await asha.update("asha1:3", rect()); });
    await waitFor(() => expect(rows()).toHaveLength(1));
    rows()[0].focus();
    toggle.focus();
    await act(async () => { await asha.remove("asha1:3"); });
    await waitFor(() => expect(rows()).toHaveLength(0));
    expect(document.activeElement).toBe(toggle);
    expect(net.log.length).toBe(before + 4);
  });


  it.each([false, true])("keeps Layers search usable when a focused match is renamed (outside focus: %s)", async outside => {
    const asha = await teammate();
    const id = "asha1:2";
    await asha.batch([
      { op: "set", id: "asha1:1", value: rect({ text: "Other outline", parent: { id: "root", pos: "A" } }), ifSeq: 0 },
      { op: "set", id, value: rect({ text: "Launch outline", parent: { id: "root", pos: "B" } }), ifSeq: 0 },
    ]);
    await mount(teamScope("member"));
    const more = must(button("More"));
    await click(await reachButton("Layers"));
    const search = must(host.querySelector<HTMLInputElement>('input[aria-label="Find a layer"]'));
    const match = () => host.querySelector<HTMLButtonElement>('.layers button[data-layer-id="asha1:2"]');
    search.focus();
    await act(() => { search.value = "launch"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    const old = must(match());
    old.focus();
    await click(old);
    if (outside) more.focus();
    const before = net.log.length;
    const start = must(asha.get(id));
    await act(async () => { await asha.update(id, { ...start.value, text: "Pricing outline" }, { ifSeq: start.seq }); });
    await waitFor(() => expect(match()).toBeNull());
    expect(host.textContent).toContain("No matching layers");
    expect(old.isConnected).toBe(false);
    expect(search.value).toBe("launch");
    expect(net.log).toHaveLength(before + 1);
    expect(document.activeElement).toBe(outside ? more : search);
    if (!outside) {
      await act(() => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
      expect(search.value).toBe("");
      expect(match()?.textContent).toBe("Rectangle: Pricing outline");
      expect(match()?.getAttribute("aria-pressed")).toBe("true");
      expect(document.activeElement).toBe(search);
      expect(net.log).toHaveLength(before + 1);
    }
  });

  it("keeps Layers search clearable when a teammate deletes the last matching layer", async () => {
    const asha = await teammate();
    await asha.batch([
      { op: "set", id: "asha1:1", value: rect({ text: "Review outline" }), ifSeq: 0 },
      { op: "set", id: "asha1:2", value: rect({ text: "Launch outline", parent: { id: "root", pos: "B" } }), ifSeq: 0 },
    ]);
    await mount(teamScope("viewer"));
    await click(await reachButton("Layers"));
    const search = must(host.querySelector<HTMLInputElement>('input[aria-label="Find a layer"]'));
    search.focus();
    await act(() => { search.value = "Launch"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    const before = net.log.length;
    await act(async () => { await asha.remove("asha1:2"); });
    await waitFor(() => expect(host.textContent).toContain("No matching layers"));
    expect(host.querySelector('input[aria-label="Find a layer"]')).toBe(search);
    expect(document.activeElement).toBe(search);
    await act(() => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(search.value).toBe("");
    expect(document.activeElement).toBe(search);
    const remaining = must(host.querySelector<HTMLButtonElement>('.layers button[data-layer-id="asha1:1"]'));
    expect(remaining.textContent).toBe("Rectangle: Review outline");
    expect(remaining.getAttribute("aria-pressed")).toBe("false");
    await act(() => remaining.focus());
    expect(document.activeElement).toBe(remaining);
    expect(search.isConnected).toBe(false);
    expect(net.log.slice(before).map(o => o.op === "del" && o.id)).toEqual(["asha1:2"]);
  });

  it("uses the live Layers selection when a teammate deletes the previously selected shape during Shift-click", async () => {
    const asha = await teammate();
    const removed = "asha1:1", survivor = "asha1:2", third = "asha1:3";
    await asha.batch([
      { op: "set", id: removed, value: rect({ parent: { id: "root", pos: "A" } }), ifSeq: 0 },
      { op: "set", id: survivor, value: rect({ parent: { id: "root", pos: "B" } }), ifSeq: 0 },
      { op: "set", id: third, value: rect({ parent: { id: "root", pos: "C" } }), ifSeq: 0 },
    ]);
    const open = net.driver;
    let onRemoval: (() => void) | undefined, races = 0;
    vi.spyOn(net, "driver").mockImplementation(ctx => {
      const driver = open(ctx);
      if (ctx.room !== "canvas" || ctx.scope.self?.id !== "usr_me") return driver;
      return { ...driver, listen(next) {
        return driver.listen(event => {
          next(event);
          if (event.k !== "ops" || !event.ops.some(op => op.op === "del" && op.id === removed) || !onRemoval) return;
          const shiftClick = onRemoval;
          onRemoval = undefined;
          races++;
          shiftClick();
        });
      } };
    });
    await mount(teamScope("member"));
    await click(await reachButton("Layers"));
    const layer = (id: string) => must(host.querySelector<HTMLButtonElement>('.layers [data-layer-id="' + id + '"]'));
    const selected = () => [...host.querySelectorAll<HTMLButtonElement>('.layers button[aria-pressed="true"]')].map(row => row.dataset.layerId);
    const shift = (row: HTMLButtonElement) => row.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
    await click(layer(removed));
    expect(selected()).toEqual([removed]);
    const stillHere = layer(survivor);
    onRemoval = () => shift(stillHere); // The clicked row survives; only the old selection is gone.
    const writes = net.log.length;
    await act(async () => { await asha.remove(removed); });
    expect(races).toBe(1);
    expect(canvas().getAttribute("aria-label"), "a stale layer event must not resurrect a deleted selection").toBe("Canvas with 2 shapes, 1 selected");
    expect(selected()).toEqual([survivor]);

    await act(() => { shift(layer(third)); });
    expect(new Set(selected())).toEqual(new Set([survivor, third]));
    await act(() => { shift(layer(survivor)); });
    expect(selected()).toEqual([third]);
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected");
    expect(net.log).toHaveLength(writes + 1); // The teammate's removal is the only board write.
  });

  it.each(["single frame", "mixed selection"] as const)("does not copy a stale link after a confirmed teammate deletion (%s)", async which => {
    const asha = await teammate(), removed = "asha1:1", survivor = "asha1:2";
    await asha.batch([
      { op: "set", id: removed, value: rect({ kind: "frame", text: "Original frame", parent: { id: "root", pos: "A" } }), ifSeq: 0 },
      { op: "set", id: survivor, value: rect({ text: "Retained selection", parent: { id: "root", pos: "B" }, x: 400 }), ifSeq: 0 },
    ]);
    const driverFor = net.driver;
    let receiveDelete: (() => void) | undefined, raced = 0;
    vi.spyOn(net, "driver").mockImplementation(ctx => {
      const driver = driverFor(ctx);
      if (ctx.room !== "canvas" || ctx.scope.self?.id !== "usr_me") return driver;
      return { ...driver, listen(next) {
        return driver.listen(event => {
          next(event);
          if (!receiveDelete || event.k !== "ops" || !event.ops.some(op => op.op === "del" && op.id === removed)) return;
          const clickPainted = receiveDelete;
          receiveDelete = undefined;
          raced++;
          clickPainted();
        });
      } };
    });
    let appRoom: CanvasRoom | undefined;
    await mount(teamScope("member"), c => {
      const open = c.collab.room.bind(c.collab);
      c.collab.room = (async (name, opts) => {
        const room = await open(name, opts);
        if (name === "canvas") appRoom = room as unknown as CanvasRoom;
        return room;
      }) as MiniCollab["room"];
    });
    await click(await reachButton("Layers"));
    const layer = (id: string) => must(host.querySelector<HTMLButtonElement>(`.layers [data-layer-id="${id}"]`));
    await click(layer(removed));
    if (which === "mixed selection") {
      await act(() => { layer(survivor).dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true })); });
    }
    const triggerLabel = which === "single frame" ? "Copy link to this frame" : "Copy link to selection";
    await waitFor(() => expect(button(triggerLabel)).toBeTruthy());
    const painted = must(button(triggerLabel));
    const writeText = vi.fn(async (_text: string) => undefined);
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      const before = net.log.length;
      receiveDelete = () => {
        expect(must(appRoom).get(removed)).toBeUndefined();
        expect(painted.isConnected).toBe(true);
        painted.click();
      };
      await act(async () => { await asha.remove(removed); });
      await tick();
      expect(raced).toBe(1);
      expect(net.log).toHaveLength(before + 1);
      expect(writeText).not.toHaveBeenCalled();
      const problem = which === "single frame" ? "That frame is no longer on this board." : "The selection changed.";
      expect(host.querySelector(".toast-wrap")?.textContent).toContain(problem);
      await click(layer(survivor));
      await click(button("Copy link to selection"));
      expect(writeText).toHaveBeenCalledTimes(1);
      const link = must(writeText.mock.calls[0]?.[0]);
      expect(new URL(link).searchParams.get("go")).toBe(survivor);
      expect(net.log).toHaveLength(before + 1);
    } finally {
      if (original) Object.defineProperty(navigator, "clipboard", original);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it.each(["before a checkpoint", "after a checkpoint", "unrelated color", "unrelated color after a checkpoint"] as const)(
    "preserves a teammate's edit when rectangle resize sees %s", async change => {
      const checkpoint = change.includes("after a checkpoint"), color = change.startsWith("unrelated color");
      const asha = await teammate(), id = "asha1:1";
      await asha.update(id, rect({ x: 100, y: 100 }));
      await mount(teamScope("member"));
      await pointer("pointerdown", 150, 150);
      await pointer("pointerup", 150, 150);
      expect(canvas().getAttribute("aria-label")).toContain("1 selected");
      let clock = performance.now();
      const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
      try {
        const writes = net.log.length;
        await pointer("pointerdown", 200, 150); // East handle, not a drag by the middle.
        if (checkpoint) clock += 300;
        await pointer("pointermove", 235, 150);
        if (checkpoint) {
          await waitFor(() => expect(asha.get(id)?.value).toMatchObject({ w: 135 }));
          expect(net.log).toHaveLength(writes + 1);
          await pointer("pointermove", 245, 150);
        } else {
          expect(net.log).toHaveLength(writes);
        }
        const before = must(asha.get(id), "current teammate rectangle");
        const theirs = { ...before.value, ...(color ? { stroke: "danger" as const } : { w: 155 }) };
        const beforePeer = net.log.length;
        await act(async () => { await asha.update(id, theirs, { ifSeq: before.seq }); });
        await tick();
        await pointer(checkpoint && !color ? "pointercancel" : "pointerup", 235, 150);
        await tick(60);
        if (color) {
          expect(asha.get(id)?.value).toMatchObject({ w: checkpoint ? 145 : 135, stroke: "danger" });
          expect(net.log).toHaveLength(beforePeer + 2);
          return;
        }
        expect(asha.get(id)?.value, "an old gesture must not replace the teammate's current geometry").toEqual(theirs);
        expect(net.log).toHaveLength(beforePeer + 1);
        expect(host.textContent).toContain("This shape changed while resizing.");
        await drag([255, 150], [275, 150]);
        await waitFor(() => expect(asha.get(id)?.value).toMatchObject({ w: 175 }));
        expect(net.log).toHaveLength(beforePeer + 2);
        await key("z", { ctrlKey: true });
        await waitFor(() => expect(asha.get(id)?.value).toEqual(theirs));
      } finally { now.mockRestore(); }
    },
  );

  it.each(["short drop", "cancel after a checkpoint"] as const)("preserves a teammate's new frame when retiring a stale %s", async finish => {
    const asha = await teammate(), id = "asha1:2", frame = "asha1:1";
    const shape = rect({ x: 20, y: 30 });
    await asha.batch([
      { op: "arr", key: "coords", value: { relativeAfter: 0 } },
      { op: "set", id: frame, value: rect({ kind: "frame", x: 220, y: 100, w: 260, h: 230 }), ifSeq: 0 },
      { op: "set", id, value: shape, ifSeq: 0 },
    ]);
    await mount(teamScope("member"));
    await waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes"));
    let clock = performance.now();
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    try {
      const checkpoint = finish === "cancel after a checkpoint";
      await pointer("pointerdown", 70, 80);
      if (checkpoint) {
        clock += 300;
        await pointer("pointermove", 100, 80);
        await waitFor(() => expect(asha.get(id)?.value).toMatchObject({ x: 50 }));
      }
      clock += 65;
      await pointer("pointermove", 130, 80);
      await waitFor(() => expect(peerOf(asha, "usr_me")?.live).toMatchObject({ drag: { ids: [id] } }));
      const prior = must(asha.get(id));
      const theirs: Shape = { ...shape, parent: { id: frame, pos: "W" } };
      await act(async () => { await asha.update(id, theirs, { ifSeq: prior.seq }); });
      await tick(60);
      const afterPeer = net.log.length;
      await pointer(checkpoint ? "pointercancel" : "pointerup", 130, 80);
      await tick(60);
      expect(asha.get(id)?.value, "the old drag must not move the shape inside or out of the teammate's new frame").toEqual(theirs);
      expect(net.log).toHaveLength(afterPeer);
      expect(peerOf(asha, "usr_me")?.live).toBeUndefined();
      expect(host.textContent).toContain("The shapes or their frames changed while dragging.");

      // A deliberate new gesture edits the current shape, and Undo keeps the teammate's reparent.
      await drag([290, 180], [325, 180]);
      await waitFor(() => expect(asha.get(id)?.value).not.toEqual(theirs));
      expect(asha.get(id)?.value).toMatchObject({ parent: { id: frame } });
      await click(button("Undo"));
      await waitFor(() => expect(asha.get(id)?.value).toEqual(theirs));
    } finally { now.mockRestore(); }
  });

  it("merges a teammate's same-frame color edit while finishing an ordinary drag", async () => {
    const asha = await teammate(), id = "asha1:1";
    await asha.update(id, rect());
    await mount(teamScope("member"));
    await waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape"));
    let clock = performance.now();
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    try {
      await pointer("pointerdown", 50, 50);
      clock += 70;
      await pointer("pointermove", 80, 50);
      const before = must(asha.get(id));
      await act(async () => { await asha.update(id, { ...before.value, stroke: "danger" }, { ifSeq: before.seq }); });
      await tick();
      await pointer("pointerup", 80, 50);
      await waitFor(() => expect(asha.get(id)?.value).toMatchObject({ x: 30, stroke: "danger" }));
      await waitFor(() => expect(peerOf(asha, "usr_me")?.live).toBeUndefined());
    } finally { now.mockRestore(); }
  });

  it.each([true, false])("preserves a teammate connector edit received during a tip drag (same tip: %s)", async sameTip => {
    const asha = await teammate();
    const [a, b, c] = ["asha1:1", "asha1:2", "asha1:3"] as const;
    for (const [i, id] of [a, b, c].entries()) {
      await asha.update(id, rect({ x: i * 200, parent: { id: "root", pos: must(["A", "B", "C"][i]) } }));
    }
    await mount(teamScope("member"));
    await key("l");
    await drag([50, 50], [250, 50]);
    const line = must(asha.entries().find(e => e.value.kind === "connector"), "connected line");
    expect(line.value).toMatchObject({ from: { shape: a }, to: { shape: b } });
    expect(canvas().getAttribute("aria-label")).toContain("1 selected");

    await pointer("pointerdown", 200, 50);
    await pointer("pointermove", 180, 155);
    const current = line.value as Connector;
    const theirs: Connector = sameTip ? { ...current, to: { shape: c, side: "auto" } } : { ...current, stroke: "danger" };
    const before = net.log.length;
    await act(async () => { await asha.update(line.id, theirs, { ifSeq: line.seq }); });
    await tick();
    await pointer("pointerup", 210, 175);
    await tick(100);
    if (sameTip) {
      expect(asha.get(line.id)?.value, "releasing the old handle must not undo the teammate's destination").toEqual(theirs);
      expect(net.log).toHaveLength(before + 1);
      expect(host.textContent).toContain("Someone moved this connector end. Drag it again from its current position.");
      await drag([400, 50], [250, 195]);
      await waitFor(() => expect(asha.get(line.id)?.value).toMatchObject({ to: { x: 250, y: 195 } }));
      expect(net.log).toHaveLength(before + 2);
      await key("z", { ctrlKey: true });
      await waitFor(() => expect(asha.get(line.id)?.value).toEqual(theirs));
    } else {
      expect(asha.get(line.id)?.value).toMatchObject({ stroke: "danger", to: { x: 210, y: 175 } });
      expect(net.log).toHaveLength(before + 2);
    }
  });
  it("a drawn rectangle reaches a teammate, and theirs shows up here", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect({ x: 300, y: 0 }), ifSeq: 0 }]);
    await mount(teamScope("member"));
    expect(host.querySelector(".collab-pill")?.textContent).toContain("Design");
    // Live is the quiet default: the bar says nothing more than the collab pill does.
    expect(host.querySelector(".bar")?.textContent).not.toContain("Live");
    expect(host.querySelector(".collab-pill")?.getAttribute("data-offline")).toBeNull();
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape");
    await tick(40);
    expect(rectsDrawn()).toContainEqual([300, 0, 100, 100]);

    await click(tab("Rectangle"));
    await drag([10, 20], [130, 100]);
    await tick(150);
    const mine = asha.entries().find((e) => e.id !== "asha1:1");
    expect(mine?.value).toMatchObject({ kind: "rect", x: 10, y: 20, w: 120, h: 80, parent: { id: "root" } });
    expect(need(mine, "mine").id).toMatch(/^[a-z0-9]+:1$/);
    expect(need(mine, "mine").value.parent.pos > need(asha.get("asha1:1"), "asha.get('asha1:1')").value.parent.pos).toBe(true); // drawn in front
    // the tool goes back to Select, with the new shape selected
    expect(host.querySelector('button[role="tab"][aria-selected="true"]')?.textContent).toBe("Select");
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected");
    expect(peerOf(asha, "usr_me")?.selection).toEqual([need(mine, "mine").id]);

    // a teammate's new shape shows up without a reload
    await asha.batch([{ op: "set", id: "asha1:2", value: rect({ kind: "ellipse", x: 500 }), ifSeq: 0 }]);
    await tick();
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 3 shapes, 1 selected");
  });

  /** This board on the SDK's own team driver and its offline queue, with a connection that can be taken away. */
  function away() {
    const scope = teamScope("member");
    const portal = net.driver({ room: "canvas", scope, session: "board", workspace: "ws_1" });
    opened.push(portal);
    const device = fakeKv();
    const writes: WireOp[] = [];
    const resync = new Set<(e: MiniEvent) => void>();
    let offline = false;
    let board!: CanvasRoom;
    const screen = () => mount(scope, ({ collab }) => {
      mocks.kv = device;
      // Exercise the SDK team driver and its outbox. Merely changing the relay status still allows writes.
      const h: CollabHost = {
        kv: device as unknown as CollabHost["kv"], scope: collab.scope, onScope: collab.onScope, appId: () => "dev.mini.canvas",
        hostEvent(type, cb) {
          if (type === "portal.resync") resync.add(cb);
          return () => { resync.delete(cb); };
        },
        async request<T>(method: string, path: string, body?: unknown) {
          if (offline) throw new MiniApiError("network_error", "Disconnected by this fixture");
          if (method === "GET") return await portal.load() as T;
          if (path.includes("/presence")) return {} as T;
          const { ops } = body as { ops: WireOp[] };
          writes.push(...ops);
          return await portal.send(ops) as T;
        },
      };
      const open = collab.room.bind(collab);
      collab.room = (async (name, opts) => {
        if (name !== "canvas") return open(name, opts);
        const room = await createCollabRoom(h, name, opts);
        board = room as unknown as CanvasRoom;
        return room;
      }) as MiniCollab["room"];
    });
    const connection = async (up: boolean) => {
      offline = !up;
      await act(() => {
        for (const cb of resync) cb({ type: "portal.resync", at: Date.now(), data: { orgId: scope.orgId } });
      });
      await waitFor(() => expect(board.status).toBe(up ? "live" : "offline"));
      await waitFor(() => expect(host.querySelector(".bar")?.textContent?.includes("Offline")).toBe(!up));
    };
    return { writes, screen, connection, resync, board: () => board };
  }

  it.each(["same board", "reopened offline"] as const)("sends an offline rectangle once across two reconnects (%s)", async mode => {
    const asha = await teammate();
    await asha.arrange({ coords: { relativeAfter: 0 } });
    const { writes, screen, connection, resync, board: now } = away();
    await screen();
    let board = now();
    await connection(false);
    expect(host.querySelector(".board-offline")?.textContent).toContain("Changes are kept on this device");
    await click(tab("Rectangle"));
    await drag([10, 20], [130, 100]);
    await waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape, 1 selected"));
    const { id, value } = must(board.entries()[0]);
    expect(value).toMatchObject({ kind: "rect", x: 10, y: 20, w: 120, h: 80 });
    if (mode === "reopened offline") {
      await act(() => render(null, host));
      expect(board.status).toBe("closed");
      expect(resync.size).toBe(0);
      drawn.length = 0;
      await screen();
      board = now();
    }
    await waitFor(() => expect(rectsDrawn()).toContainEqual([10, 20, 120, 80]));
    expect(board.status).toBe("offline");
    expect(board.entries()).toMatchObject([{ id, value, pending: true }]);
    expect(asha.entries()).toEqual([]);
    expect(writes).toEqual([]);
    await connection(true);
    await waitFor(() => expect(asha.entries()).toMatchObject([{ id, value }]));
    await waitFor(() => {
      expect(board.get(id)?.seq).toBeGreaterThan(0);
      expect(board.get(id)?.pending).toBeUndefined();
    });
    // Drawn without a connection it is a step like any other: nothing is said to be missing, and Undo is there. A board opened again starts with none.
    expect(button("Undo")?.disabled).toBe(mode !== "same board");
    expect(host.querySelector('[data-mini-region="save-note"]')).toBeNull();
    await connection(false);
    await connection(true);
    expect(writes).toMatchObject([{ op: "set", id, value, ifSeq: 0 }]);
    expect(asha.entries()).toMatchObject([{ id, value }]);
    expect(board.entries()).toMatchObject([{ id, value }]);
  });

  it("a mind map pasted without a connection is on the board, and is not said to be unconfirmed", async () => {
    const asha = await teammate();
    await asha.arrange({ coords: { relativeAfter: 0 } });
    const { screen, connection } = away();
    await screen();
    await connection(false);
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: { getData: (t: string) => (t === "text/plain" ? "- Launch\n  - Venue\n  - Food" : "") } });
    await act(() => { document.body.dispatchEvent(paste); });
    await waitFor(() => expect(canvas().getAttribute("aria-label")).toContain("Canvas with 5 shapes"));
    await waitFor(() => expect(vi.mocked(mini.ui.toast)).toHaveBeenCalledWith("Added a mind map of 3 nodes. The others see it when you are back online."));
    expect(host.querySelector('.toast-wrap:not([data-leaving]) [data-mini-region="mind-paste-status"]')).toBeNull();
    await connection(true);
    await waitFor(() => expect(asha.entries()).toHaveLength(5));
  });

  it("words written without a connection are kept without a warning, and handed back when a teammate wrote there first", async () => {
    const asha = await teammate(), id = "asha1:1";
    await asha.batch([{ op: "arr", key: "coords", value: { relativeAfter: 0 } }, { op: "set", id, value: rect({ kind: "sticky", text: "Venue" }), ifSeq: 0 }]);
    const { screen, connection, board } = away();
    await screen();
    await waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape"));
    await connection(false);
    await act(() => { canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: 50, clientY: 50, bubbles: true })); });
    const field = must(host.querySelector<HTMLTextAreaElement>("textarea.text-edit"));
    await act(() => { field.value = "Venue: the old mill"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await waitFor(() => expect(board().get(id)?.value).toMatchObject({ text: "Venue: the old mill" }));
    await tick(30);
    const kept = () => [...host.querySelectorAll<HTMLTextAreaElement>('textarea[aria-label="Your unsaved shape text"]')].map((x) => x.value);
    expect(kept()).toEqual([]);

    await asha.update(id, rect({ kind: "sticky", text: "The harbour" }), { ifSeq: must(asha.get(id)).seq });
    await connection(true);
    await waitFor(() => expect(kept()).toEqual(["Venue: the old mill"]));
    expect(host.textContent).toContain("You wrote this without a connection, and it could not be added to the board.");
    expect(asha.get(id)?.value).toMatchObject({ text: "The harbour" });
    await waitFor(() => expect(board().get(id)?.value).toMatchObject({ text: "The harbour" }));
  });

  it("a drag travels live on presence and lands as one durable write on release", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect(), ifSeq: 0 }]);
    await mount(teamScope("member"));
    const sent = net.log.length;
    await pointer("pointerdown", 50, 50);
    await pointer("pointermove", 80, 50);
    await pointer("pointermove", 100, 60);
    // Canvas and the SDK throttle independently; wait for the actual peer payload, not their phase at test start.
    await waitFor(() => expect(peerOf(asha, "usr_me")?.live).toEqual({ drag: { ids: ["asha1:1"], dx: 50, dy: 10 } }),
      { timeout: 600, interval: 10 });
    expect(asha.get("asha1:1")?.value).toMatchObject({ x: 0, y: 0 });
    expect(net.log.length).toBe(sent); // nothing numbered while the drag is short

    await pointer("pointerup", 100, 60);
    await tick(150);
    expect(asha.get("asha1:1")?.value).toMatchObject({ x: 50, y: 10 });
    expect(net.log.length).toBe(sent + 1);
    expect(peerOf(asha, "usr_me")?.live).toBeUndefined();

    // and undo puts it back for everyone
    await click(button("Undo"));
    expect(asha.get("asha1:1")?.value).toMatchObject({ x: 0, y: 0 });
    await click(button("Redo"));
    expect(asha.get("asha1:1")?.value).toMatchObject({ x: 50, y: 10 });
  });

  it("Doorway (Labs): teammates step into the people here, their pointer glides in, and a ghost stays when they go", async () => {
    mocks.settings = { labsDoorway: true };
    await mount(teamScope("member"));
    expect(host.querySelector(".door-stack")).toBeNull(); // nobody else here yet
    const asha = await teammate();
    asha.setPresence({ cursor: { x: 10, y: 20 } });
    await tick(150);
    const chip = host.querySelector('.door-stack > li[data-door="enter"] .peer-chip');
    expect(chip?.getAttribute("aria-label")).toBe("Asha (member)");
    expect(host.querySelector(".door-wrap [role=\"status\"]")?.textContent).toBe("Asha joined.");
    const cursor = host.querySelector<HTMLElement>(".door-cursor");
    expect(cursor?.textContent).toContain("Asha");
    net.leave("usr_asha");
    await tick(150);
    expect(host.querySelector('.door-stack > li[data-door="leaving"]')?.getAttribute("aria-hidden")).toBe("true");
    expect(host.querySelector(".door-wrap [role=\"status\"]")?.textContent).toBe("Asha left.");
    expect(host.querySelector(".presence-stack:not(.door-stack)")).toBeNull();
  });

  it("Doorway switched off: the stack and pointers are the ones from before", async () => {
    await mount(teamScope("member"));
    const asha = await teammate();
    asha.setPresence({ cursor: { x: 10, y: 20 } });
    await tick(150);
    expect(host.querySelector(".door-stack, .door-cursor")).toBeNull();
    expect(host.querySelector(".presence-stack")?.textContent).toContain("A");
  });

  it.each(["accepted", "refused", "selection changed"] as const)("waits for the exact shared duplicate before moving the selection (%s)", async result => {
    const asha = await teammate(), first = "asha1:1", other = "asha1:2";
    await asha.update(first, rect());
    await asha.update(other, rect({ x: 400, text: "Other shape" }));
    await mount(teamScope("member"));
    await waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes"));
    await pointer("pointerdown", 50, 50); await pointer("pointerup", 50, 50);
    await waitFor(() => expect(peerOf(asha, "usr_me")?.selection).toEqual([first]));
    const before = net.log.length;
    net.pause();
    try {
      await key("d", { ctrlKey: true });
      await waitFor(() => expect(net.waiting).toBe(1));
      await tick(160);
      expect(peerOf(asha, "usr_me")?.selection, "an unconfirmed duplicate must not become the teammate-visible selection").toEqual([first]);
      expect(asha.entries()).toHaveLength(2);
      await key("d", { ctrlKey: true });
      expect(net.waiting).toBe(1);
      if (result === "selection changed") {
        await pointer("pointerdown", 450, 50); await pointer("pointerup", 450, 50);
        await waitFor(() => expect(peerOf(asha, "usr_me")?.selection).toEqual([other]));
      }
      if (result === "refused") net.refuseAfter(0);
      await act(() => net.resume());
      if (result === "refused") {
        await waitFor(() => expect(host.textContent).toContain("The portal refused these ops"));
        expect(asha.entries()).toHaveLength(2);
        expect(net.log).toHaveLength(before);
        expect(peerOf(asha, "usr_me")?.selection).toEqual([first]);
      } else {
        await waitFor(() => expect(asha.entries()).toHaveLength(3));
        const duplicate = must(asha.entries().find(shape => shape.id !== first && shape.id !== other));
        await waitFor(() => expect(peerOf(asha, "usr_me")?.selection).toEqual([result === "accepted" ? duplicate.id : other]));
        expect(net.log).toHaveLength(before + 1);
      }
    } finally { net.resume(); }
  });

  it("selects a duplicate that waits for a connection, so that the next one goes on from it", async () => {
    const asha = await teammate(), first = "asha1:1";
    await asha.update(first, rect());
    const driver = net.driver;
    let attempts = 0;
    const spy = vi.spyOn(net, "driver").mockImplementation(ctx => {
      const connection = driver(ctx);
      return { ...connection, send: async ops => {
        if (ctx.scope.self?.id === "usr_me" && ops.some(op => op.op === "set" && op.id !== first)) {
          attempts++;
          return { head: asha.get(first)?.seq ?? 0, applied: [], rejected: [], queued: true };
        }
        return connection.send(ops);
      } };
    });
    try {
      await mount(teamScope("member"));
      await waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape"));
      await pointer("pointerdown", 50, 50); await pointer("pointerup", 50, 50);
      await waitFor(() => expect(peerOf(asha, "usr_me")?.selection).toEqual([first]));
      const before = net.log.length;
      await key("d", { ctrlKey: true });
      await waitFor(() => expect(attempts).toBe(1));
      await waitFor(() => { const s = peerOf(asha, "usr_me")?.selection; expect(s).toHaveLength(1); expect(s).not.toEqual([first]); });
      const copy = peerOf(asha, "usr_me")?.selection;
      expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected");
      await key("d", { ctrlKey: true });
      await waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 3 shapes, 1 selected"));
      await waitFor(() => expect(peerOf(asha, "usr_me")?.selection).not.toEqual(copy));
      expect(attempts).toBeGreaterThan(1);
      expect(asha.entries()).toHaveLength(1);
      expect(net.log).toHaveLength(before);
    } finally { spy.mockRestore(); }
  });

  it("a long drag writes at most every 250 ms, as one undo step", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect(), ifSeq: 0 }]);
    await mount(teamScope("member"));
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const sent = net.log.length;
    await pointer("pointerdown", 50, 50);
    for (let i = 1; i <= 12; i++) { now += 50; await pointer("pointermove", 50 + i * 10, 50); }
    expect(net.log.length - sent).toBe(2); // 600 ms of dragging: written at 250 and 500 ms
    expect((asha.get("asha1:1")?.value as Shape | undefined)?.x).toBe(100);
    await pointer("pointerup", 170, 50);
    await tick();
    expect((asha.get("asha1:1")?.value as Shape | undefined)?.x).toBe(120);
    await click(button("Undo"));
    expect((asha.get("asha1:1")?.value as Shape | undefined)?.x).toBe(0);
  });

  it("shows teammates' cursors and their in-flight drags", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect(), ifSeq: 0 }]);
    await mount(teamScope("member"));
    // Nothing changed: nothing is drawn.
    drawn.length = 0;
    await tick(60);
    expect(drawn).toEqual([]);

    asha.setPresence({ cursor: { x: 10, y: 20 }, selection: ["asha1:1"], live: { drag: { ids: ["asha1:1"], dx: 30, dy: 5 } } });
    await tick(150);
    const cursor = host.querySelector<HTMLElement>(".peer-cursor");
    expect(cursor?.textContent).toContain("Asha");
    expect(cursor?.style.transform).toBe("translate(50px, 60px)");
    expect(host.querySelector(".presence-stack")?.textContent).toContain("A");
    expect(rectsDrawn()).toContainEqual([30, 5, 100, 100]);
    expect(drawn.filter((d) => d[0] === "setLineDash").length).toBeGreaterThan(0); // her selection, dotted
    drawn.length = 0;
    asha.setPresence({ live: null });
    await tick(150);
    expect(rectsDrawn()).toContainEqual([0, 0, 100, 100]);
    expect(rectsDrawn()).not.toContainEqual([30, 5, 100, 100]);
  });

  /** Asha's frame at (100, 100) holding two shapes, placed relative to its corner (the room says so). */
  const frameWithTwo = (asha: CanvasRoom) => asha.batch([
    { op: "arr", key: "coords", value: { relativeAfter: 0 } },
    { op: "set", id: "asha1:1", value: rect({ kind: "frame", x: 100, y: 100, w: 300, h: 200 }), ifSeq: 0 },
    { op: "set", id: "asha1:2", value: rect({ x: 20, y: 20, w: 50, h: 50, parent: { id: "asha1:1", pos: "V" } }), ifSeq: 0 },
    { op: "set", id: "asha1:3", value: rect({ x: 100, y: 50, w: 40, h: 40, parent: { id: "asha1:1", pos: "W" } }), ifSeq: 0 },
  ]);
  /** What the canvas draws now. */
  const repaint = async (asha: CanvasRoom) => { drawn.length = 0; asha.setPresence({ cursor: { x: Math.random(), y: 1 } }); await tick(150); return rectsDrawn(); };

  it("moving a frame is one write whatever it holds, and its live drag carries only the frame", async () => {
    const asha = await teammate();
    await frameWithTwo(asha);
    await mount(teamScope("member"));
    expect(await repaint(asha)).toEqual(expect.arrayContaining([[100, 100, 300, 200], [120, 120, 50, 50], [200, 150, 40, 40]]));
    // Select the frame and one of its shapes, then drag by the shape.
    await pointer("pointerdown", 300, 250); await pointer("pointerup", 300, 250);
    await pointer("pointerdown", 130, 130, { shiftKey: true }); await pointer("pointerup", 130, 130);
    expect(canvas().getAttribute("aria-label")).toContain("2 selected");
    const sent = net.log.length;
    await pointer("pointerdown", 130, 130);
    await pointer("pointermove", 160, 140);
    await pointer("pointermove", 180, 150);
    // The last move goes out when the throttle allows, later on a busy machine.
    await vi.waitFor(async () => { await tick(50); expect(peerOf(asha, "usr_me")?.live).toEqual({ drag: { ids: ["asha1:1"], dx: 50, dy: 20 } }); }, { timeout: 3000 });
    await pointer("pointerup", 180, 150);
    await tick(150);
    expect(net.log.slice(sent).map((o) => o.op === "set" && o.id)).toEqual(["asha1:1"]);
    expect(asha.get("asha1:1")?.value).toMatchObject({ x: 150, y: 120 });
    expect(asha.get("asha1:2")?.value).toMatchObject({ x: 20, y: 20, parent: { id: "asha1:1" } });
    const after = await repaint(asha);
    expect(after).toEqual(expect.arrayContaining([[150, 120, 300, 200], [170, 140, 50, 50], [250, 170, 40, 40]]));
    expect(after).not.toContainEqual([120, 120, 50, 50]);
    await click(button("Undo"));
    expect(asha.get("asha1:1")?.value).toMatchObject({ x: 100, y: 100 });
    expect(net.log.length).toBe(sent + 2);
  });

  it("a teammate's live drag of a frame moves what it holds here, from the frame's id alone", async () => {
    const asha = await teammate();
    await frameWithTwo(asha);
    await mount(teamScope("member"));
    asha.setPresence({ live: { drag: { ids: ["asha1:1"], dx: 30, dy: 5 } } });
    await tick(150);
    expect(rectsDrawn()).toEqual(expect.arrayContaining([[130, 105, 300, 200], [150, 125, 50, 50], [230, 155, 40, 40]]));
    // A peer that also lists a shape inside the frame does not move it twice.
    drawn.length = 0;
    asha.setPresence({ live: { drag: { ids: ["asha1:2", "asha1:1"], dx: 30, dy: 5 } } });
    await tick(150);
    expect(rectsDrawn()).toContainEqual([150, 125, 50, 50]);
    expect(rectsDrawn()).not.toContainEqual([180, 130, 50, 50]);
  });

  it("shapes drawn, resized and written inside a frame are stored relative to it", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect({ kind: "frame", x: 100, y: 100, w: 300, h: 200 }), ifSeq: 0 }]);
    await mount(teamScope("member"));
    await click(tab("Rectangle"));
    await drag([150, 150], [210, 190]);
    await tick(150);
    const mine = () => need(asha.entries().find((e) => e.value.kind === "rect"), "asha.entries().find((e) => e.value.kind === 'rect'");
    expect(mine().value).toMatchObject({ parent: { id: "asha1:1" }, x: 50, y: 50, w: 60, h: 40 });
    // Resizing by a handle works in canvas coordinates and stores the frame's.
    await drag([210, 190], [230, 200]);
    await tick(150);
    expect(mine().value).toMatchObject({ x: 50, y: 50, w: 80, h: 50 });
    await drag([150, 150], [140, 145]); // the top-left handle moves the corner
    await tick(150);
    expect(mine().value).toMatchObject({ x: 40, y: 45, w: 90, h: 55 });
    await drag([185, 172], [175, 167]);
    await tick(150);
    expect(mine().value).toMatchObject({ parent: { id: "asha1:1" }, x: 30, y: 40, w: 90, h: 55 });
    // The text field opens over a text shape inside the frame, at its place on the canvas (lifted by the field's half
    // leading, 2.4 at this zoom, so its words sit where the board draws them).
    await click(tab("Text"));
    await pointer("pointerdown", 200, 220); await pointer("pointerup", 200, 220);
    await tick();
    const field = need(host.querySelector<HTMLTextAreaElement>("textarea.text-edit"), "host.querySelector<HTMLTextAreaElement>('textarea.");
    expect([field.style.left, field.style.top]).toEqual(["240px", "257.6px"]);
    await act(async () => { field.value = "Inside"; field.dispatchEvent(new Event("input", { bubbles: true })); leave(field); });
    await tick(150);
    expect(asha.entries().find((e) => e.value.kind === "text")?.value).toMatchObject({ parent: { id: "asha1:1" }, x: 100, y: 120, text: "Inside" });
  });

  it.each([
    ["existing label", "First shared label", "rect"],
    ["existing blank text", "", "text"],
  ] as const)("does not restore untouched on-canvas %s over a teammate's edit", async (_name, initial, kind) => {
    const asha = await teammate();
    const id = "asha1:1";
    const original = rect({ kind, text: initial });
    await asha.update(id, original);
    const client = fakeCollab(teamScope("member"), net);
    const open = client.collab.room.bind(client.collab);
    let mine: CanvasRoom | undefined;
    client.collab.room = (async (name, opts) => {
      const room = await open(name, opts);
      if (name === "canvas") mine = room as unknown as CanvasRoom;
      return room;
    }) as MiniCollab["room"];
    mocks.collab = client.collab;
    await act(() => { render(<App />, host); });
    await waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape"));

    const editor = () => host.querySelector<HTMLTextAreaElement>("textarea.text-edit");
    const edit = async () => {
      await act(() => { canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: 90, clientY: 90, bubbles: true })); });
      return must(editor(), "on-canvas Text editor");
    };
    const first = await edit();
    expect(first.value).toBe(initial);
    await act(async () => { await asha.update(id, { ...original, text: "Asha’s newer wording" }); });
    await waitFor(() => expect(mine?.get(id)?.value).toMatchObject({ text: "Asha’s newer wording" }));
    expect(first.value).toBe(initial);
    const writes = net.log.length;

    await act(() => { leave(first); });
    await tick(60);
    expect(editor()).toBeNull();
    expect(net.log, "leaving an untouched text editor must not send a write").toHaveLength(writes);
    expect(asha.get(id)?.value).toMatchObject({ text: "Asha’s newer wording" });

    const fresh = await edit();
    expect(fresh.value).toBe("Asha’s newer wording");
    await act(() => {
      fresh.value = kind === "text" ? "" : "My deliberate wording";
      fresh.dispatchEvent(new Event("input", { bubbles: true }));
      leave(fresh);
    });
    if (kind === "text") await waitFor(() => expect(asha.get(id)).toBeUndefined());
    else await waitFor(() => expect(asha.get(id)?.value).toMatchObject({ text: "My deliberate wording" }));
    expect(net.log).toHaveLength(writes + 1);
  });

  it.each([["a rectangle", {}], ["a mind map node", { mind: {} }]] as const)("hands back words longer than %s holds, all of them, and says why", async (_what, extra) => {
    const asha = await teammate(), id = "asha1:1", original = rect({ text: "Short", ...extra });
    await asha.update(id, original);
    mocks.collab = fakeCollab(teamScope("member"), net).collab;
    await act(() => { render(<App />, host); });
    await waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape"));
    await act(() => { canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: 90, clientY: 90, bubbles: true })); });
    const field = must(host.querySelector<HTMLTextAreaElement>("textarea.text-edit"), "on-canvas Text editor"), long = "word ".repeat(900).trim();
    await act(() => { field.value = long; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { leave(field); });
    await tick(50);
    const note = must(host.querySelector('section[aria-label="Unsaved shape edit"]'), "the unsaved text note");
    expect(note.textContent).toContain("at most 4000 characters");
    expect(note.querySelector("textarea")?.value).toBe(long);
    expect(asha.get(id)?.value).toMatchObject({ text: "Short" });
  });

  it.each(["dismiss", "replace board"] as const)("keeps a conflicting on-canvas label draft private through %s", async exit => {
    const asha = await teammate();
    const id = "asha1:1";
    const original = rect({ text: "First shared label" });
    await asha.update(id, original);
    const client = fakeCollab(teamScope("member"), net);
    const open = client.collab.room.bind(client.collab);
    let mine: CanvasRoom | undefined;
    client.collab.room = (async (name, opts) => {
      const room = await open(name, opts);
      if (name === "canvas") mine = room as unknown as CanvasRoom;
      return room;
    }) as MiniCollab["room"];
    mocks.collab = client.collab;
    await act(() => { render(<App />, host); });
    await waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape"));

    const editor = () => host.querySelector<HTMLTextAreaElement>("textarea.text-edit");
    const copy = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your unsaved shape text"]');
    const edit = async () => {
      await act(() => { canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: 90, clientY: 90, bubbles: true })); });
      return must(editor(), "on-canvas Text editor");
    };
    const field = await edit();
    const draft = "  My edited label\nwith exact spacing  ";
    await act(() => {
      field.value = draft;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { await asha.update(id, { ...original, text: "The teammate’s newer text" }); });
    await waitFor(() => expect(mine?.get(id)?.value).toMatchObject({ text: "The teammate’s newer text" }));
    const writes = net.log.length;

    await act(() => { leave(field); });
    await tick(50);
    expect(net.log, "closing a conflicting text editor must not send a write").toHaveLength(writes);
    expect(asha.get(id)?.value).toMatchObject({ text: "The teammate’s newer text" });
    expect(editor()).toBeNull();
    expect(copy()?.value).toBe(draft);
    expect(copy()?.readOnly).toBe(true);

    // After reviewing the current shape, the person can deliberately draft a new label.
    const fresh = await edit();
    expect(fresh.value).toBe("The teammate’s newer text");
    await act(() => {
      fresh.value = "A new reviewed label";
      fresh.dispatchEvent(new Event("input", { bubbles: true }));
      leave(fresh);
    });
    await waitFor(() => expect(asha.get(id)?.value).toMatchObject({ text: "A new reviewed label" }));
    expect(net.log).toHaveLength(writes + 1);
    expect(copy()?.value).toBe(draft);
    if (exit === "dismiss") await click(button("Dismiss unsaved text"));
    else await act(() => net.replace());
    await waitFor(() => expect(copy()).toBeNull());
    expect(net.log).toHaveLength(writes + 1);
  });

  it("keeps both private on-canvas drafts when two teammates’ text edits conflict in succession", async () => {
    const asha = await teammate();
    const shapes = [
      { id: "asha1:1", x: 60, text: "Original first label" },
      { id: "asha1:2", x: 260, text: "Original second label" },
    ];
    for (const shape of shapes) await asha.update(shape.id, rect({ kind: "text", x: shape.x, y: 60, text: shape.text, fill: "none", stroke: "none" }));
    let mine: CanvasRoom | undefined;
    await mount(teamScope("member"), client => {
      const open = client.collab.room.bind(client.collab);
      client.collab.room = (async (name, opts) => {
        const room = await open(name, opts);
        if (name === "canvas") mine = room as unknown as CanvasRoom;
        return room;
      }) as MiniCollab["room"];
    });
    await waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes"));
    const copies = () => [...host.querySelectorAll<HTMLTextAreaElement>('textarea[aria-label="Your unsaved shape text"]')];
    const first = "  First private words\nexactly  ", second = "Second private words";
    for (const [index, shape] of shapes.entries()) {
      await act(() => { canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: shape.x + 80, clientY: 125, bubbles: true })); });
      const field = must(host.querySelector<HTMLTextAreaElement>("textarea.text-edit"));
      await act(() => {
        field.value = index ? second : first;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const current = must(asha.get(shape.id)), text = `Peer's revised label ${index + 1}`;
      await act(async () => { await asha.update(shape.id, { ...current.value, text }, { ifSeq: current.seq }); });
      await waitFor(() => expect(mine?.get(shape.id)?.value.text).toBe(text));
      const beforeBlur = net.log.length;
      await act(() => { leave(field); });
      expect(net.log).toHaveLength(beforeBlur);
    }
    // The notes share one slot: the first copy shows, the second waits behind "Show 1 more note".
    expect(copies().map(field => field.value)).toEqual([first]);
    await click(button("Show 1 more note"));
    expect(copies().map(field => field.value)).toEqual([first, second]);
    expect(copies().every(field => field.readOnly)).toBe(true);
    const beforeDismiss = net.log.length;
    const firstDismiss = must(copies()[0]?.closest("section")?.querySelector("button"));
    await click(firstDismiss);
    expect(copies().map(field => field.value)).toEqual([second]);
    await act(() => firstDismiss.click());
    expect(copies().map(field => field.value)).toEqual([second]);
    await act(() => net.replace());
    await waitFor(() => expect(copies()).toEqual([]));
    expect(net.log).toHaveLength(beforeDismiss);
  });

  it.each([[true, true], [true, false], [false, true]])("recovers only changed private inline text on shape removal (edited %s, foreground %s)", async (edited, foreground) => {
    vi.spyOn(document, "hasFocus").mockReturnValue(foreground);
    const asha = await teammate();
    const id = "asha1:1";
    await asha.update(id, rect({ text: "Shared label" }));
    await mount(teamScope("member"));
    await waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape"));
    await act(() => { canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: 90, clientY: 90, bubbles: true })); });
    const editor = () => host.querySelector<HTMLTextAreaElement>("textarea.text-edit");
    const field = must(editor());
    field.focus();
    expect(document.activeElement).toBe(field);
    const draft = "  My unfinished words\nexactly  ";
    const beforeDelete = net.log.length;
    await act(async () => {
      if (edited) {
        field.value = draft;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
      await asha.remove(id);
    });
    await waitFor(() => expect(editor()).toBeNull());
    const copy = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your unsaved shape text"]');
    if (edited) {
      expect(copy()?.value).toBe(draft);
      expect(copy()?.readOnly).toBe(true);
      const region = copy()?.closest("section");
      expect(region?.textContent).toContain("removed this shape");
      if (foreground) expect(document.activeElement).toBe(region);
      else expect(document.activeElement).not.toBe(region);
      await click(button("Dismiss unsaved text"));
    }
    expect(copy()).toBeNull();
    expect(asha.get(id)).toBeUndefined();
    expect(net.log).toHaveLength(beforeDelete + 1);
  });

  it("recovers a list typed in the field that shows each look, when a teammate removes the shape", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const asha = await teammate(), id = "asha1:1";
    await asha.update(id, rect({ text: "- one\n- two" }));
    await mount(teamScope("member"));
    await waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape"));
    await act(() => { canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: 90, clientY: 90, bubbles: true })); });
    const editor = () => host.querySelector<HTMLElement>(".words-field");
    const field = must(editor());
    field.focus();
    await act(async () => {
      field.dispatchEvent(Object.assign(new Event("beforeinput", { bubbles: true, cancelable: true }), { inputType: "insertText", data: " more" }));
      await asha.remove(id);
    });
    await waitFor(() => expect(editor()).toBeNull());
    // Typed where the press fell, with nothing that was there replaced.
    const kept = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your unsaved shape text"]')?.value ?? "";
    expect([kept.includes(" more"), kept.replace(" more", "")]).toEqual([true, "- one\n- two"]);
  });

  it("keeps the words being typed on a shape to be copied when their writer may only view from then on", async () => {
    const asha = await teammate();
    const id = "asha1:1";
    await asha.update(id, rect({ text: "Shared label" }));
    const c = await mount(teamScope("member"));
    await act(() => { canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: 90, clientY: 90, bubbles: true })); });
    const editor = () => host.querySelector<HTMLTextAreaElement>("textarea.text-edit");
    const draft = "  My unfinished words\nexactly  ";
    await act(() => { const el = must(editor()); el.value = draft; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { c.setScope(teamScope("viewer")); });
    await tick(40);
    expect(editor()?.value).toBe(draft);
    await act(async () => { must(editor()).blur(); });
    await waitFor(() => expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your unsaved shape text"]')?.value).toBe(draft));
    expect(asha.get(id)?.value).toMatchObject({ text: "Shared label" });
  });

  it("gives back the words being typed on a shape when their writer is taken off the team, and says so", async () => {
    const asha = await teammate();
    const id = "asha1:1";
    await asha.update(id, rect({ text: "Shared label" }));
    await mount(teamScope("member"));
    await act(() => { canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: 90, clientY: 90, bubbles: true })); });
    const draft = "My unfinished words";
    await act(() => { const el = must(host.querySelector<HTMLTextAreaElement>("textarea.text-edit")); el.value = draft; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => net.status("access-removed"));
    await waitFor(() => expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your unsaved shape text"]')?.value).toBe(draft));
    expect(host.textContent).toContain("You can no longer open this board, so your text was not added.");
    expect(host.textContent).toContain("You are no longer on this board. To see it again, ask somebody on the team to add you.");
    expect(host.textContent).not.toContain("Shared label");
    expect(host.textContent).not.toContain("Someone removed this shape");
  });

  it("keeps what was typed on a card to be copied when its writer may only view, and saves it if they may write again", async () => {
    const asha = await teammate();
    const id = "asha1:1";
    await asha.update(id, rect({ card: { as: "part", id: "load", kind: "limit", title: "Load", value: "At most 60%" } }));
    const c = await mount(teamScope("member"));
    await act(() => { canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: 90, clientY: 90, bubbles: true })); });
    await tick(40);
    const form = () => host.querySelector("form.card-edit");
    const value = () => form()?.querySelector<HTMLInputElement>('[data-field="value"]');
    await act(() => { const el = must(value()); el.value = "At most 95%"; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { c.setScope(teamScope("viewer")); });
    await tick(40);
    expect(value()?.value).toBe("At most 95%");
    expect(form()?.textContent).toContain("You can only view this board now, so the change was not kept. Copy what you need, then press Cancel.");
    const keep = () => [...form()?.querySelectorAll("button") ?? []].find((b) => b.textContent === "Keep");
    expect(keep()?.disabled).toBe(true);
    await act(async () => { c.setScope(teamScope("member")); });
    await tick(40);
    expect(keep()?.disabled).toBe(false);
    await act(async () => { form()?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await waitFor(() => expect(asha.get(id)?.value).toMatchObject({ card: { value: "At most 95%" } }));
  });

  it.each(["rect", "text"] as const)("keeps submitted Canvas %s text after a teammate refuses the in-flight write", async (kind) => {
    const asha = await teammate();
    const id = "asha1:1";
    const shape = rect({ kind, text: "Original shared label" });
    await asha.update(id, shape);
    let release!: () => void, writes = 0;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const open = net.driver;
    const draft = "  My submitted text\nexactly  ";
    vi.spyOn(net, "driver").mockImplementation(ctx => {
      const driver = open(ctx);
      return { ...driver, send: async ops => {
        if (ctx.scope.self?.id === "usr_me" && ops.some(op => op.op === "set" && op.id === id && (op.value as Shape).text === draft)) {
          writes++;
          await gate;
        }
        return driver.send(ops);
      } };
    });
    await mount(teamScope("member"));
    await waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape"));
    await act(() => { canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: 90, clientY: 90, bubbles: true })); });
    const editor = () => host.querySelector<HTMLTextAreaElement>("textarea.text-edit");
    const field = must(editor());
    try {
      await act(() => {
        field.value = draft;
        field.dispatchEvent(new Event("input", { bubbles: true }));
        leave(field);
      });
      await waitFor(() => expect(writes).toBe(1));
      expect(editor()).toBeNull();
      expect(host.querySelector('textarea[aria-label="Your unsaved shape text"]')).toBeNull();
      expect(asha.get(id)?.value.text).toBe("Original shared label");
      await act(async () => { await asha.update(id, { ...shape, text: "Teammate's newer confirmed label" }); });
      const afterPeer = net.log.length;
      await act(() => release());
      // The send hit a real shared-board conflict, rather than a mocked UI failure.
      await waitFor(() => expect(host.querySelector(".toast-wrap")?.textContent).toContain("Their change was kept."));
      const copy = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your unsaved shape text"]');
      await waitFor(() => expect(copy()?.value).toBe(draft));
      expect(copy()?.readOnly).toBe(true);
      expect(copy()?.closest("section")?.textContent).toContain("could not confirm");
      expect(asha.get(id)?.value.text).toBe("Teammate's newer confirmed label");
      expect(net.log).toHaveLength(afterPeer);
      expect(writes).toBe(1);
    } finally { release(); }
  });

  it("confirms a new multiline text shape without a recovery copy and keeps one shared undo step", async () => {
    const asha = await teammate();
    await mount(teamScope("member"));
    await click(tab("Text"));
    await pointer("pointerdown", 80, 60); await pointer("pointerup", 80, 60);
    await waitFor(() => expect(asha.entries()).toHaveLength(1));
    const entry = must(asha.entries()[0], "fresh blank text shape");
    const field = must(host.querySelector<HTMLTextAreaElement>("textarea.text-edit"), "new text editor");
    const text = "First line\nSecond line\nThird line";
    await act(() => {
      field.value = text;
      field.dispatchEvent(new Event("input", { bubbles: true }));
      leave(field);
    });
    await waitFor(() => expect(asha.get(entry.id)?.value.text).toBe(text));
    const grown = must(asha.get(entry.id)).value;
    if (!isBox(grown) || !isBox(entry.value) || grown.kind !== "text" || entry.value.kind !== "text") throw new Error("expected a text shape");
    expect(grown.h).toBeGreaterThan(entry.value.h);
    expect(host.querySelector('textarea[aria-label="Your unsaved shape text"]')).toBeNull();
    await key("z", { metaKey: true });
    await waitFor(() => expect(asha.get(entry.id)).toBeUndefined());
  });

  it("still removes a new blank on-canvas text shape when its editor closes untouched", async () => {
    const asha = await teammate();
    await mount(teamScope("member"));
    const writes = net.log.length;
    await click(tab("Text"));
    await pointer("pointerdown", 80, 60); await pointer("pointerup", 80, 60);
    await waitFor(() => expect(asha.entries()).toHaveLength(1));
    const entry = must(asha.entries()[0], "fresh blank text shape");
    expect(entry.value).toMatchObject({ kind: "text", text: "" });
    const field = must(host.querySelector<HTMLTextAreaElement>("textarea.text-edit"), "new text editor");
    expect(field.value).toBe("");
    await act(() => { leave(field); });
    await waitFor(() => expect(asha.entries()).toHaveLength(0));
    expect(net.log.slice(writes)).toEqual([
      expect.objectContaining({ op: "set", id: entry.id }),
      expect.objectContaining({ op: "del", id: entry.id }),
    ]);
  });

  it("concurrent edits of different properties merge; the same property shows a conflict toast", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect(), ifSeq: 0 }]);
    await mount(teamScope("member"));
    asha.setPresence({ cursor: { x: 1, y: 1 } });
    await tick(150);
    await click(await reachButton("Layers"));
    await click(host.querySelector(".layers button"));
    expect(canvas().getAttribute("aria-label")).toContain("1 selected");

    // Asha resizes while my nudge is in flight: both survive
    net.hold("usr_me");
    await asha.batch([{ op: "set", id: "asha1:1", value: { ...(need(asha.get("asha1:1"), "asha.get('asha1:1')").value as Shape), w: 250 }, base: need(asha.get("asha1:1"), "asha.get('asha1:1')").value }]);
    await key("ArrowRight", { shiftKey: true });
    net.release("usr_me");
    await tick();
    expect(asha.get("asha1:1")?.value).toMatchObject({ x: 10, w: 250 });

    // Asha moves it while my nudge is in flight: the same property, so mine is refused and I am told
    net.hold("usr_me");
    await asha.batch([{ op: "set", id: "asha1:1", value: { ...(need(asha.get("asha1:1"), "asha.get('asha1:1')").value as Shape), x: 400 }, base: need(asha.get("asha1:1"), "asha.get('asha1:1')").value }]);
    await key("ArrowRight");
    net.release("usr_me");
    await tick(150);
    expect((asha.get("asha1:1")?.value as Shape | undefined)?.x).toBe(400);
    expect(host.querySelector(".toast-wrap")?.textContent).toContain("Asha changed this shape at the same time. Their change was kept.");
  });

  it("counts connectors and the room's own key against the cap, and refuses a change that does not fit, whole", async () => {
    // The portal counts live entries plus arrangement values, so with the canvas's `coords` key one fewer shape fits.
    const max = COLLAB_LIMITS.roomEntries - 1;
    const asha = await teammate();
    const seed = Array.from({ length: max - 3 }, (_, i) => ({ op: "set" as const, id: `asha1:${i + 1}`, value: rect({ x: 2000 + (i % 50) * 120, y: 2000 + Math.floor(i / 50) * 120 }), ifSeq: 0 }));
    for (let i = 0; i < seed.length; i += 50) await asha.batch(seed.slice(i, i + 50));
    await asha.batch([{ op: "set", id: "asha1:900", value: { kind: "connector", parent: { id: "root", pos: "W" }, from: { shape: "asha1:1", side: "auto" }, to: { shape: "asha1:2", side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "neutral" } as unknown as Shape, ifSeq: 0 }]);
    await mount(teamScope("member"));
    await tick(200);
    const size = () => asha.entries().length;
    const note = () => host.querySelector(".cap-note")?.textContent;
    const toast = () => host.querySelector(".toast-wrap")?.textContent ?? "";
    const full = `This board is full: it holds ${max} shapes and connectors. Delete some to add more.`;
    expect(size()).toBe(max - 2);
    expect(note()).toBeUndefined();
    // Two entries are free. One more shape takes the first.
    await key("r");
    await drag([10, 10], [60, 60]);
    await tick(100);
    expect(size()).toBe(max - 1);
    expect(note()).toBe(`This board holds ${max - 1} of ${max} shapes and connectors. Start another board for more.`);
    // One entry is free: a quick-add needs two (the shape and its line), so none of it is written.
    await key("ArrowRight", { altKey: true });
    await tick(100);
    expect(size()).toBe(max - 1);
    expect(toast()).toContain(full);
    await key("r");
    await drag([110, 110], [160, 160]);
    await tick(100);
    expect(size()).toBe(max);
    expect(note()).toBe(full);
    // Full: the portal would refuse entry number max + 1, so the app does not send it.
    await key("r");
    await drag([210, 210], [260, 260]);
    await tick(100);
    expect(size()).toBe(max);
    // Deleting makes room, a teammate takes it, and the undo that would bring the shape back is refused, not sent.
    await key("Backspace");
    await tick(100);
    expect(size()).toBe(max - 1);
    await asha.batch([{ op: "set", id: "asha1:901", value: rect({ x: 9000 }), ifSeq: 0 }]);
    await tick(100);
    await key("z", { ctrlKey: true });
    await tick(100);
    expect(size()).toBe(max);
    expect(asha.get("asha1:901")).toBeDefined();
    expect(toast()).toContain(full);
  }, 60_000);

  it("an arrow-key nudge moves a shape and never changes its frame; a drag still does", async () => {
    const asha = await teammate();
    await asha.batch([
      { op: "arr", key: "coords", value: { relativeAfter: 0 } },
      { op: "set", id: "asha1:1", value: rect({ kind: "frame", x: 100, y: 100, w: 300, h: 200 }), ifSeq: 0 },
      { op: "set", id: "asha1:2", value: rect({ x: 45, y: 150, w: 50, h: 50, parent: { id: "root", pos: "b" } }), ifSeq: 0 },
      { op: "set", id: "asha1:3", value: rect({ x: 5, y: 20, w: 50, h: 50, parent: { id: "asha1:1", pos: "V" } }), ifSeq: 0 },
    ]);
    await mount(teamScope("member"));
    const at = (id: string) => need(asha.get(id), id).value as Shape & { x: number; y: number };
    const press = async (x: number, y: number) => { await pointer("pointerdown", x, y); await pointer("pointerup", x, y); await tick(); };

    // Outside, nudged until its centre is well inside the frame: it stays on the board.
    await press(70, 175);
    for (let i = 0; i < 4; i++) await key("ArrowRight", { shiftKey: true });
    await tick(150);
    expect(at("asha1:2")).toMatchObject({ parent: { id: "root" }, x: 85, y: 150 });

    // Inside, nudged until it is wholly outside the frame's box: it stays in the frame, at the frame's coordinates.
    await press(110, 130);
    for (let i = 0; i < 6; i++) await key("ArrowLeft", { shiftKey: true });
    await tick(150);
    expect(at("asha1:3")).toMatchObject({ parent: { id: "asha1:1" }, x: -55, y: 20 });

    // Asha moves the frame while my nudge of the shape inside it is in flight: both land, and the shape is still hers.
    net.hold("usr_me");
    await asha.batch([{ op: "set", id: "asha1:1", value: { ...at("asha1:1"), x: 140 }, base: at("asha1:1") }]);
    await key("ArrowDown");
    net.release("usr_me");
    await tick(150);
    expect(at("asha1:1")).toMatchObject({ x: 140, y: 100 });
    expect(at("asha1:3")).toMatchObject({ parent: { id: "asha1:1" }, x: -55, y: 21 });

    // A nudged frame carries what it holds: only the frame is written.
    await press(300, 290);
    await key("ArrowDown", { shiftKey: true });
    await tick(150);
    expect(at("asha1:1")).toMatchObject({ x: 140, y: 110 });
    expect(at("asha1:3")).toMatchObject({ parent: { id: "asha1:1" }, x: -55, y: 21 });

    // Letting go of a drag still puts the shape in the frame under its centre.
    await drag([110, 195], [300, 220]);
    await tick(150);
    expect(at("asha1:2").parent.id).toBe("asha1:1");
  });

  it("a stale delete keeps a teammate's newer edit and creates no undo step", async () => {
    const asha = await teammate();
    await asha.update("asha1:1", rect());
    await mount(teamScope("member"));
    await pointer("pointerdown", 20, 20);
    await pointer("pointerup", 20, 20);
    net.hold("usr_me");
    await asha.update("asha1:1", rect({ x: 300 }));
    await key("Delete");
    net.release("usr_me");
    await tick();
    expect(asha.get("asha1:1")?.value).toMatchObject({ x: 300 });
    expect(button("Undo")?.disabled).toBe(true);
    expect(host.querySelector(".toast-wrap")?.textContent).toContain("It was not deleted, and their change was kept.");
  });

  it("two people who delete the same shape at the same moment are told nothing: it is gone, as both wanted", async () => {
    const asha = await teammate();
    await asha.update("asha1:1", rect());
    await mount(teamScope("member"));
    await pointer("pointerdown", 20, 20);
    await pointer("pointerup", 20, 20);
    net.hold("usr_me");
    await asha.remove("asha1:1");
    await key("Delete");
    net.release("usr_me");
    await tick();
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 0 shapes");
    expect(host.querySelector(".toast-wrap")?.textContent ?? "").not.toContain("Asha");
    expect(host.querySelector(".cap-note")?.textContent ?? "").toBe("");
  });

  it("says that a teammate deleted the shape that was moved at the same moment", async () => {
    const asha = await teammate();
    asha.setPresence({ cursor: { x: 1, y: 1 } });
    await asha.update("asha1:1", rect());
    await mount(teamScope("member"));
    await pointer("pointerdown", 20, 20);
    await pointer("pointerup", 20, 20);
    await tick(300);
    net.hold("usr_me");
    await asha.remove("asha1:1");
    await key("ArrowRight");
    net.release("usr_me");
    await waitFor(() => expect(host.querySelector(".toast-wrap")?.textContent).toContain("Asha deleted this shape at the same time, so your change to it was not kept."));
    expect(asha.get("asha1:1")).toBeUndefined();
  });

  it("undo of a delete cannot overwrite a new version already restored by someone else", async () => {
    const asha = await teammate();
    await asha.update("asha1:1", rect());
    await mount(teamScope("member"));
    await pointer("pointerdown", 20, 20);
    await pointer("pointerup", 20, 20);
    await key("Delete");
    net.hold("usr_me");
    await asha.update("asha1:1", rect({ x: 300 }), { ifSeq: 0 });
    await key("z", { metaKey: true });
    net.release("usr_me");
    await tick();
    expect(asha.get("asha1:1")?.value).toMatchObject({ x: 300 });
    // Redo keeps its place in the toolbar (so the bar never shifts), greyed out while there is nothing to redo.
    expect(button("Redo")?.disabled, "Redo is greyed out when there is nothing to redo").toBe(true);
  });

  it("undo preserves another field and redo refuses a later edit to the same field", async () => {
    const asha = await teammate();
    await asha.update("asha1:1", rect());
    await mount(teamScope("member"));
    await pointer("pointerdown", 20, 20);
    await pointer("pointerup", 20, 20);
    await key("ArrowRight", { shiftKey: true });
    await asha.update("asha1:1", rect({ x: 10, w: 202 }));
    await click(button("Undo"));
    expect(asha.get("asha1:1")?.value).toMatchObject({ x: 0, w: 202 });
    await asha.update("asha1:1", rect({ x: 44, w: 202 }));
    await click(button("Redo"));
    expect(asha.get("asha1:1")?.value).toMatchObject({ x: 44, w: 202 });
    expect(host.querySelector(".toast-wrap")?.textContent).toContain("The newer change was kept");
  });

  it.each([49, 50, 51, 300])("shows a partial frame deletion and undoes only confirmed changes (%i shapes)", async (count) => {
    // The capacity tests use a nine-shape limit. Allow this entire board to be restored.
    vi.spyOn(canvasRules, "ROOM_MAX", "get").mockReturnValue(count);
    const asha = await teammate();
    await asha.batch([
      { op: "arr", key: "coords", value: { relativeAfter: 0 } },
      { op: "set", id: "asha1:1", value: rect({ kind: "frame", w: 500, h: 500 }), ifSeq: 0 },
      ...Array.from({ length: count - 1 }, (_, i) => ({
        op: "set" as const, id: `asha1:${i + 2}`,
        value: rect({ x: 100, y: 100, parent: { id: "asha1:1", pos: "V" } }), ifSeq: 0,
      })),
    ]);
    await mount(teamScope("member"));
    await pointer("pointerdown", 300, 300);
    await pointer("pointerup", 300, 300);
    net.refuseAfter(1);
    await key("Delete");
    const confirmed = Math.min(50, count - 1);
    expect(asha.entries()).toHaveLength(count - confirmed);
    expect(asha.get("asha1:1")?.value.kind).toBe("frame");
    const report = host.querySelector('[data-mini-region="save-note"]');
    expect(report?.textContent).toContain(`Confirmed ${confirmed} of ${count}`);
    // Unconfirmed shapes are listed by name; the id stays only in the title.
    expect(report?.querySelector('details [title="asha1:1"]')?.textContent).toBe("Frame");
    expect(report?.querySelector("details")?.textContent).not.toContain("asha1:1");
    expect(report?.querySelector<HTMLElement>('[aria-label="Unconfirmed shapes"]')?.tabIndex).toBe(0);
    net.refuseAfter(Infinity);
    const sent = net.log.length;
    await click(button("Undo"));
    expect(net.log.length - sent).toBe(confirmed);
    expect(asha.entries()).toHaveLength(count);
    expect(asha.entries().filter((e) => e.value.parent.id === "asha1:1")).toHaveLength(count - 1);
  });

  it("a missing parent after a partial delete never restores children at the root", async () => {
    const asha = await teammate();
    await frameWithTwo(asha);
    await mount(teamScope("member"));
    await pointer("pointerdown", 300, 250);
    await pointer("pointerup", 300, 250);
    net.refuseAfter(1);
    await key("Delete");
    expect(asha.entries()).toHaveLength(1);
    net.refuseAfter(Infinity);
    const frame = must(asha.get("asha1:1")).value;
    await asha.remove("asha1:1");
    await click(button("Undo"));
    expect(asha.entries()).toHaveLength(0);
    expect(host.querySelector(".toast-wrap")?.textContent).toContain("The original frame is missing");
    await asha.update("asha1:1", frame, { ifSeq: 0 });
    await click(button("Undo"));
    expect(asha.entries()).toHaveLength(3);
    expect(asha.get("asha1:2")?.value.parent.id).toBe("asha1:1");
  });

  it("deletes with the keyboard, and undo brings the shape back with its props", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect({ fill: "ok", x: 7 }), ifSeq: 0 }]);
    await mount(teamScope("member"));
    await pointer("pointerdown", 20, 20);
    await pointer("pointerup", 20, 20);
    await key("Delete");
    expect(asha.get("asha1:1")).toBeUndefined();
    await key("z", { metaKey: true });
    expect(asha.get("asha1:1")?.value).toEqual(rect({ fill: "ok", x: 7 }));
  });

  it("an undo issued while the delete is still on its way brings the shape back, and history matches the canvas", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect({ fill: "ok", x: 7 }), ifSeq: 0 }]);
    await mount(teamScope("member"));
    await pointer("pointerdown", 20, 20);
    await pointer("pointerup", 20, 20);
    net.pause(); // the portal has not answered the delete yet
    await key("Delete");
    await key("z", { metaKey: true });
    net.resume();
    await tick(100);
    expect(asha.get("asha1:1")?.value).toEqual(rect({ fill: "ok", x: 7 }));
    expect(host.querySelector("canvas")?.getAttribute("aria-label")).toBe("Canvas with 1 shape");
    expect(button("Undo")?.disabled).toBe(true);
    expect(button("Redo")?.disabled).toBe(false);
    // and redo, issued at once as well, removes it again
    net.pause();
    await key("z", { metaKey: true, shiftKey: true });
    await key("z", { metaKey: true });
    await key("z", { metaKey: true, shiftKey: true });
    net.resume();
    await tick(100);
    expect(asha.get("asha1:1")).toBeUndefined();
    expect(host.querySelector("canvas")?.getAttribute("aria-label")).toBe("Canvas with 0 shapes");
  });

  it("shows the room status, and warns near the room's entry cap", async () => {
    const asha = await teammate();
    // The mocked room takes 10 entries; the canvas's `coords` key is one, so it holds 9 shapes and connectors.
    await asha.batch(Array.from({ length: 8 }, (_, i) => ({ op: "set" as const, id: `asha1:${i + 1}`, value: rect({ x: i * 120 }), ifSeq: 0 })));
    await mount(teamScope("member"));
    expect(host.querySelector(".cap-note")?.textContent).toBe("This board holds 8 of 9 shapes and connectors. Start another board for more.");
    await act(async () => { net.status("offline"); });
    await tick();
    expect(host.querySelector(".bar")?.textContent).toContain("Offline");
    expect(host.querySelector('[aria-live="polite"].sr-only')?.textContent).toContain("Offline.");
    await act(async () => { net.status("live"); });
    await asha.batch([{ op: "set", id: "asha1:9", value: rect({ y: 500 }), ifSeq: 0 }]);
    await tick();
    expect(host.querySelector(".cap-note")?.textContent).toContain("This board is full");
    // a full room takes no new shapes
    await pickShape("Ellipse", host);
    await drag([10, 700], [60, 760]);
    expect(asha.entries()).toHaveLength(9);
    expect(host.querySelector(".toast-wrap")?.textContent).toContain("This board is full");
  });

  it.each(["arrives", "not found", "partly cached", "fully cached", "cancelled"] as const)("checks an uncached teammate link after reconnect (%s)", async outcome => {
    const asha = await teammate();
    await asha.update("asha1:1", rect({ text: "Existing shape" }));
    await mount(teamScope("member"));
    await waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape"));
    await act(() => net.status("offline"));
    await waitFor(() => expect(host.querySelector(".bar")?.textContent).toContain("Offline"));
    net.hold("usr_me");
    if (outcome === "arrives" || outcome === "partly cached" || outcome === "cancelled") await asha.update("asha1:2", rect({ x: 300, text: "Teammate's linked shape" }));
    const writes = net.log.length;
    const clickLink = async () => {
      const params = must(linkParams(outcome === "partly cached" ? ["asha1:1", "asha1:2"] : outcome === "fully cached" ? ["asha1:1"] : ["asha1:2"]));
      await act(() => { for (const receive of mocks.commands) receive({ name: "view.params", args: params }); });
    };
    try {
      await clickLink();
      if (outcome === "fully cached") {
        expect(canvas().getAttribute("aria-label")).toContain("1 selected");
        expect(host.textContent).not.toContain("Waiting to check this Canvas link");
        expect(net.log).toHaveLength(writes);
        return;
      }
      expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape");
      expect(host.textContent).not.toContain(LINK_GONE);
      expect(host.textContent).toContain("Waiting to check this Canvas link after reconnecting.");
      if (outcome === "cancelled") await click(button("Cancel opening link"));
      await act(() => { net.release("usr_me"); net.status("live"); });
      if (outcome === "cancelled") {
        await waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes"));
        expect(host.textContent).not.toContain(LINK_GONE);
      } else if (outcome === "arrives" || outcome === "partly cached") {
        await waitFor(() => expect(canvas().getAttribute("aria-label")).toContain(outcome === "partly cached" ? "2 selected" : "1 selected"));
        expect(host.textContent).not.toContain(LINK_GONE);
      } else {
        await waitFor(() => expect(host.textContent).toContain(LINK_GONE));
        expect(canvas().getAttribute("aria-label")).not.toContain("selected");
      }
      expect(host.textContent).not.toContain("Waiting to check this Canvas link");
      expect(net.log).toHaveLength(writes);
    } finally { net.release("usr_me"); net.status("live"); }
  });


  it.each(["confirmed", "refused"] as const)("keeps the newer inline edit in place when a teammate link reconnects (%s)", async outcome => {
    const asha = await teammate();
    const id = "asha1:1", target = "asha1:2", draft = "My deliberate newer label";
    const original = rect({ text: "Existing shape" });
    await asha.update(id, original);
    let releaseWrite!: () => void, attempts = 0;
    const heldWrite = new Promise<void>(resolve => { releaseWrite = resolve; });
    const open = net.driver;
    vi.spyOn(net, "driver").mockImplementation(ctx => {
      const driver = open(ctx);
      return { ...driver, send: async ops => {
        if (ctx.scope.self?.id === "usr_me" && ops.some(op => op.op === "set" && op.id === id && (op.value as Shape).text === draft)) {
          attempts++;
          await heldWrite;
        }
        return driver.send(ops);
      } };
    });
    await mount(teamScope("member"));
    await waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape"));
    await act(() => net.status("offline"));
    await waitFor(() => expect(host.querySelector(".bar")?.textContent).toContain("Offline"));
    net.hold("usr_me");
    try {
      await asha.update(target, rect({ x: 1600, text: "Teammate's linked shape" }));
      const writes = net.log.length;
      const params = must(linkParams([target]));
      await act(() => { for (const receive of mocks.commands) receive({ name: "view.params", args: params }); });
      expect(host.textContent).toContain("Waiting to check this Canvas link after reconnecting.");

      await act(() => { canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: 90, clientY: 90, bubbles: true })); });
      const readEditor = () => host.querySelector<HTMLTextAreaElement>("textarea.text-edit");
      const field = must(readEditor(), "cached shape's inline editor");
      await act(() => { field.value = draft; field.dispatchEvent(new Event("input", { bubbles: true })); });
      const left = field.style.left, top = field.style.top;
      expect(document.activeElement).toBe(field);
      await act(() => { net.release("usr_me"); net.status("live"); });
      await waitFor(() => expect(canvas().getAttribute("aria-label")).toContain("Canvas with 2 shapes"));
      expect(field.style.left).toBe(left);
      expect(field.style.top).toBe(top);
      expect(readEditor()).toBe(field);
      expect(field.value).toBe(draft);
      expect(document.activeElement).toBe(field);
      expect(host.textContent).toContain("Finish editing to open this Canvas link.");
      expect(peerOf(asha, "usr_me")?.selection ?? []).not.toContain(target);
      expect(attempts).toBe(0);
      expect(net.log).toHaveLength(writes);

      await act(() => { leave(field); });
      await waitFor(() => expect(attempts).toBe(1));
      expect(readEditor()).toBeNull();
      expect(host.textContent).toContain("Waiting for Canvas to confirm your text before opening this link.");
      expect(peerOf(asha, "usr_me")?.selection ?? []).not.toContain(target);
      expect(net.log).toHaveLength(writes);
      if (outcome === "refused") {
        await act(async () => { await asha.update(id, { ...original, text: "Teammate's newer label" }); });
        await act(() => releaseWrite());
        const saved = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your unsaved shape text"]');
        await waitFor(() => expect(saved()?.value).toBe(draft));
        expect(host.textContent).toContain("Review or dismiss the unsaved text before opening this Canvas link.");
        expect(peerOf(asha, "usr_me")?.selection ?? []).not.toContain(target);
        expect(asha.get(id)?.value.text).toBe("Teammate's newer label");
        await click(button("Dismiss unsaved text"));
      } else {
        await act(() => releaseWrite());
        await waitFor(() => expect(asha.get(id)?.value.text).toBe(draft));
      }
      await waitFor(() => expect(peerOf(asha, "usr_me")?.selection).toEqual([target]));
      expect(attempts).toBe(1);
      expect(net.log).toHaveLength(writes + 1);
    } finally { releaseWrite(); net.release("usr_me"); net.status("live"); }
  });

  it("keeps a reconnecting teammate link behind a newly opened Workshop draft review", async () => {
    const asha = await teammate();
    await asha.update("asha1:1", rect({ text: "Existing shape" }));
    await mount(teamScope("member"));
    await waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape"));
    await act(() => net.status("offline"));
    await waitFor(() => expect(host.querySelector(".bar")?.textContent).toContain("Offline"));
    net.hold("usr_me");
    try {
      await asha.update("asha1:2", rect({ x: 300, text: "Teammate's linked shape" }));
      const writes = [net.log.length, net.room(WORKSHOP_ROOM).log.length];
      const params = must(linkParams(["asha1:2"]));
      await act(() => { for (const receive of mocks.commands) receive({ name: "view.params", args: params }); });
      expect(host.textContent).toContain("Waiting to check this Canvas link after reconnecting.");

      await click(await reachButton("Workshop"));
      const title = () => host.querySelector<HTMLInputElement>("aside.workshop .wk-form input");
      await waitFor(() => expect(title()).toBeTruthy());
      const local = "Unpublished workshop I am reviewing";
      await act(() => { const editor = must(title()); editor.value = local; editor.dispatchEvent(new Event("input", { bubbles: true })); });
      await click(button("Close workshop"));
      await waitFor(() => expect(host.querySelector('[aria-modal="true"]')).toBeTruthy());

      await act(() => { net.release("usr_me"); net.status("live"); });
      await waitFor(() => expect(canvas().getAttribute("aria-label")).toContain("Canvas with 2 shapes"));
      expect(canvas().getAttribute("aria-label"), "the now-loaded link must not select behind the review").toBe("Canvas with 2 shapes");
      expect(host.textContent).toContain("The link opens when this dialog is closed.");
      expect(title()?.value).toBe(local);

      await click(button("Keep workshop open"));
      await waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected"));
      expect(title()?.value).toBe(local);
      await waitFor(() => expect(peerOf(asha, "usr_me")?.selection).toEqual(["asha1:2"]));
      expect(host.textContent).not.toContain(LINK_GONE);
      expect([net.log.length, net.room(WORKSHOP_ROOM).log.length]).toEqual(writes);
    } finally { net.release("usr_me"); net.status("live"); }
  });
  it.each(["live", "offline"] as const)("a view-only role sees the canvas but cannot change it (%s)", async connection => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect(), ifSeq: 0 }]);
    const sent = net.log.length;
    await mount(teamScope("viewer"));
    const offlineNote = () => host.querySelector(".board-offline")?.textContent;
    const boardLabel = () => canvas().getAttribute("aria-label");
    if (connection === "offline") {
      await act(() => { net.pause(); net.status("offline"); });
      await waitFor(() => expect(offlineNote()).toBe("You are offline. The board may be out of date."));
    }
    try {
      expect(host.querySelector('[role="tablist"]')).toBeNull();
      expect(host.querySelector(".collab-pill")?.textContent).toContain("View only");
      expect(boardLabel()).toBe("Canvas with 1 shape");
      await key("r"); // Rectangles are unavailable to a viewer.
      await drag([120, 120], [220, 220]);
      expect(boardLabel()).toBe("Canvas with 1 shape");
      await drag([50, 50], [200, 200]);
      expect(boardLabel()).toBe("Canvas with 1 shape, 1 selected");
      await key("Delete");
      expect(boardLabel()).toBe("Canvas with 1 shape, 1 selected");
      // The draw loop can already be idle. Invalidate its palette to inspect a fresh post-action frame.
      const root = document.documentElement;
      const probe = "data-test-canvas-repaint";
      const previous = root.getAttribute(probe);
      drawn.length = 0;
      try {
        await act(() => { root.toggleAttribute(probe); });
        await waitFor(() => expect(rectsDrawn()).toContainEqual([0, 0, 100, 100]));
      } finally {
        await act(() => {
          if (previous === null) root.removeAttribute(probe);
          else root.setAttribute(probe, previous);
        });
      }
      expect(net.log.length).toBe(sent);
      if (connection === "live") await waitFor(() => expect(peerOf(asha, "usr_me")?.selection).toEqual(["asha1:1"]));
      else {
        expect(net.waiting).toBe(0);
        await act(() => { net.resume(); net.status("live"); });
        await waitFor(() => expect(offlineNote()).toBeUndefined());
        await tick();
        expect(boardLabel()).toBe("Canvas with 1 shape, 1 selected");
        expect(net.log.length).toBe(sent);
      }
      expect(asha.get("asha1:1")?.value).toMatchObject({ x: 0, y: 0 });
    } finally {
      if (connection === "offline") await act(() => { net.resume(); net.status("live"); });
    }
  });
});

describe("A canvas the first Canvas wrote, in canvas coordinates", () => {
  /** What the first Canvas stored: a frame at (100, 100) and `n` shapes inside it at canvas positions, no marker. */
  const absolute = (asha: CanvasRoom, n = 2) => asha.batch([
    { op: "set", id: "asha1:1", value: rect({ kind: "frame", x: 100, y: 100, w: 300, h: 200 }), ifSeq: 0 },
    ...Array.from({ length: n }, (_, i) => ({ op: "set" as const, id: `asha1:${i + 2}`, value: rect({ x: 120 + (i % 10) * 25, y: 120 + Math.floor(i / 10) * 25, w: 20, h: 20, parent: { id: "asha1:1", pos: "V" } }), ifSeq: 0 })),
    { op: "set", id: "asha1:99", value: rect({ x: 600, y: 0, w: 20, h: 20 }), ifSeq: 0 },
  ]);
  /** Where shape `i` of `absolute` was drawn, and so must stay: relative to the frame's corner. */
  const local = (i: number) => ({ x: 20 + (i % 10) * 25, y: 20 + Math.floor(i / 10) * 25 });
  const second = document.createElement("div");
  document.body.append(second);
  afterEach(() => { render(null, second); });
  /** A second person's Canvas, open next to mine. */
  const mountSecond = async (scope: CollabScope) => {
    mocks.collab = fakeCollab(scope, net).collab;
    await act(async () => { render(<App />, second); });
    await tick(40);
  };
  const ben = teamScope("member", { id: "usr_ben", name: "Ben" });

  it("a viewer sees it where it was drawn, and sends nothing", async () => {
    const asha = await teammate();
    await absolute(asha);
    const sent = net.log.length;
    await mount(teamScope("viewer"));
    await tick(60);
    expect(rectsDrawn()).toEqual(expect.arrayContaining([[100, 100, 300, 200], [120, 120, 20, 20], [145, 120, 20, 20], [600, 0, 20, 20]]));
    expect(net.log.length).toBe(sent);
  });

  it("the first writer to open it converts it once: the marker first, then each shape inside a frame", async () => {
    const asha = await teammate();
    await absolute(asha);
    const sent = net.log.length;
    await mount(teamScope("member"));
    await tick(60);
    expect(net.log.slice(sent).map((o) => (o.op === "arr" ? `arr ${o.key}` : o.id))).toEqual(["arr coords", "asha1:2", "asha1:3"]);
    expect(asha.arrangement()).toEqual({ coords: { relativeAfter: sent } });
    expect([asha.get("asha1:2")?.value, asha.get("asha1:3")?.value]).toMatchObject([local(0), local(1)]);
    expect(asha.get("asha1:99")?.value).toMatchObject({ x: 600, y: 0 }); // on the root: the same either way
    drawn.length = 0;
    asha.setPresence({ cursor: { x: 1, y: 1 } });
    await tick(150);
    expect(rectsDrawn()).toEqual(expect.arrayContaining([[120, 120, 20, 20], [145, 120, 20, 20]]));
    // Opened again, there is nothing left to convert; and the frame now moves as one write.
    render(null, host);
    await mount(teamScope("member"));
    const after = net.log.length;
    expect(after).toBe(sent + 3);
    await drag([300, 250], [350, 250]);
    await tick(150);
    expect(net.log.slice(after).map((o) => o.op === "set" && o.id)).toEqual(["asha1:1"]);
    expect(asha.get("asha1:2")?.value).toMatchObject(local(0));
    expect(host.querySelector(".toast-wrap")).toBeNull();
  });

  it("two writers opening it at once both convert, and nothing moves twice", async () => {
    const asha = await teammate();
    await absolute(asha);
    const sent = net.log.length;
    net.pause();
    await mount(teamScope("member"));
    await mountSecond(ben); // loads before my conversion reaches the portal
    expect(net.waiting).toBe(2);
    net.resume();
    await tick(150);
    const converted = net.log.slice(sent).filter((o) => o.op === "set").map((o) => [o.by, o.id]);
    expect(converted).toEqual([["usr_me", "asha1:2"], ["usr_me", "asha1:3"], ["usr_ben", "asha1:2"], ["usr_ben", "asha1:3"]]);
    expect([asha.get("asha1:2")?.value, asha.get("asha1:3")?.value]).toMatchObject([local(0), local(1)]);
    expect(asha.arrangement().coords).toEqual({ relativeAfter: sent });
    drawn.length = 0;
    asha.setPresence({ cursor: { x: 2, y: 1 } });
    await tick(150);
    // Both canvases draw every shape where it was, none moved twice.
    const kids = rectsDrawn().filter((r) => r[2] === 20 && r[0] !== 600);
    expect(kids.length).toBeGreaterThanOrEqual(4);
    expect(new Set(kids.map(String))).toEqual(new Set(["120,120,20,20", "145,120,20,20"]));
    expect(document.querySelector(".toast-wrap")).toBeNull();
  });

  it("a writer opening it half-way through someone's conversion converts only what is left", async () => {
    const asha = await teammate();
    await absolute(asha, 60); // the marker and 60 shapes: two requests of at most 50 ops
    const sent = net.log.length;
    net.pause();
    await mount(teamScope("member"));
    net.step(); // my first request lands: the marker and 49 shapes
    await tick();
    expect(net.log.length - sent).toBe(50);
    await mountSecond(ben);
    net.resume();
    await tick(150);
    const bens = net.log.slice(sent).filter((o) => o.by === "usr_ben");
    expect(bens.map((o) => o.op)).toEqual(Array(11).fill("set"));
    for (let i = 0; i < 60; i++) expect(asha.get(`asha1:${i + 2}`)?.value).toMatchObject(local(i));
    expect(document.querySelector(".toast-wrap")).toBeNull();
  });

  for (const when of ["while it opens", "once it is open"]) {
    it(`a conversion the portal refuses part of (${when}) is shown as the room holds it, and the next writer finishes it`, async () => {
      const asha = await teammate();
      await absolute(asha, 60);
      const sent = net.log.length;
      if (when === "once it is open") net.pause();
      else net.refuseAfter(1); // the marker and 49 shapes land; the request with the other 11 is refused
      await mount(teamScope("member"));
      if (when === "once it is open") { net.refuseAfter(1); net.resume(); }
      await tick(60);
      expect(net.log.length - sent).toBe(50);
      const left = Array.from({ length: 60 }, (_, i) => i).filter((i) => need(asha.get(`asha1:${i + 2}`), "asha.get('asha1:$ {i + 2}')").seq <= sent);
      expect(left).toHaveLength(11);
      net.refuseAfter(Infinity);
      // The frame moves as one write: what was converted moves with it, what is still in canvas coordinates stays,
      // here as on every other screen.
      await drag([390, 290], [440, 290]);
      await tick(150);
      drawn.length = 0;
      asha.setPresence({ cursor: { x: 3, y: 1 } });
      await tick(150);
      const at = (i: number) => `${100 + local(i).x + (left.includes(i) ? 0 : 50)},${100 + local(i).y},20,20`;
      expect(new Set(rectsDrawn().filter((r) => r[2] === 20 && r[0] !== 600).map(String))).toEqual(new Set(Array.from({ length: 60 }, (_, i) => at(i))));
      // The next writer converts the 11 left, in the frame's new place, so they stay where they are.
      await mountSecond(ben);
      expect(net.log.filter((o) => o.by === "usr_ben").length).toBe(11);
      for (const i of left) expect(asha.get(`asha1:${i + 2}`)?.value).toMatchObject({ x: local(i).x - 50, y: local(i).y });
      expect(document.querySelector(".toast-wrap")).toBeNull();
    });
  }
});

describe("Canvas in a personal workspace", () => {
  it("keeps the canvas on this device and opens nothing on the network", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect(), ifSeq: 0 }]);
    const sent = net.log.length;
    const c = await mount(personalCollabScope("local:ws_1", { workspace: "My space" }));
    expect(host.querySelector(".collab-pill")?.getAttribute("aria-label")).toContain("Personal workspace");
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 0 shapes");
    await pickShape("Frame", host);
    await pointer("pointerdown", 0, 0);
    await pointer("pointerup", 0, 0);
    await tick();
    expect(net.log.length).toBe(sent);
    const keys = [...c.kv.store.keys()].filter((k) => k.startsWith("collab/v1/p/canvas/e/"));
    expect(keys).toHaveLength(1);
    expect(c.kv.store.get(need(keys[0], "keys[0]"))).toMatchObject({ value: { kind: "frame", w: 400, h: 300 } });
    expect(host.querySelector(".presence-stack")).toBeNull();
  });

  it("moving to a team workspace opens that workspace's canvas", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect(), ifSeq: 0 }]);
    const c = await mount(personalCollabScope("local:ws_1", { workspace: "My space" }));
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 0 shapes");
    await act(async () => { c.setScope(teamScope("member")); });
    await tick(40);
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape");
  });
});

// ---- chat: the real mini.messages (makeMessages) over a fake of the portal's conversation routes
const PEOPLE: Record<string, string> = { usr_me: "Me", usr_asha: "Asha Rao", usr_ben: "Ben" };

/** The portal's conversations behind the host, in memory: open channels joined by title, writers only, one feed. */
function chatNet() {
  type Conv = { id: string; title: string; scope: { kind: string; id: string; workspaceId?: string }; open: boolean; members: Set<string>; read: Map<string, number>; head: number };
  const convs = new Map<string, Conv>();
  const messages: Message[] = [];
  const creates: any[] = [], reads: { user: string; seq: number }[] = [];
  const feeds = new Set<(e: MiniEvent) => void>(), resyncs = new Set<(e: MiniEvent) => void>();
  const posts: { conversation: string; body: string }[] = [];
  const routes: { method: string; path: string; account: string | null; org: string | null }[] = [];
  let hold: Promise<"continue" | "refuse"> | undefined;
  let refuseRead = false;
  let heldRead: Promise<void> | undefined;
  let refuseHistory = false;
  let heldHistory: Promise<void> | undefined;
  const view = (c: Conv, user: string) => ({
    id: c.id, org: "org_1", kind: "channel", title: c.title, scope: c.scope, open: c.open || undefined, members: [...c.members], createdBy: "x", createdAt: 1, head: c.head, lastAt: 1,
    mine: [{ address: `user:${user}`, readSeq: c.read.get(user) ?? 0, unread: c.head - (c.read.get(user) ?? 0) }], unread: 0,
    names: Object.fromEntries([...c.members].map((a) => [a, PEOPLE[a.slice(5)] ?? a])),
  });
  const net = {
    up: true, convs, messages, creates, reads, posts, routes,
    refuseNextRead() { refuseRead = true; },
    refuseNextHistory() { refuseHistory = true; },
    holdNextHistory() {
      let release!: () => void;
      heldHistory = new Promise(resolve => { release = resolve; });
      return release;
    },
    holdNextRead() {
      let release!: () => void;
      heldRead = new Promise(resolve => { release = resolve; });
      return release;
    },
    holdNextSend(outcome: "continue" | "refuse" = "continue") {
      let release!: () => void;
      hold = new Promise(resolve => { release = () => resolve(outcome); });
      return release;
    },
    store(conversation: string, user: string, body: string, clientId?: string): Message {
      const c = need(convs.get(conversation), "convs.get(conversation)");
      const m: Message = { id: `msg_${messages.length + 1}`, conversation, seq: ++c.head, from: `user:${user}`, body, mentions: [], hops: 0, at: Date.UTC(2026, 10, 18, 9, messages.length), ...(clientId ? { clientId } : {}) };
      messages.push(m);
      for (const cb of feeds) cb({ type: "portal.message.created", at: 1, data: { conversation, seq: m.seq, kind: "channel", message: m } } as unknown as MiniEvent);
      return m;
    },
    channel(title = "canvas:canvas", members: string[] = []) {
      const c: Conv = { id: `cnv_${convs.size + 1}`, title, scope: { kind: "workspace", id: "ws_1" }, open: true, members: new Set(members.map((u) => `user:${u}`)), read: new Map(), head: 0 };
      convs.set(c.id, c);
      return c;
    },
    resync() { for (const cb of resyncs) cb({ type: "portal.resync", at: 1, orgId: "org_1" } as unknown as MiniEvent); },
    /** `mini.messages` as `user` sees it, with `role` in the workspace. */
    api(actor: string | (() => string), role: CollabRole = "member", target = { account: "acc_1", org: "org_1" }): MiniMessages {
      const who = typeof actor === "string" ? () => actor : actor;
      const request = async (method: string, path: string, body?: any): Promise<any> => {
        if (!net.up) throw new MiniApiError("network_error", "The portal cannot be reached.");
        const user = who();
        const [p, query] = path.split("?");
        const where = new URLSearchParams(query);
        routes.push({ method, path: need(p, "p"), account: where.get("account"), org: where.get("org") });
        const as = p?.endsWith("/read") ? body?.as : body?.from;
        if (as && as !== `user:${user}`) throw new MiniApiError("forbidden", "This address does not belong to you.", 403);
        const receipt = /^\/api\/v1\/messages\/conversations\/([^/]+)\/messages\/receipts\/([^/]+)$/.exec(p);
        if (method === "GET" && receipt) {
          const saved = messages.find(m => m.conversation === receipt[1] && m.clientId === receipt[2] && m.from === `user:${user}`);
          if (!saved) throw new MiniApiError("not_found", "No receipt.", 404);
          return { receipt: { messageId: saved.id, conversationId: saved.conversation, clientId: saved.clientId, from: saved.from, seq: saved.seq, at: saved.at } };
        }
        const one = /^\/api\/v1\/messages\/conversations\/([^/]+)(\/messages|\/read)?$/.exec(p);
        if (p === "/api/v1/messages/conversations" && method === "POST") {
          creates.push({ user, ...body });
          if (role === "viewer" || role === "guest") throw new MiniApiError("forbidden", "You can read conversations here but not start or write in them.", 403, { code: "read_only" });
          let c = [...convs.values()].find((x) => x.open && body.open && x.title === body.title && x.scope.kind === body.scope.kind && x.scope.id === body.scope.id);
          if (!c) { c = net.channel(body.title); c.scope = body.scope.kind === "project" ? { ...body.scope, workspaceId: "ws_1" } : body.scope; c.open = !!body.open; }
          c.members.add(`user:${user}`);
          return { conversation: view(c, user) };
        }
        if (p === "/api/v1/messages/conversations" && method === "GET") return { conversations: [...convs.values()].filter((c) => c.members.has(`user:${user}`)).map((c) => view(c, user)) };
        const c = one ? convs.get(decodeURIComponent(need(one[1], "one[1]"))) : undefined;
        if (!c?.members.has(`user:${user}`)) throw new MiniApiError("forbidden", "You are not in this conversation.", 403, { code: "not_a_member" });
        if (!need(one, "one")[2] && method === "GET") return { conversation: view(c, user) };
        if (need(one, "one")[2] === "/read") {
          reads.push({ user, seq: body.seq });
          if (refuseRead) { refuseRead = false; throw new MiniApiError("network_error", "Read mark not saved."); }
          if (heldRead) { const waiting = heldRead; heldRead = undefined; await waiting; }
          c.read.set(user, Math.max(c.read.get(user) ?? 0, body.seq));
          return { conversation: c.id, readSeq: c.read.get(user) };
        }
        if (method === "GET") {
          if (refuseHistory) { refuseHistory = false; throw new MiniApiError("network_error", "Could not read fixture chat history."); }
          if (heldHistory) { const waiting = heldHistory; heldHistory = undefined; await waiting; }
          return { messages: messages.filter((m) => m.conversation === c.id), more: false };
        }
        if (role === "viewer") throw new MiniApiError("forbidden", "Read only.", 403, { code: "read_only" });
        posts.push({ conversation: c.id, body: body.body });
        if (hold) {
          const waiting = hold; hold = undefined;
          if (await waiting === "refuse") throw new MiniApiError("forbidden", "Read only.", 403, { code: "read_only" });
        }
        const again = messages.find((m) => m.conversation === c.id && m.clientId === body.clientId);
        return { message: again ?? net.store(c.id, user, body.body, body.clientId) };
      };
      return makeMessages({
        kv: fakeKv() as unknown as Parameters<typeof makeMessages>[0]["kv"], request, target: () => ({ ...target, self: who() }),
        hostEvent: (type, cb) => { const set = type === "portal.resync" ? resyncs : feeds; set.add(cb); return () => { set.delete(cb); }; },
      });
    },
  };
  return net;
}

/** The bar's Chat button: shown only while messages wait unread and the panel is closed. */
const barChat = () => [...host.querySelectorAll<HTMLButtonElement>(".bar button")].find((b) => b.textContent?.startsWith("Chat")) ?? null;
/** Chat as a person reaches it: the bar's unread button when it shows, else the More menu's Chat row. */
const chatButton = async () => barChat() ?? await moreRow("Chat", host);
/** Whether the More menu's Chat row is checked (the panel is open): "true" or "false". */
const chatChecked = async () => { const r = await moreRow("Chat", host); const on = r?.getAttribute("aria-current") === "true" ? "true" : "false"; await closeMenus(); return on; };
const rows = () => [...host.querySelectorAll(".chat-msg")].map((li) => `${li.querySelector(".chat-who")?.textContent}: ${li.querySelector(".chat-body")?.textContent}${li.querySelector(".chat-state") ? ` (${need(need(li.querySelector(".chat-state"), "li.querySelector('.chat-state')").textContent, "need(li.querySelector('.chat-state'), 'li.querySel").trim()})` : ""}`);
const composer = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]');
const typeIn = async (text: string) => {
  const el = need(composer(), "composer()");
  await act(async () => { el.value = text; el.setSelectionRange(text.length, text.length); el.dispatchEvent(new Event("input", { bubbles: true })); });
};
const press = async (k: string) => { await act(async () => { need(composer(), "composer()").dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await tick(); };

describe("Canvas chat", () => {

  it.skipIf(!process.env.MINI_P95_PORTAL)("P95 saved chat draft is private until its author sends it to the intended Canvas", async () => {
    const base = new URL(process.env.MINI_P95_PORTAL ?? "");
    if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port) throw new Error("Use a disposable loopback Portal.");
    const org = must(process.env.MINI_P95_ORG), first = must(process.env.MINI_P95_FIRST), second = must(process.env.MINI_P95_SECOND);
    const author = { id: must(process.env.MINI_P95_AUTHOR_ID), name: "Author" };
    const reader = { id: must(process.env.MINI_P95_READER_ID), name: "Reader" };
    expect(author.id).not.toBe(reader.id);
    expect(first).not.toBe(second);
    const tokens = new Map([["fixture-author", must(process.env.MINI_P95_AUTHOR)], ["fixture-reader", must(process.env.MINI_P95_READER)]]);
    let authorOffline = false, loseNextMessageReply = false;
    let delayOriginal = false;
    let releaseOriginal: (() => Promise<unknown>) | undefined;
    const receiptReads: { route: string; status: number }[] = [];
    const posts: { path: string; body: unknown }[] = [];
    const chatScope = (account: string, workspaceId: string, self: typeof author): CollabScope => {
      const ids = { account, orgId: org, workspaceId };
      return { ...ids, kind: "workspace", key: collabScopeKey("workspace", ids), label: { workspace: workspaceId },
        role: "member", capabilities: capabilitiesFor("member", "workspace"), self };
    };
    const messages = (kv = fakeKv()) => makeMessages({
      kv: kv as unknown as Parameters<typeof makeMessages>[0]["kv"],
      target: () => ({ account: "unused-default", org: "other-org" }),
      request<R>(method: string, path: string, body?: unknown) {
        const local = new URL(path, "http://localhost");
        const account = local.searchParams.get("account") ?? "";
        const token = tokens.get(account);
        if (!token || local.searchParams.get("org") !== org) throw new Error("Canvas selected the wrong Portal session.");
        if (!local.pathname.startsWith("/api/v1/messages/conversations")) throw new Error("Unexpected message route");
        local.searchParams.delete("account"); local.searchParams.delete("org");
        const route = local.pathname.replace("/api/v1/messages", `/portal/v1/orgs/${org}`);
        if (method === "POST" && route.endsWith("/messages")) {
          if (authorOffline && account === "fixture-author") return Promise.reject(new MiniApiError("network_error", "Author is offline."));
          posts.push({ path: route, body });
        }
        const payload = body === undefined ? undefined : JSON.stringify(body);
        const wire = () => new Promise<R>((resolve, reject) => {
          const req = httpRequest(base.origin + route + local.search, { method, headers: {
            Authorization: `Bearer ${token}`, ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
          } }, res => {
            let data = "";
            res.setEncoding("utf8");
            res.on("data", chunk => { data += chunk; });
            res.on("end", () => {
              try {
                const parsed = JSON.parse(data);
                const status = res.statusCode ?? 500;
                if (method === "GET" && route.includes("/messages/receipts/")) receiptReads.push({ route, status });
                if (status >= 400) reject(new MiniApiError(status === 403 ? "forbidden" : "invalid_input", `Fixture Portal returned ${status}`, status, parsed?.error?.detail));
                else if (loseNextMessageReply && method === "POST" && account === "fixture-author" && route.endsWith("/messages")) {
                  // The server committed and replied; drop that one acknowledgment before the SDK sees it.
                  loseNextMessageReply = false;
                  reject(new MiniApiError("network_error", "Fixture lost a successful response."));
                } else resolve(parsed);
              } catch (e) { reject(e); }
            });
          });
          req.on("error", reject);
          req.setTimeout(2500, () => req.destroy(new Error("Fixture Portal timed out")));
          req.end(payload);
        });
        if (delayOriginal && method === "POST" && account === "fixture-author" && route.endsWith("/messages")) {
          delayOriginal = false;
          releaseOriginal = wire;
          return Promise.reject(new MiniApiError("network_error", "Fixture has not dispatched the original request yet."));
        }
        return wire();
      },
    });
    const device = fakeKv();
    const messagingDevice = fakeKv();
    let sender = messages(messagingDevice);
    const receiver = messages().at({ account: "fixture-reader", org });
    const firstChannel = must((await openCanvasChannel(receiver, chatScope("fixture-reader", first, reader), "canvas"))?.conversation);
    const otherChannel = must((await openCanvasChannel(receiver, chatScope("fixture-reader", second, reader), "canvas"))?.conversation);
    expect(firstChannel.id).not.toBe(otherChannel.id);
    const history = async (id: string) => {
      const handle = receiver.open(id);
      try { return await handle.history(); } finally { handle.close(); }
    };
    const screen = async (scope: CollabScope) => {
      await act(async () => { render(null, host); });
      mocks.kv = device;
      mocks.messages = scope.account === "fixture-author" ? sender : messages(process.env.MINI_P95_CLAIM ? undefined : messagingDevice);
      await mount(scope);
      await click(await chatButton());
      await waitFor(() => expect(composer()?.disabled).toBe(false));
    };
    const original = chatScope("fixture-author", first, author);
    await screen(original);
    await typeIn("Review with @rea");
    await waitFor(() => expect(host.querySelector('[role="option"]')?.textContent).toBe("Reader"));
    await press("Enter");
    await typeIn("Review with @Reader before release");
    await click(button("Save draft on this device"));
    await waitFor(() => expect(host.textContent).toContain("Draft saved on this device"));
    await typeIn("A separate note still in progress");
    const savedDraftCopy = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Saved unsent chat draft"]');
    expect(savedDraftCopy?.value).toBe("Review with @Reader before release");
    expect(button("Use saved draft")?.disabled).toBe(true);
    expect(composer()?.value).toBe("A separate note still in progress");
    await typeIn("");
    await click(button("Use saved draft"));
    expect(composer()?.value).toBe("Review with @Reader before release");
    expect(posts).toHaveLength(0);
    expect(await history(firstChannel.id)).toEqual([]);

    await screen(chatScope("fixture-reader", first, reader));
    expect(composer()?.value).toBe("");
    expect(rows()).toEqual([]);
    await screen(chatScope("fixture-author", second, author));
    expect(composer()?.value).toBe("");
    expect(posts).toHaveLength(0);

    await screen(original);
    expect(composer()?.value).toBe("Review with @Reader before release");
    expect(posts).toHaveLength(0);
    const setRole = async (role: "member" | "viewer") => {
      const admin = must(process.env.MINI_P95_ADMIN);
      const roleRoute = new URL(`/portal/v1/workspaces/${encodeURIComponent(first)}/members`, base);
      const response = await fetch(roleRoute, { method: "POST", signal: AbortSignal.timeout(2500),
        headers: { "content-type": "application/json", authorization: `Bearer ${admin}` },
        body: JSON.stringify({ userId: author.id, role }) });
      expect(response.status).toBe(200);
      await response.json();
    };
    if (process.env.MINI_P95_CLAIM) {
      loseNextMessageReply = true;
      await click(button("Send"));
      const hold = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Unconfirmed chat send"]');
      await waitFor(() => expect(host.textContent).toContain("Waiting to send"));
      expect(await history(firstChannel.id)).toHaveLength(1);
      expect(posts).toHaveLength(1);
      await screen(chatScope("fixture-reader", first, reader));
      expect(hold()).toBeNull();
      expect(rows()).toEqual(["Author: Review with @Reader before release"]);
      expect(await history(otherChannel.id)).toEqual([]);
      // Reopen with no recoverable SDK outbox. Canvas's persisted hold alone must recover the receipt.
      sender = messages();
      await screen(original);
      expect(composer()?.value).toBe("");
      expect(hold()?.value).toBe("Review with @Reader before release");
      await typeIn("My second, private draft");
      await click(button("Save draft on this device"));
      await waitFor(() => expect(host.textContent).toContain("Draft saved on this device"));
      await click(button("Check send"));
      await waitFor(() => expect(hold()).toBeNull());
      expect(composer()?.value).toBe("My second, private draft");
      expect(await history(firstChannel.id)).toHaveLength(1);
      expect(posts).toHaveLength(1);
      await screen(original);
      expect(composer()?.value).toBe("My second, private draft");
      expect(hold()).toBeNull();
      return;
    }
    if (process.env.MINI_P99_QUEUE === "delayed") {
      delayOriginal = true;
      await click(button("Send"));
      await waitFor(() => expect(host.textContent).toContain("Waiting to send"));
      expect(await history(firstChannel.id)).toEqual([]);
      expect(posts).toHaveLength(1);
      await typeIn("Second draft, stay private");
      await click(button("Save draft on this device"));
      await waitFor(() => expect(host.textContent).toContain("Draft saved on this device"));
      await act(async () => { await sender.flush(); });
      expect(receiptReads).toEqual([{ route: expect.stringContaining(`/${firstChannel.id}/messages/receipts/`), status: 404 }]);
      expect(posts).toEqual([posts[0], posts[0]]);
      const accepted = await history(firstChannel.id);
      expect(accepted).toHaveLength(1);
      await must(releaseOriginal)(); // The original reaches the real Portal after the retry did.
      expect(await history(firstChannel.id)).toEqual(accepted);
      expect(await history(otherChannel.id)).toEqual([]);
      await screen(original);
      expect(composer()?.value).toBe("Second draft, stay private");
      await click(button("Check send"));
      await waitFor(() => expect(button("Check send")).toBeNull());
      expect(composer()?.value).toBe("Second draft, stay private");
      expect(posts).toHaveLength(2);
      return;
    }
    if (process.env.MINI_P99_QUEUE) {
      const newer = "A second note I have not sent";
      const lost = process.env.MINI_P99_QUEUE === "lost";
      authorOffline = !lost;
      loseNextMessageReply = lost;
      try {
        await click(button("Send"));
        await waitFor(() => expect(host.textContent).toContain("Waiting to send"));
        const beforeReconnect = await history(firstChannel.id);
        if (lost) {
          expect(beforeReconnect).toHaveLength(1);
          expect(posts).toHaveLength(1);
        } else expect(beforeReconnect).toEqual([]);
        await screen(original);
        expect(rows()).toEqual([lost ? "You: Review with @Reader before release"
          : "You: Review with @Reader before release (Waiting to send)"]);
        await typeIn(newer);
        await click(button("Save draft on this device"));
        await waitFor(() => expect(host.textContent).toContain("Draft saved on this device"));
        if (process.env.MINI_P99_QUEUE === "refuse") {
          await setRole("viewer");
          authorOffline = false;
          await act(async () => { await sender.flush(); });
          const refused = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Refused message text"]');
          expect(posts).toHaveLength(1);
          expect(await history(firstChannel.id)).toEqual([]);
          await setRole("member");
          sender = messages(messagingDevice); // New SDK instance reads the same local store after the refusal.
          await screen(original);
          await waitFor(() => expect(refused()?.value).toBe("Review with @Reader before release"));
          expect(refused()?.readOnly).toBe(true);
          expect(composer()?.value).toBe(newer);

          await screen(chatScope("fixture-reader", first, reader));
          await tick();
          expect(refused()).toBeNull();
          expect(rows()).toEqual([]);
          await screen(chatScope("fixture-author", second, author));
          await tick();
          expect(refused()).toBeNull();
          await screen(original);
          expect(refused()?.value).toBe("Review with @Reader before release");
          expect(composer()?.value).toBe(newer);
          await click(button("Dismiss refused message"));
          await waitFor(() => expect(refused()).toBeNull());
          await screen(original);
          expect(refused()).toBeNull();
          expect(composer()?.value).toBe(newer);
          await act(async () => { await sender.flush(); });
          expect(posts).toHaveLength(1);
          expect(await history(firstChannel.id)).toEqual([]);
          expect(await history(otherChannel.id)).toEqual([]);
          return;
        }
        if (lost) await setRole("viewer");
        authorOffline = false;
        await act(async () => { await sender.flush(); });
        await waitFor(() => expect(host.querySelector(".chat-msg time")).toBeTruthy());
        const accepted = await history(firstChannel.id);
        expect(accepted).toHaveLength(1);
        expect(accepted[0]).toMatchObject({ body: `Review with @{user:${reader.id}} before release`, from: `user:${author.id}` });
        if (lost) {
          // Even after write permission drops, the exact receipt lets the queue settle without posting again.
          expect(accepted).toEqual(beforeReconnect);
          expect(posts).toHaveLength(1);
          expect(receiptReads).toEqual([{ route: expect.stringContaining(`/${firstChannel.id}/messages/receipts/`), status: 200 }]);
          const authorChat = sender.at({ account: "fixture-author", org }).open(firstChannel.id);
          try { expect(await authorChat.refusals?.(`user:${author.id}`)).toEqual([]); }
          finally { authorChat.close(); }
          await setRole("member");
          sender = messages(messagingDevice);
        }
        await screen(original);
        expect(composer()?.value).toBe(newer);
        expect(rows()).toEqual(["You: Review with @Reader before release"]);
        expect(host.querySelector('[aria-label="Refused message text"]')).toBeNull();
        expect(posts).toHaveLength(1);
        expect(await history(otherChannel.id)).toEqual([]);
      } finally {
        authorOffline = false;
        loseNextMessageReply = false;
        await sender.flush();
      }
      return;
    }
    if (process.env.MINI_P95_REAL_REFUSAL) {
      await setRole("viewer"); // The open composer has not yet received the changed access.
      await click(button("Send"));
      await waitFor(() => expect(host.textContent).toContain("Fixture Portal returned 403"));
      expect(await history(firstChannel.id)).toEqual([]);
      const copyField = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Saved unsent chat draft"]');
      await waitFor(() => expect(copyField()?.value).toBe("Review with @Reader before release"));
      expect(copyField()?.readOnly).toBe(true);
      expect(button("Send")).toBeNull();
      await screen(chatScope("fixture-reader", first, reader));
      expect(composer()?.value).toBe("");
      expect(rows()).toEqual([]);
      await setRole("member");
      await screen(original);
      expect(composer()?.value).toBe("Review with @Reader before release");
      expect(posts).toHaveLength(1);
      expect(await history(firstChannel.id)).toEqual([]);
    }
    const expectedPosts = process.env.MINI_P95_REAL_REFUSAL ? 2 : 1;
    await click(button("Send"));
    await waitFor(() => expect(host.querySelector(".chat-msg time")).toBeTruthy());
    expect(posts).toHaveLength(expectedPosts);
    expect(posts.at(-1)?.path).toContain(`/${firstChannel.id}/messages`);
    const stored = await history(firstChannel.id);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ body: `Review with @{user:${reader.id}} before release`, from: `user:${author.id}`, mentions: [`user:${reader.id}`] });
    expect(await history(otherChannel.id)).toEqual([]);
    await screen(chatScope("fixture-reader", first, reader));
    await waitFor(() => expect(rows()).toEqual(["Author: Review with @Reader before release"]));
    expect(host.querySelector(".chat-msg .mention")?.hasAttribute("data-me")).toBe(true);
    await screen(original);
    expect(composer()?.value).toBe("");
    expect(posts).toHaveLength(expectedPosts);
  });
  it("joins the canvas's channel, shows what is unread, and mentions someone picked from the people here", async () => {
    const chat = chatNet();
    const ashaChat = chat.api("usr_asha");
    const asha = await teammate("Asha Rao", "member", "usr_asha");
    asha.setPresence({ cursor: { x: 1, y: 1 } });
    // Asha opened the canvas first and wrote; the app reaches her channel through its qualified workspace id.
    const ch = await openCanvasChannel(ashaChat, { kind: "workspace", workspaceId: "acc_1/ws_1" }, "canvas");
    chat.store(need(need(ch, "ch").conversation, "need(ch, 'ch').conversation").id, "usr_asha", "Hi from Asha");
    mocks.messages = chat.api("usr_me");
    await mount({ ...teamScope("member"), workspaceId: "acc_1/ws_1" });
    await tick(60);
    expect(chat.creates.map((c) => [c.user, c.kind, c.title, c.scope, c.open])).toEqual([
      ["usr_asha", "channel", "canvas:canvas", { kind: "workspace", id: "ws_1" }, true],
      ["usr_me", "channel", "canvas:canvas", { kind: "workspace", id: "ws_1" }, true],
    ]);
    expect(chat.convs.size).toBe(1);
    expect(barChat()?.getAttribute("aria-label")).toBe("Chat, 1 unread");
    expect(chat.reads).toEqual([]);

    await click(await chatButton());
    await waitFor(() => expect(rows()).toEqual(["Asha Rao: Hi from Asha"]));
    expect(chat.reads).toEqual([{ user: "usr_me", seq: 1 }]);
    expect(barChat(), "the bar's Chat button shows only while messages wait unread").toBeNull();

    // "@as" offers Asha (on the canvas and in the chat); Enter picks her, and she is sent as an address.
    await typeIn("Look @as");
    expect([...host.querySelectorAll('[role="option"]')].map((o) => o.textContent)).toEqual(["Asha Rao"]);
    await press("Enter");
    expect(need(composer(), "composer()").value).toBe("Look @Asha Rao ");
    await typeIn("Look @Asha Rao here");
    await press("Enter");
    await tick(40);
    expect(chat.messages.at(-1)?.body).toBe("Look @{user:usr_asha} here");
    expect(rows().at(-1)).toBe("You: Look @Asha Rao here");
    expect(host.querySelector(".chat-msg:last-child .mention")?.textContent).toBe("@Asha Rao");
    expect(need(composer(), "composer()").value).toBe("");

    // Her answer shows up live and, with the panel open, is read; a mention of me stands out.
    chat.store(need(need(ch, "ch").conversation, "need(ch, 'ch').conversation").id, "usr_asha", "@{user:usr_me} on it");
    await tick(40);
    expect(rows().at(-1)).toBe("Asha Rao: @Me on it");
    expect(host.querySelector(".chat-msg:last-child .mention")?.hasAttribute("data-me")).toBe(true);
    expect(chat.reads.at(-1)).toEqual({ user: "usr_me", seq: 3 });
  });


  it.each([
    ["Board history", "Close history", ".canvas-history"],
    ["Present frames as slides", "Exit", ".canvas-present"],
  ] as const)("keeps a teammate message unread while %s covers Canvas Chat", async (openView, closeView, overlay) => {
    const chat = chatNet();
    const channel = chat.channel("canvas:canvas", ["usr_me", "usr_asha"]);
    chat.store(channel.id, "usr_asha", "Visible before the overlay");
    mocks.messages = chat.api("usr_me");
    const asha = await teammate("Asha Rao", "member", "usr_asha");
    await twoFrames(asha);
    await mount(teamScope("member"));
    await click(await chatButton());
    await waitFor(() => expect(channel.read.get("usr_me")).toBe(1));
    await click(await reachButton(openView));
    await waitFor(() => expect(host.querySelector(overlay)).not.toBeNull());

    await act(() => { chat.store(channel.id, "usr_asha", "Arrived while Chat was covered"); });
    await waitFor(() => expect(rows()).toContain("Asha Rao: Arrived while Chat was covered"));
    await act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(chat.reads, "open-but-covered Chat must not acknowledge the teammate message").toEqual([{ user: "usr_me", seq: 1 }]);
    expect(channel.read.get("usr_me")).toBe(1);

    await click(button(closeView));
    await waitFor(() => expect(host.querySelector(overlay)).toBeNull());
    await waitFor(() => expect(channel.read.get("usr_me")).toBe(2));
    expect(chat.reads).toEqual([{ user: "usr_me", seq: 1 }, { user: "usr_me", seq: 2 }]);
    expect(chat.posts).toEqual([]);
  });
  it("keeps unread after an unconfirmed Canvas read mark and retries on reopen", async () => {
    const chat = chatNet();
    const channel = chat.channel("canvas:canvas", ["usr_me", "usr_asha"]);
    chat.store(channel.id, "usr_asha", "A teammate's unread line");
    mocks.messages = chat.api("usr_me");
    await mount(teamScope("member"));
    await vi.waitFor(() => expect(barChat()?.getAttribute("aria-label")).toBe("Chat, 1 unread"));
    chat.refuseNextRead();
    await click(await chatButton());
    await vi.waitFor(() => expect(chat.reads).toEqual([{ user: "usr_me", seq: 1 }]));
    expect(rows()).toEqual(["Asha Rao: A teammate's unread line"]);
    expect(channel.read.get("usr_me")).toBeUndefined();
    await tick(60);
    expect(chat.reads).toHaveLength(1);
    await click(button("Close chat"));
    expect(barChat()?.getAttribute("aria-label")).toBe("Chat, 1 unread");
    await click(await chatButton());
    await vi.waitFor(() => expect(channel.read.get("usr_me")).toBe(1));
    await click(button("Close chat"));
    expect(barChat(), "the bar's Chat button shows only while messages wait unread").toBeNull();
    expect(chat.reads).toEqual([{ user: "usr_me", seq: 1 }, { user: "usr_me", seq: 1 }]);
    expect(chat.posts).toEqual([]);
  });

  it.each(["retry focus", "outside focus"] as const)("retries a Canvas chat history failure without joining again or sending (%s)", async focus => {
    const chat = chatNet();
    const channel = chat.channel("canvas:canvas", ["usr_me", "usr_asha"]);
    const existing = chat.store(channel.id, "usr_asha", "An existing room update");
    channel.read.set("usr_me", existing.seq);
    chat.refuseNextHistory();
    mocks.messages = chat.api("usr_me");
    await mount(teamScope("member"));
    await click(await chatButton());
    await waitFor(() => expect(host.textContent).toContain("Could not read fixture chat history."));
    expect(composer()).toBeNull();
    const retry = () => button("Retry reading chat");
    expect(retry(), "a failed chat history needs an explicit retry").toBeTruthy();
    const old = must(retry(), "old chat retry");
    const close = must(button("Close chat"), "close chat");
    const before = chat.routes.length;

    await act(() => { close.click(); old.click(); });
    expect(host.querySelector("aside[aria-label=Chat]")).toBeNull();
    expect(chat.routes).toHaveLength(before);
    await click(await chatButton());
    await waitFor(() => expect(retry()).toBeTruthy());
    const release = chat.holdNextHistory();
    try {
      const current = must(retry(), "current chat retry");
      const heading = must(host.querySelector<HTMLElement>("aside.chat .chat-title"), "Chat heading");
      const outside = canvas();
      const previous = focus === "retry focus" ? current : outside;
      previous.focus();
      expect(document.activeElement).toBe(previous);
      await act(() => { current.click(); current.click(); });
      expect(document.activeElement).toBe(focus === "retry focus" ? heading : outside);
      expect(chat.routes.slice(before)).toEqual([{
        method: "GET", path: `/api/v1/messages/conversations/${channel.id}/messages`, account: "acc_1", org: "org_1",
      }]);
      expect(composer()).toBeNull();
      expect(rows()).toEqual([]);
      outside.focus();
      await act(async () => { release(); });
      await waitFor(() => expect(rows()).toEqual(["Asha Rao: An existing room update"]));
      expect(document.activeElement).toBe(outside);
      expect(retry()).toBeNull();
      expect(chat.creates).toHaveLength(1);
      expect(chat.reads).toEqual([]);
      expect(chat.posts).toEqual([]);
    } finally { release(); }
  });

  it("does not duplicate an in-flight Canvas read mark or move a newer confirmation backward", async () => {
    const chat = chatNet();
    const channel = chat.channel("canvas:canvas", ["usr_me", "usr_asha"]);
    chat.store(channel.id, "usr_asha", "The first message");
    mocks.messages = chat.api("usr_me");
    await mount(teamScope("member"));
    await vi.waitFor(() => expect(barChat()?.getAttribute("aria-label")).toBe("Chat, 1 unread"));
    const release = chat.holdNextRead();
    try {
      await click(await chatButton());
      await vi.waitFor(() => expect(chat.reads).toEqual([{ user: "usr_me", seq: 1 }]));
      await act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(chat.reads).toHaveLength(1);
      await act(() => { chat.store(channel.id, "usr_asha", "A newer message"); });
      await vi.waitFor(() => expect(channel.read.get("usr_me")).toBe(2));
      await act(async () => release());
      await tick(40);
      await click(button("Close chat"));
      expect(barChat(), "the bar's Chat button shows only while messages wait unread").toBeNull();
      expect(channel.read.get("usr_me")).toBe(2);
      await click(await chatButton());
      await tick(40);
      expect(chat.reads).toEqual([{ user: "usr_me", seq: 1 }, { user: "usr_me", seq: 2 }]);
      expect(chat.posts).toEqual([]);
    } finally { release(); }
  });

  it("lets IME finish a room chat mention and sends only on a fresh Enter", async () => {
    const chat = chatNet();
    const asha = await teammate("Asha Rao", "member", "usr_asha");
    asha.setPresence({ cursor: { x: 1, y: 1 } });
    const channel = chat.channel("canvas:canvas", ["usr_me", "usr_asha"]);
    chat.store(channel.id, "usr_asha", "Welcome");
    mocks.messages = chat.api("usr_me");
    await mount({ ...teamScope("member"), workspaceId: "acc_1/ws_1" });
    await click(await chatButton());
    await waitFor(() => expect(composer()).toBeTruthy());

    const area = need(composer(), "Canvas room chat composer");
    await act(() => { area.focus(); });
    const key = async (options: KeyboardEventInit, keyCode?: number) => {
      const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...options });
      if (keyCode !== undefined) Object.defineProperty(event, "keyCode", { value: keyCode });
      await act(() => { area.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    await typeIn("確認 @as");
    expect(host.querySelector('[role="option"]')?.textContent).toBe("Asha Rao");
    expect(await key({ key: "Enter", isComposing: true })).toBe(false);
    expect(await key({ key: "Escape" }, 229)).toBe(false);
    expect(host.querySelector('[role="option"]')?.textContent).toBe("Asha Rao");
    expect(area.value).toBe("確認 @as");
    expect(document.activeElement).toBe(area);
    expect(chat.posts).toEqual([]);

    expect(await key({ key: "Enter" })).toBe(true);
    expect(area.value).toBe("確認 @Asha Rao ");
    expect(await key({ key: "Enter", repeat: true })).toBe(true);
    expect(chat.posts).toEqual([]);
    expect(area.value).toBe("確認 @Asha Rao ");
    expect(await key({ key: "Enter" })).toBe(true);
    await waitFor(() => expect(chat.posts.map(post => post.body)).toEqual(["確認 @{user:usr_asha}"]));
    await waitFor(() => expect(chat.messages.at(-1)?.body).toBe("確認 @{user:usr_asha}"));
  });

  const otherProject = (): CollabScope => {
    const base = teamScope("member");
    const other = { ...base, projectId: "project_2" };
    return { ...other, kind: "project", key: collabScopeKey("project", other), label: { ...base.label, project: "Field team" } };
  };

  it("routes the Canvas Chat toolbar through review before discarding unsent text", async () => {
    const chat = chatNet();
    chat.channel("canvas:canvas", ["usr_me", "usr_asha"]);
    mocks.messages = chat.api("usr_me");
    const device = fakeKv();
    mocks.kv = device;
    await mount(teamScope("member"));
    await click(await chatButton());
    await waitFor(() => expect(composer()?.disabled).toBe(false));
    const privateText = "  Exact unsent draft\nfor this board  ";
    await typeIn(privateText);
    await click(await chatButton());
    expect(composer()?.value, "the toolbar must not discard a dirty Chat composer").toBe(privateText);
    expect(await chatChecked()).toBe("true");
    expect(host.textContent).toContain("Close without keeping your message?");
    await click(button("Keep chat open"));
    expect(composer()?.value).toBe(privateText);
    expect(chat.posts).toEqual([]);
    expect(device.store.size).toBe(0);

    await click(button("Save draft on this device"));
    await waitFor(() => expect(device.store.size).toBe(1));
    await click(await chatButton());
    expect(composer()).toBeNull();
    expect(button("Keep chat open")).toBeNull();
    await click(await chatButton());
    await waitFor(() => expect(composer()?.value).toBe(privateText));

    await typeIn(privateText + " newer unsaved addition");
    await click(await chatButton());
    await click(button("Discard message and close"));
    expect(composer()).toBeNull();
    await click(await chatButton());
    await waitFor(() => expect(composer()?.value).toBe(privateText));
    expect(chat.posts).toEqual([]);
    expect(device.store.size).toBe(1);
  });

  it("does not carry an unsent chat message into the next Canvas project", async () => {
    const chat = chatNet();
    mocks.messages = chat.api("usr_me");
    const app = await mount(teamScope("member"));
    await waitFor(() => expect(chat.creates).toHaveLength(1));
    await click(await chatButton());
    await waitFor(() => expect(composer()).toBeTruthy());
    await typeIn("Unsent note for the first room");
    const old = composer();
    await act(async () => { app.setScope(otherProject()); });
    await waitFor(() => {
      expect(chat.creates).toHaveLength(2);
      expect(composer()).toBeTruthy();
    });
    expect(composer()).not.toBe(old);
    expect(composer()?.value).toBe("");
    expect(chat.posts).toEqual([]);
    await typeIn("Hello Field team");
    await press("Enter");
    await waitFor(() => expect(chat.posts).toHaveLength(1));
    const active = need([...chat.convs.values()].find(c => c.scope.id === "project_2"), "[...chat.convs.values()].find(c => c.scope.id === ");
    expect(chat.posts).toEqual([{ conversation: active.id, body: "Hello Field team" }]);
  });

  it("keeps an old room's delayed send confirmation out of the new chat", async () => {
    const chat = chatNet();
    const release = chat.holdNextSend();
    mocks.messages = chat.api("usr_me");
    const app = await mount(teamScope("member"));
    await click(await chatButton());
    await waitFor(() => expect(composer()).toBeTruthy());
    await typeIn("Sent to the first room only");
    await press("Enter");
    try {
      await waitFor(() => expect(chat.posts).toHaveLength(1));
      await act(async () => { app.setScope(otherProject()); });
      await waitFor(() => {
        expect(chat.creates).toHaveLength(2);
        expect(composer()).toBeTruthy();
      });
      await act(async () => { release(); });
      await waitFor(() => expect(chat.messages).toHaveLength(1));
      await tick();
      expect(chat.messages[0]?.conversation).toBe(chat.posts[0]?.conversation);
      expect(rows()).toEqual([]);
      expect(chat.posts).toHaveLength(1);
    } finally { release(); }
  });

  it("uses the Canvas Portal account even when the host messaging default points elsewhere", async () => {
    const chat = chatNet();
    mocks.messages = chat.api("usr_me", "member", { account: "acc_other", org: "org_other" });
    await mount(teamScope("member"));
    await click(await chatButton());
    await waitFor(() => expect(composer()).toBeTruthy());
    await typeIn("A note for the selected team");
    await press("Enter");
    await waitFor(() => expect(chat.messages).toHaveLength(1));
    expect(chat.routes.length).toBeGreaterThanOrEqual(4);
    expect(new Set(chat.routes.map(r => `${r.account}/${r.org}`))).toEqual(new Set(["acc_1/org_1"]));
  });

  it("does not show or replay an older profile's pending chat as a signed-in replacement", async () => {
    const chat = chatNet();
    let signedIn = "usr_me";
    const api = chat.api(() => signedIn);
    mocks.messages = api;
    const app = await mount(teamScope("member"));
    await click(await chatButton());
    await waitFor(() => expect(composer()).toBeTruthy());
    chat.up = false;
    await typeIn("Still waiting as the first person");
    await press("Enter");
    await waitFor(() => expect(rows()).toEqual(["You: Still waiting as the first person (Waiting to send)"]));
    signedIn = "usr_ben";
    chat.up = true;
    await act(async () => { app.setScope(teamScope("member", { id: signedIn, name: "Ben" })); });
    await waitFor(() => {
      expect(chat.creates.map(c => c.user)).toEqual(["usr_me", "usr_ben"]);
      expect(composer()).toBeTruthy();
    });
    const beforeReplay = rows();
    await act(async () => { await api.flush(); });
    expect({ beforeReplay, afterReplay: rows(), stored: chat.messages.map(m => m.body) }).toEqual({
      beforeReplay: [], afterReplay: [], stored: [],
    });
    await typeIn("Written by the second profile");
    await press("Enter");
    await waitFor(() => expect(chat.messages.map(m => [m.from, m.body])).toEqual([
      ["user:usr_ben", "Written by the second profile"],
    ]));
  });

  it("restores an explicitly saved chat draft for its author and conversation without sending", async () => {
    const chat = chatNet();
    let signedIn = "usr_me";
    mocks.messages = chat.api(() => signedIn);
    mocks.kv = fakeKv();
    const original = teamScope("member");
    const app = await mount(original);
    await click(await chatButton());
    await waitFor(() => expect(composer()).toBeTruthy());
    await typeIn("Still deciding about the release");
    await click(button("Save draft on this device"));
    await waitFor(() => expect(host.textContent).toContain("Draft saved on this device"));
    await act(async () => { app.setScope(otherProject()); });
    await waitFor(() => {
      expect(chat.creates).toHaveLength(2);
      expect(composer()?.value).toBe("");
    });
    signedIn = "usr_ben";
    await act(async () => { app.setScope(teamScope("member", { id: signedIn, name: "Ben" })); });
    await waitFor(() => {
      expect(chat.creates.at(-1)?.user).toBe("usr_ben");
      expect(composer()?.value).toBe("");
    });
    expect(host.textContent).not.toContain("Still deciding about the release");
    signedIn = "usr_me";
    await act(async () => { app.setScope(original); });
    await waitFor(() => expect(composer()?.value).toBe("Still deciding about the release"));
    expect(chat.posts).toEqual([]);
    await click(button("Send"));
    await waitFor(() => expect(chat.messages.map(m => m.body)).toEqual(["Still deciding about the release"]));
    await click(button("Close chat"));
    await click(await chatButton());
    await waitFor(() => expect(composer()?.value).toBe(""));
    expect(chat.posts).toHaveLength(1);
  });

  it("retries reading the private chat draft without closing chat or writing a message", async () => {
    const chat = chatNet(), device = fakeKv();
    mocks.messages = chat.api("usr_me");
    mocks.kv = device;
    await mount(teamScope("member"));
    await click(await chatButton());
    await waitFor(() => expect(composer()?.disabled).toBe(false));
    await typeIn("Private review thoughts");
    await click(button("Save draft on this device"));
    await waitFor(() => expect(host.textContent).toContain("Draft saved on this device"));
    const key = need([...device.store.keys()].find(k => k.includes("chat")), "chat draft key");
    const saved = device.store.get(key);
    await click(button("Close chat"));
    const get = device.get.bind(device);
    const reads: string[] = [];
    let refuse = true;
    const read = vi.spyOn(device, "get").mockImplementation(async (k) => {
      if (k === key || k === `${key}:sending`) reads.push(k);
      if (k === key && refuse) { refuse = false; throw new Error("Temporary private read failure"); }
      return get(k);
    });
    const write = vi.spyOn(device, "compareExchange");
    try {
      await click(await chatButton());
      await waitFor(() => expect(host.textContent).toContain("could not read the saved draft"));
      expect(composer()?.disabled).toBe(true);
      const retry = need(button("Retry reading draft"), "saved-draft retry");
      await click(retry);
      await waitFor(() => expect(composer()?.value).toBe("Private review thoughts"));
      expect(composer()?.disabled).toBe(false);
      await typeIn("Newer private review thoughts");
      await click(retry);
      await tick(20);
      expect(composer()?.value).toBe("Newer private review thoughts");
      expect(reads).toEqual([`${key}:sending`, key, `${key}:sending`, key]);
      expect(write).not.toHaveBeenCalled();
      expect(device.store.get(key)).toEqual(saved);
      expect(chat.posts).toEqual([]);
    } finally { read.mockRestore(); write.mockRestore(); }
  });

  it("holds a saved Canvas send after interruption and checks the exact receipt without resending", async () => {
    const chat = chatNet(), device = fakeKv();
    const original = teamScope("member");
    mocks.messages = chat.api("usr_me");
    mocks.kv = device;
    const app = await mount(original);
    await click(await chatButton());
    await waitFor(() => expect(composer()?.disabled).toBe(false));
    await typeIn("Private until confirmed");
    await click(button("Save draft on this device"));
    await waitFor(() => expect(host.textContent).toContain("Draft saved on this device"));
    const key = need([...device.store.keys()].find(k => k.includes("chat")), "[...device.store.keys()].find(k => k.includes('cha");
    const saved = device.store.get(key) as { id: string; text: string };
    const attemptId = "05f7b37e-2c0e-4cbc-9195-7a644e0a6e50";
    const conversation = need([...chat.convs.keys()][0], "[...chat.convs.keys()][0]");
    await click(button("Close chat"));
    // Model termination after persisting the hold but before dispatch. The original draft still exists.
    await device.set(`${key}:sending`, { v: 1, attemptId, conversation, author: "user:usr_me",
      original: saved.id, submitted: { ...saved, id: attemptId }, consumesDraft: true });
    await click(await chatButton());
    const held = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Unconfirmed chat send"]');
    await waitFor(() => expect(held()?.value).toBe("Private until confirmed"));
    expect(held()?.readOnly).toBe(true);
    expect(composer()?.value).toBe("");
    expect(button("Use saved draft")).toBeNull();
    expect(button("Discard saved draft")).toBeNull();
    await click(button("Check send"));
    await waitFor(() => expect(host.textContent).toContain("Portal has not confirmed this send"));
    expect(device.store.get(key)).toEqual(saved);
    expect(chat.posts).toEqual([]);
    await act(async () => { app.setScope(otherProject()); });
    await waitFor(() => expect(held()).toBeNull());
    await act(async () => { app.setScope(original); });
    await waitFor(() => expect(held()?.value).toBe("Private until confirmed"));
    await typeIn("Keep a newer draft");
    await click(button("Save draft on this device"));
    await waitFor(() => expect(host.textContent).toContain("Draft saved on this device"));
    expect(button("Send")?.disabled).toBe(true);
    // An unrelated write to the same room cannot clear the hold. Then model an actual committed matching send.
    chat.store(conversation, "usr_me", "A different send", crypto.randomUUID());
    await click(button("Check send"));
    await waitFor(() => expect(host.textContent).toContain("Portal has not confirmed this send"));
    await act(async () => { chat.store(conversation, "usr_me", saved.text, attemptId); });
    const clear = vi.spyOn(device, "compareExchange").mockResolvedValueOnce(false);
    await click(button("Check send"));
    await waitFor(() => expect(host.textContent).toContain("Portal confirmed this send, but Mini couldn’t clear it"));
    expect(host.textContent).not.toContain("This send is not confirmed");
    expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Confirmed chat send"]')?.value).toBe("Private until confirmed");
    expect(device.store.has(`${key}:sending`)).toBe(true);
    expect(chat.posts).toEqual([]);
    expect(composer()?.value).toBe("Keep a newer draft");
    const receiptReads = () => chat.routes.filter(route => route.method === "GET" && route.path.endsWith(`/receipts/${attemptId}`)).length;
    const readsBeforeCleanup = receiptReads();
    expect(readsBeforeCleanup).toBeGreaterThan(0);
    await click(button("Retry cleanup"));
    await waitFor(() => expect(host.querySelector('textarea[aria-label="Confirmed chat send"]')).toBeNull());
    expect(receiptReads()).toBe(readsBeforeCleanup);
    await waitFor(() => expect(held()).toBeNull());
    clear.mockRestore();
    expect(composer()?.value).toBe("Keep a newer draft");
    expect(device.store.get(key)).toMatchObject({ text: "Keep a newer draft" });
    expect(device.store.get(`${key}:sending`)).toBeUndefined();
    expect(chat.posts).toEqual([]);
  });

  it("keeps an acknowledged Canvas send confirmed when local cleanup first fails", async () => {
    const chat = chatNet(), device = fakeKv();
    mocks.messages = chat.api("usr_me");
    mocks.kv = device;
    await mount(teamScope("member"));
    await click(await chatButton());
    await waitFor(() => expect(composer()?.disabled).toBe(false));
    await typeIn("One acknowledged message");
    await click(button("Save draft on this device"));
    await waitFor(() => expect(host.textContent).toContain("Draft saved on this device"));
    const key = need([...device.store.keys()].find(k => k.includes("chat")), "stored chat draft");
    const compare = device.compareExchange.bind(device);
    let failClear = true;
    const mock = vi.spyOn(device, "compareExchange").mockImplementation(async (k, expected, replacement) => {
      if (k === `${key}:sending` && replacement === undefined && failClear) { failClear = false; return false; }
      return compare(k, expected, replacement);
    });
    try {
      await click(button("Send"));
      await waitFor(() => expect(button("Retry cleanup")).not.toBeNull());
      expect(host.textContent).toContain("Delivered. Retry to clear the saved copy");
      expect(host.textContent).not.toContain("This send is not confirmed");
      expect(chat.posts).toHaveLength(1);
      expect(chat.messages).toHaveLength(1);
      await click(button("Retry cleanup"));
      await waitFor(() => expect(button("Retry cleanup")).toBeNull());
      expect(device.store.has(`${key}:sending`)).toBe(false);
      expect(chat.posts).toHaveLength(1);
      expect(chat.routes.filter(route => route.path.includes("/receipts/"))).toEqual([]);
    } finally { mock.mockRestore(); }
  });

  it("does not clear a newer private draft when an older message is confirmed", async () => {
    const chat = chatNet();
    mocks.messages = chat.api("usr_me");
    mocks.kv = fakeKv();
    await mount(teamScope("member"));
    await click(await chatButton());
    await waitFor(() => expect(composer()).toBeTruthy());
    const release = chat.holdNextSend();
    try {
      await typeIn("The first message");
      await press("Enter");
      await waitFor(() => expect(chat.posts).toHaveLength(1));
      await typeIn("A different note I want to finish later");
      await click(button("Save draft on this device"));
      await waitFor(() => expect(host.textContent).toContain("Draft saved on this device"));
      await act(async () => { release(); });
      await waitFor(() => expect(chat.messages.map(m => m.body)).toEqual(["The first message"]));
      await click(button("Close chat"));
      await click(await chatButton());
      await waitFor(() => expect(composer()?.value).toBe("A different note I want to finish later"));
      expect(chat.posts).toHaveLength(1);
      await click(button("Discard saved draft"));
      await waitFor(() => expect(composer()?.value).toBe(""));
      expect(chat.messages).toHaveLength(1);
    } finally { release(); }
  });

  it("keeps the saved Canvas draft accessible beside newer text without discarding or sending either", async () => {
    const chat = chatNet();
    mocks.messages = chat.api("usr_me");
    mocks.kv = fakeKv();
    await mount(teamScope("member"));
    await click(await chatButton());
    await waitFor(() => expect(composer()?.disabled).toBe(false));
    await typeIn("A saved version of my review");
    await click(button("Save draft on this device"));
    await waitFor(() => expect(host.textContent).toContain("Draft saved on this device"));
    await typeIn("New text still in the composer");
    const saved = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Saved unsent chat draft"]');
    expect(saved()?.value).toBe("A saved version of my review");
    expect(saved()?.readOnly).toBe(true);
    const hint = saved()?.getAttribute("aria-describedby");
    expect(hint && document.getElementById(hint)?.textContent).toMatch(/empty message box/i);
    expect(button("Use saved draft")?.disabled).toBe(true);
    expect(composer()?.value).toBe("New text still in the composer");
    await typeIn("");
    expect(button("Use saved draft")?.disabled).toBe(false);
    button("Use saved draft")?.focus();
    await click(button("Use saved draft"));
    expect(document.activeElement).toBe(composer());
    expect(button("Use saved draft")).toBeNull();
    expect(composer()?.value).toBe("A saved version of my review");
    expect(host.querySelector('[role="status"]')?.textContent).toMatch(/restored.*not sent/i);
    expect(chat.posts).toHaveLength(0);
    await press("Enter");
    await waitFor(() => expect(chat.messages.map(m => m.body)).toEqual(["A saved version of my review"]));
    expect(chat.posts).toHaveLength(1);
  });

  it("discards a saved literal without clearing a newer draft with an identical-looking selected mention", async () => {
    const chat = chatNet();
    const asha = await teammate("Asha Rao", "member", "usr_asha");
    asha.setPresence({ cursor: { x: 1, y: 1 } });
    mocks.messages = chat.api("usr_me");
    const device = fakeKv();
    mocks.kv = device;
    await mount(teamScope("member"));
    await click(await chatButton());
    await vi.waitFor(() => expect(composer()?.disabled).toBe(false));
    await typeIn("Look @Asha Rao ");
    await click(button("Save draft on this device"));
    await vi.waitFor(() => expect(host.textContent).toContain("Draft saved on this device"));
    await typeIn("Look @as");
    await vi.waitFor(() => expect(host.querySelector('[role="option"]')?.textContent).toBe("Asha Rao"));
    await press("Enter");
    expect(composer()?.value).toBe("Look @Asha Rao ");
    expect(host.textContent).toContain("Draft has unsaved changes");
    await click(button("Discard saved draft"));
    await vi.waitFor(() => expect(button("Discard saved draft")).toBeNull());
    expect(composer()?.value).toBe("Look @Asha Rao ");
    expect(chat.posts).toHaveLength(0);
    await press("Enter");
    await vi.waitFor(() => expect(chat.messages.map(row => row.body)).toEqual(["Look @{user:usr_asha}"]));
  });

  it("does not replace a newer saved draft after an older send is refused", async () => {
    const chat = chatNet();
    mocks.messages = chat.api("usr_me");
    mocks.kv = fakeKv();
    await mount(teamScope("member"));
    await click(await chatButton());
    await waitFor(() => expect(composer()?.disabled).toBe(false));
    await typeIn("The old draft");
    await click(button("Save draft on this device"));
    await waitFor(() => expect(host.textContent).toContain("Draft saved on this device"));
    const release = chat.holdNextSend("refuse");
    try {
      await click(button("Send"));
      await waitFor(() => expect(chat.posts).toHaveLength(1));
      await typeIn("My newer draft");
      await click(button("Save draft on this device"));
      await waitFor(() => expect(host.textContent).toContain("Draft saved on this device"));
      await act(async () => release());
      const copy = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Saved unsent chat draft"]');
      await waitFor(() => expect(copy()?.value).toBe("My newer draft"));
      expect(chat.messages).toEqual([]);
      expect(chat.posts).toHaveLength(1);
    } finally { release(); }
  });

  it("offers a copyable saved chat draft to its original author after becoming view-only", async () => {
    const chat = chatNet();
    mocks.messages = chat.api("usr_me");
    mocks.kv = fakeKv();
    await mount(teamScope("member"));
    await click(await chatButton());
    await waitFor(() => expect(composer()).toBeTruthy());
    await typeIn("Keep this for the next review");
    await click(button("Save draft on this device"));
    await waitFor(() => expect(host.textContent).toContain("Draft saved on this device"));
    await act(async () => { render(null, host); });
    mocks.messages = chat.api("usr_me", "viewer");
    await mount(teamScope("viewer"));
    await click(await chatButton());
    const saved = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Saved unsent chat draft"]');
    await waitFor(() => expect(saved()?.value).toBe("Keep this for the next review"));
    expect(saved()?.readOnly).toBe(true);
    expect(button("Send")).toBeNull();
    await click(button("Discard saved draft"));
    await waitFor(() => expect(saved()).toBeNull());
    expect(chat.posts).toEqual([]);
  });

  it("shows a message sent offline as waiting, and stores it once when the portal is back", async () => {
    const chat = chatNet();
    mocks.messages = chat.api("usr_me");
    await mount(teamScope("member"));
    await tick(40);
    await click(await chatButton());
    expect(host.querySelector(".chat-note")?.textContent).toContain("No messages yet");
    chat.up = false;
    await typeIn("written on a train");
    await press("Enter");
    await tick(40);
    expect(rows()).toEqual(["You: written on a train (Waiting to send)"]);
    chat.up = true;
    await act(async () => { chat.resync(); });
    await tick(60);
    expect(rows()).toEqual(["You: written on a train"]);
    expect(host.querySelector(".chat-msg time")).toBeTruthy();
    expect(chat.messages.map((m) => m.body)).toEqual(["written on a train"]);
  });

  it("a chat that could not open while the portal was away opens when the canvas is live again", async () => {
    const chat = chatNet();
    chat.up = false;
    mocks.messages = chat.api("usr_me");
    await mount(teamScope("member"));
    await tick(40);
    await click(await chatButton());
    expect(host.querySelector(".chat")?.textContent).toContain("The portal cannot be reached.");
    await act(async () => { net.status("offline"); });
    chat.up = true;
    await act(async () => { net.status("live"); });
    await tick(60);
    expect(composer()).toBeTruthy();
    expect(host.querySelector(".chat-note")?.textContent).toContain("No messages yet");
    expect(chat.convs.size).toBe(1);
  });

  it("a viewer reads the chat without a composer, and someone not in it is told how to get in", async () => {
    const chat = chatNet();
    const c = chat.channel("canvas:canvas", ["usr_asha", "usr_me"]);
    chat.store(c.id, "usr_asha", "Welcome");
    mocks.messages = chat.api("usr_me", "viewer");
    await mount(teamScope("viewer"));
    await tick(40);
    await click(await chatButton());
    expect(rows()).toEqual(["Asha Rao: Welcome"]);
    expect(composer()).toBeNull();
    expect(host.querySelector(".chat")?.textContent).toContain("You can read this chat but not write in it.");
    await act(async () => { render(null, host); });

    c.members.delete("user:usr_me");
    mocks.messages = chat.api("usr_me", "viewer");
    await mount(teamScope("viewer"));
    await tick(40);
    await click(await chatButton());
    expect(host.querySelector(".chat")?.textContent).toContain("You can read this chat once someone who edits the board adds you or mentions you.");
    expect(composer()).toBeNull();
  });

  it("has no chat on a personal canvas", async () => {
    const chat = chatNet();
    mocks.messages = chat.api("usr_me");
    await mount(personalCollabScope("local:ws_1", { workspace: "My space" }));
    await tick(40);
    expect(barChat()).toBeNull();
    expect(await moreOffers("Chat", host)).toBe(false);
    expect(chat.creates).toEqual([]);
  });
});

// ---- comments on frames: a second room per canvas, beside the shapes
const ASHA = { id: "usr_asha", name: "Asha" };
const notesOf = async (name = "Asha", role: CollabRole = "member") => {
  const c = fakeCollab(teamScope(role, { id: `usr_${name.toLowerCase()}`, name }), net);
  const room = await c.collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote });
  opened.push(room);
  return room;
};
const twoFrames = (asha: CanvasRoom) => asha.batch([
  { op: "arr", key: "coords", value: { relativeAfter: 0 } },
  { op: "set", id: "asha1:1", value: rect({ kind: "frame", x: 100, y: 100, w: 300, h: 200 }), ifSeq: 0 },
  { op: "set", id: "asha1:2", value: rect({ kind: "frame", x: 500, y: 100, w: 200, h: 200 }), ifSeq: 0 },
]);
const pins = () => [...host.querySelectorAll<HTMLButtonElement>(".fb-pin")];
// A marker is placed by its wrapper (.pin-at), not by the button itself.
const pinAt = (frame: string) => need(pins().find((p) => p.dataset.frame === frame)?.parentElement, "pins().find((p) => p.dataset.frame === frame)").style.transform;
const commentButton = () => [...host.querySelectorAll<HTMLButtonElement>(".bar button")].find((b) => b.textContent === "Comment") ?? null;
const shownThreads = () => [...host.querySelectorAll(".fb-thread")];
const field = (label: string) => host.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`);
const write = async (label: string, text: string) => {
  const t = field(label);
  expect(t).toBeTruthy();
  await act(async () => { need(t, "t").value = text; need(t, "t").dispatchEvent(new Event("input", { bubbles: true })); });
  await click(need(need(t, "t").closest("form"), "need(t, 't').closest('form')").querySelector('button[type="submit"]'));
  await tick(40);
};

describe("Comments on frames", () => {
  const pickFrame = async (n: 1 | 2) => {
    const x = n === 1 ? 300 : 600;
    await pointer("pointerdown", x, 230);
    await pointer("pointerup", x, 230);
  };
  const fillFrame = async (n: 1 | 2, value: string) => {
    const input = must(field(`Comment on Frame ${n}`), "comment field");
    expect(input).toBeTruthy();
    await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
  };

  it.each(["comment", "reply"] as const)("keeps following the teammate while keyboard editing a private %s", async kind => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    if (kind === "reply") await notes.update(noteId("t"), newThread("asha1:1", ASHA, "Is this ready?", 1));
    mocks.settings = { labsFollow: true, labsEdgeMarks: true };
    await mount(teamScope("member"));
    await pickFrame(1);
    await click(commentButton());
    const label = kind === "reply" ? "Reply to Asha" : "Comment on Frame 1";
    if (kind === "reply") await openReply();
    await waitFor(() => expect(field(label)).not.toBeNull());
    const draft = must(field(label));
    asha.setPresence({ cursor: { x: 1800, y: 200 }, live: { view: { cx: 1800, cy: 300, zoom: 1 } } });
    await waitFor(() => expect(button("Go to Asha")).not.toBeNull());
    await click(button("Go to Asha"));
    await click(button("Follow"));
    const riding = () => host.querySelector(".follow-pill")?.textContent ?? "";
    await waitFor(() => expect(riding()).toContain("Following Asha."));
    const writes = [net.log.length, net.room(FEEDBACK_ROOM).log.length];

    await act(() => {
      draft.focus();
      draft.dispatchEvent(new KeyboardEvent("keydown", { key: "P", code: "KeyP", shiftKey: true, bubbles: true, cancelable: true }));
      draft.value = "Private note while following";
      draft.dispatchEvent(new Event("input", { bubbles: true }));
      draft.setSelectionRange(1, 6, "backward");
    });
    expect(document.activeElement).toBe(draft);
    expect(draft.value).toBe("Private note while following");
    expect([draft.selectionStart, draft.selectionEnd, draft.selectionDirection]).toEqual([1, 6, "backward"]);
    expect(riding()).toContain("Following Asha.");
    const localView = () => {
      const peer = peerOf(asha, "usr_me");
      return peer ? liveView(peer)?.cx : undefined;
    };
    asha.setPresence({ cursor: { x: 2400, y: 200 }, live: { view: { cx: 2400, cy: 300, zoom: 1 } } });
    await waitFor(() => expect(localView()).toBe(2400));
    expect(document.activeElement).toBe(draft);

    await act(() => canvas().focus());
    await key(" ", { code: "Space" });
    await act(() => { canvas().dispatchEvent(new KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true })); });
    expect(host.querySelector(".follow-pill")).toBeNull();
    expect(field(label)?.value).toBe("Private note while following");
    expect([net.log.length, net.room(FEEDBACK_ROOM).log.length]).toEqual(writes);
  });

  it("closes Comments on Escape, as its close button does", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    mocks.kv = fakeKv();
    await mount(teamScope("member"));
    await tick(40);
    await pickFrame(1);
    await click(commentButton());
    await waitFor(() => expect(field("Comment on Frame 1")?.readOnly).toBe(false));
    const heading = must(host.querySelector<HTMLElement>(".feedback .chat-title"), "Comments heading");
    await act(async () => { heading.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await waitFor(() => expect(host.querySelector(".feedback")).toBeNull());
  });

  it.each([
    { detail: "composing Escape", eventKey: "Escape", isComposing: true, keyCode: 0, repeat: false },
    { detail: "fallback composition Enter", eventKey: "Enter", isComposing: false, keyCode: 229, repeat: false },
    { detail: "held Enter", eventKey: "Enter", isComposing: false, keyCode: 0, repeat: true },
  ])("keeps the Canvas reply open and unsent on $detail", async ({ eventKey, isComposing, keyCode, repeat }) => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const thread = noteId("t") as ThreadId;
    await notes.update(thread, newThread("asha1:1", ASHA, "Fixture review", 1));
    mocks.kv = fakeKv();
    await mount(teamScope("member"));
    await tick(40);
    await pickFrame(1);
    await click(commentButton());
    await waitFor(() => expect(button("Reply")).not.toBeNull());
    await openReply();
    await waitFor(() => expect(field("Reply to Asha")?.readOnly).toBe(false));
    const area = must(field("Reply to Asha"), "reply editor");
    const text = "確認しました";
    await act(() => {
      area.focus();
      area.value = text;
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const composing = new KeyboardEvent("keydown", { key: eventKey, isComposing, repeat, bubbles: true, cancelable: true });
    Object.defineProperty(composing, "keyCode", { value: keyCode });
    await act(() => { area.dispatchEvent(composing); });
    await tick(40);
    expect(composing.defaultPrevented).toBe(repeat);
    expect(field("Reply to Asha")).toBe(area);
    expect(area.value).toBe(text);
    expect(document.activeElement).toBe(area);
    const replies = () => notes.entries().filter(entry => entry.value.kind === "reply").map(entry => entry.value);
    expect(replies()).toEqual([]);

    await act(() => { area.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await waitFor(() => expect(replies()).toMatchObject([{ thread, text }]));
  });

  it("restores a local unsent draft on reopen, only for the same stable frame, board and writer", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const local = fakeKv();
    mocks.kv = local;
    const open = async (scope: CollabScope, frame: 1 | 2) => {
      await act(async () => { render(null, host); });
      await mount(scope);
      await tick(40);
      await pickFrame(frame);
      await click(commentButton());
      await tick(40);
      await ready(frame);
    };
    // The composer is read-only until its saved draft has loaded; assert only after that.
    const ready = (frame: 1 | 2) => waitFor(() => expect(field(`Comment on Frame ${frame}`)?.readOnly).toBe(false));
    const self = teamScope("member");
    await open(self, 1);
    await fillFrame(1, "Exact private note");
    await waitFor(() => expect(host.querySelector(".feedback")?.textContent).toContain("Draft saved on this device only."));
    await click(button("Close comments"));
    await click(commentButton());
    await ready(1);
    expect(field("Comment on Frame 1")?.value).toBe("Exact private note");
    await open(self, 2);
    expect(field("Comment on Frame 2")?.value).toBe("");
    await open(teamScope("member", { id: "usr_other", name: "Me" }), 1);
    expect(field("Comment on Frame 1")?.value).toBe("");
    const separateBoard = { ...self, projectId: "project_other", key: collabScopeKey("workspace", { ...self, workspaceId: "ws_other" }) };
    await open(separateBoard, 1);
    expect(field("Comment on Frame 1")?.value).toBe("");
    await open(self, 1);
    expect(field("Comment on Frame 1")?.value).toBe("Exact private note");
    expect(notes.entries()).toEqual([]);
    await click(must(must(field("Comment on Frame 1"), "field").closest("form"), "form").querySelector('button[type="submit"]'));
    await tick(40);
    expect(notes.entries().map((e) => e.value)).toMatchObject([{ text: "Exact private note", frame: "asha1:1" }]);
    await open(self, 1);
    expect(field("Comment on Frame 1")?.value).toBe("");
    expect(notes.entries()).toHaveLength(1);
  });

  it.each(["frame", "reply"] as const)("retries only the saved %s draft after its local read fails", async (kind) => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const thread = noteId("t") as ThreadId;
    await notes.update(thread, newThread("asha1:1", ASHA, "Confirmed teammate feedback", 1));
    const self = teamScope("member");
    const local = fakeKv();
    const keyFor = (parts: string[]) => `canvas-feedback-draft:${JSON.stringify([self.key, "usr_me", FEEDBACK_ROOM, ...parts])}`;
    const target = keyFor(kind === "reply" ? [thread, "reply"] : ["asha1:1"]);
    const neighbor = keyFor(["asha1:2"]);
    await local.set(target, { text: "Recover my exact private review" });
    await local.set(neighbor, { text: "Keep the other frame draft" });
    const get = local.get.bind(local);
    let first = true;
    let finish = () => {};
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const reads = vi.spyOn(local, "get").mockImplementation(async name => {
      if (name === target) {
        if (first) { first = false; throw new Error("Fixture private draft read failed"); }
        await pending;
      }
      return get(name);
    });
    const writes = vi.spyOn(local, "compareExchange");
    mocks.kv = local;
    await mount(self);
    await pickFrame(1);
    await click(commentButton());
    await waitFor(() => expect(shownThreads()[0]?.textContent).toContain("Confirmed teammate feedback"));
    if (kind === "reply") await openReply();
    const label = kind === "reply" ? "Reply to Asha" : "Comment on Frame 1";
    await waitFor(() => expect(host.querySelector(".feedback")?.textContent).toContain("This device could not read your saved draft."));
    expect(field(label)?.readOnly).toBe(true);
    const retry = button("Retry reading saved draft");
    expect(retry, "private draft failure must offer a scoped read-only retry").toBeTruthy();
    expect(host.querySelector(".feedback")?.textContent).not.toContain("Reading your local draft…");
    const before = net.room(FEEDBACK_ROOM).log.length;
    const readCount = reads.mock.calls.length;
    await act(() => { retry?.click(); retry?.click(); });
    expect(reads.mock.calls.slice(readCount).map(([name]) => name)).toEqual([target]);
    expect(field(label)?.readOnly).toBe(true);
    await act(() => { finish(); });
    await waitFor(() => expect(field(label)?.value).toBe("Recover my exact private review"));
    expect(field(label)?.readOnly).toBe(false);
    expect(button("Retry reading saved draft")).toBeNull();
    expect(shownThreads()[0]?.textContent).toContain("Confirmed teammate feedback");
    expect(writes).not.toHaveBeenCalled();
    expect(reads.mock.calls.some(([name]) => name === neighbor)).toBe(false);
    expect(local.store.get(neighbor)).toEqual({ text: "Keep the other frame draft" });
    expect(net.room(FEEDBACK_ROOM).log).toHaveLength(before);
  });

  it("does not read more private removed-frame drafts after hiding the list", async () => {
    const local = fakeKv();
    const self = teamScope("member");
    mocks.kv = local;
    for (let i = 1; i <= 25; i++) {
      await local.set(`canvas-feedback-draft:${JSON.stringify([self.key, "usr_me", FEEDBACK_ROOM, `old:${1000 + i}`])}`, { text: `Private draft ${i}` });
    }
    await mount(self);
    await tick(40);
    await click(button("Comments"));
    await vi.waitFor(() => expect(button("View drafts for removed frames")).toBeTruthy());
    await click(button("View drafts for removed frames"));
    await vi.waitFor(() => expect(button("More removed-frame drafts")).toBeTruthy());
    const old = must(button("More removed-frame drafts"), "old More button");
    const list = vi.spyOn(local, "list");
    try {
      await act(() => { must(button("Hide drafts for removed frames"), "Hide drafts").click(); old.click(); });
      expect(list).not.toHaveBeenCalled();
      expect(field("Saved comment for a removed frame")).toBeNull();
      await click(button("View drafts for removed frames"));
      await vi.waitFor(() => expect(button("More removed-frame drafts")).toBeTruthy());
      expect(list).toHaveBeenCalledTimes(1);
    } finally { list.mockRestore(); }
  });

  it("does not report an empty removed-frame list when another page can contain a draft", async () => {
    const local = fakeKv();
    const self = teamScope("member");
    mocks.kv = local;
    const key = (i: number) => `canvas-feedback-draft:${JSON.stringify([self.key, "usr_me", FEEDBACK_ROOM, `old:${1000 + i}`])}`;
    for (let i = 1; i < 25; i++) await local.set(key(i), { text: " " });
    await local.set(key(25), { text: "Keep this private review" });
    const notes = await notesOf();
    const before = [...local.store.entries()];
    await mount(self);
    await tick(40);
    await click(button("Comments"));
    await vi.waitFor(() => expect(button("View drafts for removed frames")).toBeTruthy());
    await click(button("View drafts for removed frames"));
    await vi.waitFor(() => expect(button("More removed-frame drafts")).toBeTruthy());
    expect(host.textContent).not.toContain("No saved drafts for removed frames.");
    expect(host.textContent).toContain("No saved drafts on this page.");
    await click(button("More removed-frame drafts"));
    await vi.waitFor(() => expect(field("Saved comment for a removed frame")?.value).toBe("Keep this private review"));
    expect([...local.store.entries()]).toEqual(before);
    expect(notes.entries()).toEqual([]);
  });

  it("retries the failed second page of private removed-frame drafts without changing them", async () => {
    const local = fakeKv();
    const self = teamScope("member");
    mocks.kv = local;
    const draftKey = (i: number) => `canvas-feedback-draft:${JSON.stringify([self.key, "usr_me", FEEDBACK_ROOM, `old:${1000 + i}`])}`;
    for (let i = 1; i <= 25; i++) await local.set(draftKey(i), { text: `Private removed draft ${i}` });
    const notes = await notesOf();
    await mount(self);
    await tick(40);
    await click(button("Comments"));
    await vi.waitFor(() => expect(button("View drafts for removed frames")).toBeTruthy());
    await click(button("View drafts for removed frames"));
    await vi.waitFor(() => expect(button("More removed-frame drafts")).toBeTruthy());
    const before = [...local.store.entries()];
    const calls = vi.spyOn(local, "list").mockRejectedValueOnce(new Error("Fixture folder read failed"));
    try {
      await click(button("More removed-frame drafts"));
      await vi.waitFor(() => expect(host.textContent).toContain("Mini could not read your saved drafts"));
      await click(button("Retry reading removed-frame drafts"));
      await vi.waitFor(() => expect(field("Saved comment for a removed frame")?.value).toBe("Private removed draft 25"));
      expect(host.querySelectorAll('textarea[aria-label="Saved comment for a removed frame"]')).toHaveLength(1);
      expect(calls).toHaveBeenCalledTimes(2);
      expect([...local.store.entries()]).toEqual(before);
      expect(notes.entries()).toEqual([]);
    } finally { calls.mockRestore(); }
  });

  it("recovers a private fallback comment when a teammate deletes its selected frame", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await mount(teamScope("member")); // No durable draft storage. Keep this same Comments pane mounted.
    await tick(40);
    const removedDraft = "  Review on the removed frame.  ", survivingDraft = "Private draft on the other frame.";
    await pickFrame(2);
    await click(commentButton());
    await waitFor(() => expect(field("Comment on Frame 2")?.readOnly).toBe(false));
    await fillFrame(2, survivingDraft);
    await pickFrame(1);
    await waitFor(() => expect(field("Comment on Frame 1")?.readOnly).toBe(false));
    await fillFrame(1, removedDraft);

    const frame = must(asha.get("asha1:1"), "exact frame");
    const writes = [net.log.length, net.room(FEEDBACK_ROOM).log.length];
    await act(async () => { await asha.remove(frame.id, { ifSeq: frame.seq }); });
    const panel = () => host.querySelector("aside.feedback");
    await waitFor(() => expect(panel()?.getAttribute("aria-label")).toBe("Comments"));
    const disclosure = panel()?.querySelector<HTMLDetailsElement>("details");
    expect(disclosure, "the private text must be recoverable in All Comments").toBeTruthy();
    expect(disclosure?.open).toBe(false);
    await click(must(disclosure?.querySelector("summary")));
    expect(disclosure?.open).toBe(true);
    const copies = [...(disclosure?.querySelectorAll("textarea") ?? [])];
    expect(copies.map(copy => copy.value)).toEqual([removedDraft]);
    expect(copies[0]?.readOnly).toBe(true);
    expect(disclosure?.querySelector('button[type="submit"]')).toBeNull();
    expect(notes.entries()).toEqual([]);
    expect(net.room(FEEDBACK_ROOM).log).toHaveLength(must(writes[1]));

    await act(async () => { await asha.update(frame.id, frame.value, { ifSeq: 0 }); });
    await waitFor(() => expect(panel()?.querySelector("details")).toBeNull());
    await pickFrame(1);
    expect(field("Comment on Frame 1")?.value).toBe(removedDraft);
    expect(field("Comment on Frame 1")?.readOnly).toBe(false);
    await pickFrame(2);
    expect(field("Comment on Frame 2")?.value).toBe(survivingDraft);
    expect(net.log).toHaveLength(must(writes[0]) + 2); // Only the teammate's remove and restore.
    expect(net.room(FEEDBACK_ROOM).log).toHaveLength(must(writes[1]));
  });

  it("lets only the author copy a private draft after its frame is removed and Canvas reopens", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const local = fakeKv();
    mocks.kv = local;
    const self = teamScope("member");
    await mount(self);
    await tick(40);
    await pickFrame(1);
    await click(commentButton());
    await waitFor(() => expect(field("Comment on Frame 1")?.readOnly).toBe(false));
    await fillFrame(1, "Private review for the removed frame");
    await tick();
    await pickFrame(2);
    await waitFor(() => expect(field("Comment on Frame 2")?.readOnly).toBe(false));
    await fillFrame(2, "Private review for the surviving frame");
    await tick();
    const old = must(asha.get("asha1:1"), "original frame");
    await asha.remove("asha1:1", { ifSeq: old.seq });

    const openRemoved = async (scope: CollabScope) => {
      await act(async () => render(null, host));
      await mount(scope);
      await tick(40);
      await click(button("Comments"));
      await waitFor(() => expect(button("View drafts for removed frames")).toBeTruthy());
      await click(button("View drafts for removed frames"));
    };
    await openRemoved(teamScope("member", { id: "usr_other", name: "Other" }));
    await waitFor(() => expect(host.textContent).toContain("No saved drafts for removed frames."));
    expect(field("Saved comment for a removed frame")).toBeNull();

    await openRemoved(self);
    await waitFor(() => expect(field("Saved comment for a removed frame")?.value).toBe("Private review for the removed frame"));
    expect(field("Saved comment for a removed frame")?.readOnly).toBe(true);
    expect(host.querySelector(".feedback")?.textContent).not.toContain("Private review for the surviving frame");
    expect(notes.entries()).toEqual([]);
    const keys = [...local.store.keys()].filter(key => key.startsWith("canvas-feedback-draft:"));
    expect(keys).toHaveLength(2);

    // An unresolved local submission is copyable, but never represented as definitely unsent or retried.
    const removedKey = must(keys.find(key => key.includes("asha1:1")), "removed frame draft key");
    const originalDraft = local.store.get(removedKey);
    await local.set(removedKey, { text:"Private review for the removed frame", sending:"test-pending-comment" });
    await click(button("Hide drafts for removed frames"));
    await click(button("View drafts for removed frames"));
    await waitFor(() => expect(field("Saved comment for a removed frame")?.parentElement?.textContent).toContain("Delivery not confirmed"));
    expect(notes.entries()).toEqual([]);
    expect(local.store.get(removedKey)).toMatchObject({ sending:"test-pending-comment" });
    await local.set(removedKey, originalDraft);

    await asha.update("asha1:1", old.value, { ifSeq: 0 });
    await waitFor(() => expect(field("Saved comment for a removed frame")).toBeNull());
    expect(notes.entries()).toEqual([]);
    expect(local.store.get(removedKey)).toEqual(originalDraft);
  });

  it("keeps a Canvas comment private if Comments closes while the send is only reserved", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const local = fakeKv();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let claimed = false;
    const exchange = local.compareExchange;
    local.compareExchange = async (...args) => {
      if ((args[2] as { sending?: string } | undefined)?.sending) { claimed = true; await held; }
      return exchange(...args);
    };
    mocks.kv = local;
    await mount(teamScope("member"));
    await pickFrame(1);
    await click(commentButton());
    await waitFor(() => expect(field("Comment on Frame 1")?.readOnly).toBe(false));
    await fillFrame(1, "Keep this private until I reopen");
    await waitFor(() => expect(host.textContent).toContain("Draft saved on this device only."));
    const key = must([...local.store.keys()].find(key => key.startsWith("canvas-feedback-draft:")), "frame draft key");
    const submit = () => must(field("Comment on Frame 1"), "comment").closest("form")?.querySelector('button[type="submit"]') ?? null;
    await click(submit());
    try {
      await waitFor(() => expect(claimed).toBe(true));
      await click(button("Close comments"));
    } finally { release(); }
    await tick(60);
    expect(notes.entries()).toEqual([]);
    expect(local.store.get(key)).toEqual({ text: "Keep this private until I reopen" });

    await click(commentButton());
    await waitFor(() => expect(field("Comment on Frame 1")?.value).toBe("Keep this private until I reopen"));
    await click(submit());
    await waitFor(() => expect(notes.entries()).toHaveLength(1));
    expect(notes.entries()[0]?.value).toMatchObject({ kind: "thread", frame: "asha1:1", text: "Keep this private until I reopen" });
  });

  it.each([false, true])("reports only the latest same-text private draft edit (older refusal: %s)", async refuseFirst => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const local = fakeKv();
    const exchange = local.compareExchange;
    let releaseFirst!: () => void, releaseLatest!: () => void;
    const first = new Promise<void>(resolve => { releaseFirst = resolve; });
    const latest = new Promise<void>(resolve => { releaseLatest = resolve; });
    let calls = 0;
    let draftKey = "";
    local.compareExchange = async (...args) => {
      if (args[0].startsWith("canvas-feedback-draft:")) {
        draftKey = args[0];
        if (++calls === 1) {
          await first;
          if (refuseFirst) throw new Error("Earlier private write was refused.");
        }
        if (calls === 3) await latest;
      }
      return exchange(...args);
    };
    mocks.kv = local;
    await mount(teamScope("member"));
    await pickFrame(1);
    await click(commentButton());
    await waitFor(() => expect(field("Comment on Frame 1")?.readOnly).toBe(false));
    try {
      await fillFrame(1, "First and latest");
      await waitFor(() => expect(calls).toBe(1));
      await fillFrame(1, "Middle");
      await fillFrame(1, "First and latest");
      await act(async () => { releaseFirst(); await first; });
      await waitFor(() => expect(calls).toBe(3));
      expect(local.store.get(draftKey)).toEqual({ text: "Middle" });
      expect(field("Comment on Frame 1")?.value).toBe("First and latest");
      expect(host.textContent).toContain("Saving on this device");
      expect(host.textContent).not.toContain("Draft saved on this device only.");
      expect(host.textContent).not.toContain("Earlier private write was refused.");
      await act(async () => { releaseLatest(); await latest; });
      await waitFor(() => expect(host.textContent).toContain("Draft saved on this device only."));
      expect(local.store.get(draftKey)).toEqual({ text: "First and latest" });
      expect(notes.entries()).toEqual([]);
    } finally { releaseFirst(); releaseLatest(); }
  });

  it.each(["different row", "unnumbered"] as const)("keeps a frame draft private after a %s send reply", async mode => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const local = fakeKv();
    mocks.kv = local;
    const replied = vi.fn();
    await mount(teamScope("member"), client => {
      const open = client.collab.room.bind(client.collab);
      client.collab.room = async <T, A>(name: string, opts?: CollabRoomOptions<T>) => {
        const room = await open<T, A>(name, opts);
        if (name === FEEDBACK_ROOM) vi.spyOn(room, "update").mockImplementation(async (id, value) => {
          replied(id, value);
          return { id: mode === "different row" ? noteId("t") : id, seq: mode === "unnumbered" ? 0 : 1, value, by: "usr_ben", at: 1 };
        });
        return room;
      };
    });
    await pickFrame(1);
    await click(commentButton());
    await waitFor(() => expect(field("Comment on Frame 1")?.readOnly).toBe(false));
    await fillFrame(1, "Keep the private edit");
    await waitFor(() => expect(host.textContent).toContain("Draft saved on this device only."));
    await click(must(field("Comment on Frame 1"), "frame draft").closest("form")?.querySelector('button[type="submit"]') ?? null);
    await waitFor(() => expect(replied).toHaveBeenCalledTimes(1));
    expect(host.textContent).toContain("Delivery not confirmed.");
    expect(host.textContent).not.toContain("Comment sent.");
    expect(field("Comment on Frame 1")?.value).toBe("Keep the private edit");
    expect([...local.store.values()]).toContainEqual({ text: "Keep the private edit", sending: replied.mock.calls[0]?.[0] });
    expect(notes.entries()).toEqual([]);
  });

  it.each([false, true])("keeps a confirmed Canvas frame comment visible if local cleanup fails (new private draft: %s)", async changed => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const local = fakeKv();
    const exchange = local.compareExchange;
    let refused = false;
    const cleanup = vi.fn(async (...args: Parameters<typeof exchange>) => {
      if (args[0].startsWith("canvas-feedback-draft:") && (args[1] as { sending?: string } | undefined)?.sending && args[2] === undefined) {
        if (!refused) { refused = true; throw new Error("Fixture refused the first local cleanup"); }
      }
      return exchange(...args);
    });
    local.compareExchange = cleanup;
    mocks.kv = local;
    await mount(teamScope("member"));
    await pickFrame(1);
    await click(commentButton());
    await waitFor(() => expect(field("Comment on Frame 1")?.readOnly).toBe(false));
    await fillFrame(1, "Checked from this frame");
    await waitFor(() => expect(host.textContent).toContain("Draft saved on this device only."));
    await click(must(field("Comment on Frame 1"), "frame draft").closest("form")?.querySelector('button[type="submit"]') ?? null);
    await waitFor(() => expect(notes.entries()).toHaveLength(1));
    await waitFor(() => expect(button("Retry local cleanup")?.disabled).toBe(false));
    expect(host.textContent).toContain("Comment sent");
    expect(host.textContent).not.toContain("Delivery not confirmed");
    const sent = notes.entries()[0]?.id;
    await tick(600);
    expect(cleanup.mock.calls.filter(([, old, next]) => (old as { sending?:string } | undefined)?.sending && next === undefined)).toHaveLength(1);
    const newer = "  Another view’s private draft\nexactly  ";
    const key = cleanup.mock.calls.find(([, old, next]) => (old as { sending?: string } | undefined)?.sending && next === undefined)?.[0];
    if (changed) {
      const target = must(key);
      // The other view confirms the same delivery and then starts its next message on this device.
      expect(await exchange(target, local.store.get(target), undefined)).toBe(true);
      expect(await exchange(target, undefined, { text: newer })).toBe(true);
    }
    await click(button("Retry local cleanup"));
    await waitFor(() => expect(field("Comment on Frame 1")?.value).toBe(changed ? newer : ""));
    if (changed) {
      expect(local.store.get(must(key))).toEqual({ text: newer });
      expect(field("Comment on Frame 1")?.readOnly).toBe(false);
      expect(host.textContent).toContain("Draft saved on this device only.");
    }
    expect(notes.entries().map(row => row.id)).toEqual([sent]);
    expect(button("Retry local cleanup")).toBeNull();
  });

  it("keeps the private draft instead of posting if its frame is removed while the send is reserved", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const local = fakeKv();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let claimed = false;
    const exchange = local.compareExchange;
    local.compareExchange = async (...args) => {
      if ((args[2] as { sending?: string } | undefined)?.sending) {
        claimed = true;
        await held;
      }
      return exchange(...args);
    };
    mocks.kv = local;
    await mount(teamScope("member"));
    await pickFrame(1);
    await click(commentButton());
    await waitFor(() => expect(field("Comment on Frame 1")?.readOnly).toBe(false));
    await fillFrame(1, "Keep the exact private review");
    await waitFor(() => expect(host.textContent).toContain("Draft saved on this device only."));
    const frameKey = must([...local.store.keys()].find(key => key.startsWith("canvas-feedback-draft:")), "frame draft key");
    await click(must(field("Comment on Frame 1"), "frame draft").closest("form")?.querySelector('button[type="submit"]') ?? null);
    try {
      await waitFor(() => expect(claimed).toBe(true));
      const old = must(asha.get("asha1:1"), "original frame");
      await asha.remove("asha1:1", { ifSeq: old.seq });
      await waitFor(() => expect(field("Comment on Frame 1")).toBeNull());
    } finally { release(); }
    await tick(60);
    expect(notes.entries()).toEqual([]);
    expect(local.store.get(frameKey)).toEqual({ text: "Keep the exact private review" });
    await click(button("View drafts for removed frames"));
    await waitFor(() => expect(field("Saved comment for a removed frame")?.value).toBe("Keep the exact private review"));
  });

  it.each([true, false])("keeps the exact private frame draft readable when a teammate fills the comments room (saved: %s)", async saved => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const local = fakeKv();
    const exchange = vi.spyOn(local, "compareExchange");
    if (saved) mocks.kv = local;
    await mount(teamScope("member"));
    await pickFrame(1);
    await click(commentButton());
    await waitFor(() => expect(field("Comment on Frame 1")?.readOnly).toBe(false));
    const draft = "  Keep this review\nUntil there is space  ";
    await fillFrame(1, draft);
    if (saved) await waitFor(() => expect(host.textContent).toContain("Draft saved on this device only."));
    const frameKey = saved ? must([...local.store.keys()].find(key => key.startsWith("canvas-feedback-draft:")), "frame draft key") : undefined;
    const before = exchange.mock.calls.length;
    const comments = net.room(FEEDBACK_ROOM);

    const peer = Array.from({ length: COLLAB_LIMITS.roomEntries }, (_, i) => ({
      op: "set" as const, id: noteId("t"), value: newThread("asha1:2", ASHA, `Peer comment ${i + 1}`, i + 1), ifSeq: 0,
    }));
    await act(async () => { await notes.batch(peer); });
    await waitFor(() => expect(host.textContent).toContain("This board holds the most comments"));
    const copy = host.querySelector<HTMLTextAreaElement>(".feedback textarea[readonly]");
    expect(copy?.value, "the exact private draft must remain copyable when the room fills").toBe(draft);
    expect(copy?.readOnly).toBe(true);
    expect(copy?.labels?.[0]?.textContent).toBe(saved ? "Saved draft for Frame 1" : "Unsent comment for Frame 1");
    expect(host.querySelector('.feedback button[type="submit"]')).toBeNull();
    if (frameKey) expect(await local.get(frameKey)).toEqual({ text: draft });
    expect(exchange.mock.calls).toHaveLength(before);
    expect(comments.log).toEqual(peer.map(({ id }) => expect.objectContaining({ op: "set", id })));

    const freed = must(peer.at(-1));
    await act(async () => { await notes.remove(freed.id); });
    await waitFor(() => expect(field("Comment on Frame 1")?.value).toBe(draft));
    expect(field("Comment on Frame 1")?.readOnly).toBe(false);
    expect(comments.log).toHaveLength(peer.length + 1);
    expect(exchange.mock.calls).toHaveLength(before);
    await click(must(field("Comment on Frame 1")).closest("form")?.querySelector('button[type="submit"]') ?? null);
    await waitFor(() => expect(notes.entries().map(row => row.value.text)).toContain(draft.trim()));
    expect(comments.log).toHaveLength(peer.length + 2);
  });

  it.each([true, false])("keeps first fallback comment composition when a teammate fills the room (finish: %s)", async finish => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf(), relay = net.room(FEEDBACK_ROOM);
    const peer = Array.from({ length: COLLAB_LIMITS.roomEntries - 1 }, (_, i) => ({
      op: "set" as const, id: noteId("t"), value: newThread("asha1:2", ASHA, `Peer comment ${i + 1}`, i + 1), ifSeq: 0,
    }));
    await notes.batch(peer);
    await mount(teamScope("member")); // No local draft storage.
    await pickFrame(1);
    await click(commentButton());
    await waitFor(() => expect(field("Comment on Frame 1")?.readOnly).toBe(false));
    const editor = must(field("Comment on Frame 1"));
    const interim = "確";
    await act(() => {
      editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      editor.value = interim; // A first preedit, no input event to stage it.
    });
    const peerId = noteId("t");
    await act(async () => { await notes.update(peerId, newThread("asha1:2", ASHA, "Last available slot", 900)); });
    await waitFor(() => expect(host.textContent).toContain("This board holds the most comments"));
    expect(field("Comment on Frame 1")).toBe(editor);
    expect(editor.value).toBe(interim);
    expect(editor.readOnly).toBe(false);
    const submit = must(editor.closest("form")?.querySelector<HTMLButtonElement>('button[type="submit"]'));
    expect(submit.disabled).toBe(true);
    const writes = relay.log.length;
    const final = finish ? "  確認中のコメント  " : "";
    await act(() => {
      editor.value = final;
      editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: final }));
    });
    expect(field("Comment on Frame 1")).toBeNull();
    const copy = host.querySelector<HTMLTextAreaElement>(".feedback textarea[readonly]");
    if (finish) {
      expect(copy?.value).toBe(final);
      expect(copy?.readOnly).toBe(true);
    } else expect(copy).toBeNull();
    expect(relay.log).toHaveLength(writes);

    await act(async () => { await notes.remove(peerId); });
    await waitFor(() => expect(field("Comment on Frame 1")?.value).toBe(final));
    expect(relay.log).toHaveLength(writes + 1);
    if (finish) {
      await click(must(field("Comment on Frame 1")).closest("form")?.querySelector('button[type="submit"]') ?? null);
      await waitFor(() => expect(notes.entries().map(row => row.value.text)).toContain(final.trim()));
      expect(relay.log).toHaveLength(writes + 2);
    }
  });

  it("lets the original reviewer copy an unsent frame draft after becoming view-only", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const local = fakeKv();
    mocks.kv = local;
    const open = async (role: CollabRole) => {
      await act(async () => { render(null, host); });
      await mount(teamScope(role));
      await tick(40);
      await pickFrame(1);
      if (role === "member") await click(commentButton());
      else await click(button("Comments"));
      await tick(40);
    };
    await open("member");
    await fillFrame(1, "Copy this unfinished review.");
    await tick();
    expect(host.querySelector(".feedback")?.textContent).toContain("Draft saved on this device only.");
    await open("viewer");
    const draft = host.querySelector<HTMLTextAreaElement>(".feedback textarea[readonly]");
    expect(draft?.labels?.[0]?.textContent).toBe("Saved draft for Frame 1");
    expect(draft?.value).toBe("Copy this unfinished review.");
    expect(draft?.readOnly).toBe(true);
    expect(host.querySelector('.feedback button[type="submit"]')).toBeNull();
    expect(notes.entries()).toEqual([]);

    await open("member");
    expect(field("Comment on Frame 1")?.value).toBe("Copy this unfinished review.");
    expect(notes.entries()).toEqual([]);
    // Each of these buttons goes as it is pressed, and the keyboard moves to the one in its place.
    button("Discard draft…")?.focus();
    await click(button("Discard draft…"));
    expect(document.activeElement).toBe(must(button("Keep draft")));
    await click(button("Keep draft"));
    expect(document.activeElement).toBe(must(button("Discard draft…")));

    await open("viewer");
    await click(button("Discard draft…"));
    const keep = must(button("Keep draft"), "Keep draft");
    const staleDiscard = must(button("Discard local copy"), "Discard local copy");
    await act(() => { keep.click(); staleDiscard.click(); });
    await tick();
    expect(host.querySelector<HTMLTextAreaElement>(".feedback textarea[readonly]")?.value).toBe("Copy this unfinished review.");
    await click(button("Discard draft…"));
    const key = must([...local.store.keys()].find(key => key.startsWith("canvas-feedback-draft:")), "frame draft key");
    await local.set(key, { text: "A newer copy from another pane." });
    await click(button("Discard local copy"));
    await tick();
    expect(host.querySelector(".feedback")?.textContent).toContain("newer saved copy");
    expect(await local.get(key)).toEqual({ text: "A newer copy from another pane." });
    expect(notes.entries()).toEqual([]);

    await open("viewer");
    expect(host.querySelector<HTMLTextAreaElement>(".feedback textarea[readonly]")?.value).toBe("A newer copy from another pane.");
    await click(button("Discard draft…"));
    await click(button("Discard local copy"));
    await tick();
    expect(await local.get(key)).toBeUndefined();
    expect(notes.entries()).toEqual([]);
    await open("member");
    expect(field("Comment on Frame 1")?.value).toBe("");
    await fillFrame(1, "Not this after all.");
    await tick();
    await click(button("Discard draft…"));
    button("Discard local copy")?.focus();
    await click(button("Discard local copy"));
    await tick();
    expect(field("Comment on Frame 1")?.value).toBe("");
    expect(document.activeElement).toBe(field("Comment on Frame 1"));
  });

  it("does not offer a second send after the panel is closed while a persisted submission is in flight", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    mocks.kv = fakeKv();
    await mount(teamScope("member"));
    await tick(40);
    await pickFrame(1);
    await click(commentButton());
    await fillFrame(1, "Sent once only");
    const relay = net.room(FEEDBACK_ROOM);
    relay.pause();
    try {
      await click(must(must(field("Comment on Frame 1"), "field").closest("form"), "form").querySelector('button[type="submit"]'));
      expect(relay.waiting).toBe(1);
      await click(button("Close comments"));
      await click(commentButton());
      expect(field("Comment on Frame 1")?.readOnly).toBe(true);
      expect(host.querySelector(".feedback")?.textContent).toContain("Delivery not confirmed.");
      expect(button("Discard draft…")).toBeNull();
      expect(relay.waiting).toBe(1);
    } finally { relay.resume(); }
    await waitFor(async () => {
      await tick(30);
      expect(field("Comment on Frame 1")?.value).toBe("");
    }, { timeout: 1400 });
    expect(notes.entries().map((e) => e.value)).toMatchObject([{ text: "Sent once only", frame: "asha1:1" }]);
  });

  it("restores unsent replies by exact thread and author, without posting when the panel reopens", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const one = noteId("t") as ThreadId, two = noteId("t") as ThreadId;
    await notes.update(one, newThread("asha1:1", ASHA, "First review", 1));
    await notes.update(two, newThread("asha1:1", ASHA, "Second review", 2));
    mocks.kv = fakeKv();
    const open = async (scope: CollabScope) => {
      await act(async () => { render(null, host); });
      await mount(scope); await tick(40); await pickFrame(1); await click(commentButton());
    };
    const reply = async (name: string) => {
      const thread = shownThreads().find((e) => e.querySelector(".chat-body")?.textContent === name);
      const b = [...(thread?.querySelectorAll("button") ?? [])].find((x) => x.textContent === "Reply");
      await click(b ?? null);
    };
    const typeReply = async (text: string) => {
      const t = must(field("Reply to Asha"), "reply field");
      expect(t).toBeTruthy();
      await act(async () => { t.value = text; t.dispatchEvent(new Event("input", { bubbles: true })); });
      await tick();
    };
    const me = teamScope("member");
    await open(me);
    await reply("First review"); await typeReply("Private first reply");
    await click(button("Close reply"));
    await reply("Second review"); await typeReply("Private second reply");
    await click(button("Close comments"));
    await click(commentButton());
    await reply("First review");
    expect(field("Reply to Asha")?.value).toBe("Private first reply");
    expect(notes.entries().filter((e) => e.value.kind === "reply")).toEqual([]);
    await open(teamScope("member", { id: "usr_other", name: "Me" }));
    await reply("First review"); expect(field("Reply to Asha")?.value).toBe("");
    await open(me);
    await reply("Second review");
    expect(field("Reply to Asha")?.value).toBe("Private second reply");
    await click(must(must(field("Reply to Asha"), "field").closest("form"), "form").querySelector('button[type="submit"]'));
    await tick(40);
    expect(notes.entries().filter((e) => e.value.kind === "reply").map((e) => e.value)).toMatchObject([
      { thread: two, text: "Private second reply", author: { id: "usr_me" } },
    ]);
    await click(button("Close reply"));
    await reply("First review"); expect(field("Reply to Asha")?.value).toBe("Private first reply");
  });

  it("keeps a reply private when its editor is closed and reopened during the local reservation", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const thread = noteId("t") as ThreadId;
    await notes.update(thread, newThread("asha1:1", ASHA, "Review this", 1));
    const local = fakeKv();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let claimed = false;
    const exchange = local.compareExchange;
    local.compareExchange = async (...args) => {
      if ((args[2] as { sending?: string } | undefined)?.sending) { claimed = true; await held; }
      return exchange(...args);
    };
    mocks.kv = local;
    await mount(teamScope("member"));
    await tick(40);
    await pickFrame(1);
    await click(commentButton());
    await tick(40);
    const openReply = () => [...(shownThreads().find(el => el.textContent?.includes("Review this"))?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === "Reply") ?? null;
    await waitFor(() => expect(openReply()).toBeTruthy());
    await click(openReply());
    await tick(40);
    await waitFor(() => expect(field("Reply to Asha")?.readOnly).toBe(false));
    const editor = must(field("Reply to Asha"), "reply");
    await act(() => {
      editor.value = "Keep this reply private";
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await waitFor(() => expect(host.textContent).toContain("Draft saved on this device only."));
    const key = must([...local.store.keys()].find(key => key.includes(thread)), "reply key");
    const submit = () => must(field("Reply to Asha"), "reply").closest("form")?.querySelector('button[type="submit"]') ?? null;
    await click(submit());
    try {
      await waitFor(() => expect(claimed).toBe(true));
      await click(button("Close reply"));
      await click(openReply());
    } finally { release(); }
    await tick(60);
    const replies = () => notes.entries().filter(e => e.value.kind === "reply");
    expect(replies()).toEqual([]);
    expect(local.store.get(key)).toEqual({ text: "Keep this reply private" });
    expect(field("Reply to Asha")?.value).toBe("Keep this reply private");
    await click(submit());
    await waitFor(() => expect(replies()).toHaveLength(1));
    expect(replies()[0]?.value).toMatchObject({ thread, text: "Keep this reply private" });
  });

  it.each(["viewer", "resolved"] as const)("recovers only the requested private reply after a %s reopen", async mode => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const thread = noteId("t") as ThreadId;
    const other = noteId("t") as ThreadId;
    await notes.update(thread, newThread("asha1:1", ASHA, "Original review", 1));
    await notes.update(other, newThread("asha1:1", ASHA, "Neighboring review", 2));
    const local = fakeKv();
    const member = teamScope("member");
    const replyKey = (id: ThreadId) => `canvas-feedback-draft:${JSON.stringify([member.key, "usr_me", FEEDBACK_ROOM, id, "reply"])}`;
    await local.set(replyKey(other), { text: "A neighboring private reply" });
    mocks.kv = local;

    const onThread = (text: string) => shownThreads().find(li => li.querySelector(".chat-body")?.textContent === text);
    const buttonIn = (title: string, label: string) =>
      [...(onThread(title)?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === label) ?? null;
    await mount(member);
    await pickFrame(1);
    await click(commentButton());
    await waitFor(() => expect(buttonIn("Original review", "Reply")).toBeTruthy());
    await click(buttonIn("Original review", "Reply"));
    await waitFor(() => expect(field("Reply to Asha")?.readOnly).toBe(false));
    const draft = must(field("Reply to Asha"), "original reply editor");
    const text = "My unfinished reply for this thread";
    await act(() => { draft.value = text; draft.dispatchEvent(new Event("input", { bubbles: true })); });
    const targetKey = replyKey(thread);
    await waitFor(() => expect(local.store.get(targetKey)).toEqual({ text }));
    await click(button("Close comments"));
    if (mode === "resolved") {
      await notes.patch(thread, resolution(ASHA, 3), must(notes.get(thread), "review").value);
    }

    const reads = vi.spyOn(local, "get");
    const draftReads = () => reads.mock.calls.map(([key]) => key).filter(key => key.endsWith('"reply"]'));
    const wire = net.room(FEEDBACK_ROOM);
    const before = wire.log.length;
    await act(() => { render(null, host); });
    await mount(mode === "viewer" ? teamScope("viewer") : member);
    await pickFrame(1);
    await click(host.querySelector('button[aria-label^="Comments"]'));
    await waitFor(() => expect(onThread("Original review")).toBeTruthy());
    expect(draftReads()).toEqual([]);
    const check = buttonIn("Original review", "Check saved reply");
    expect(check, "an authorized author needs a way to reopen a saved reply without write access to the thread").toBeTruthy();
    await act(() => { check?.click(); check?.click(); });
    const copy = () => onThread("Original review")?.querySelector<HTMLTextAreaElement>("textarea[readonly]");
    await waitFor(() => expect(copy()?.value).toBe(text));
    expect(copy()?.labels?.[0]?.textContent).toBe("Saved reply to Asha");
    expect(onThread("Original review")?.querySelector('button[type="submit"]')).toBeNull();
    expect(onThread("Neighboring review")?.querySelector("textarea")).toBeNull();
    expect(draftReads()).toEqual([targetKey]);
    expect(local.store.get(targetKey)).toEqual({ text });
    expect(local.store.get(replyKey(other))).toEqual({ text: "A neighboring private reply" });

    if (mode === "viewer") {
      const oldNeighbor = must(buttonIn("Neighboring review", "Check saved reply"), "neighbor review control");
      await act(() => wire.status("access-removed"));
      await waitFor(() => expect(host.textContent).toContain("Comments are no longer available here."));
      expect(copy()).toBeUndefined();
      expect(host.textContent).not.toContain("Check saved reply");
      await act(() => oldNeighbor.click());
      expect(draftReads()).toEqual([targetKey]);
    } else {
      await click(buttonIn("Original review", "Hide saved reply"));
      expect(copy()).toBeNull();
    }
    expect(wire.log).toHaveLength(before);
  });

  it.each(["focused Reply", "outside focus"] as const)("keeps keyboard position when a teammate resolves the thread: %s", async focus => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const thread = noteId("t"), other = noteId("t");
    await notes.update(thread, newThread("asha1:1", ASHA, "Review the original details", 1), { ifSeq: 0 });
    await notes.update(other, newThread("asha1:1", ASHA, "Leave this other discussion open", 2), { ifSeq: 0 });
    await mount(teamScope("member"));
    await click(button("Comments"));
    const row = (text: string) => shownThreads().find(t => t.querySelector(".chat-body")?.textContent === text);
    const focusThread = () => row("Review the original details");
    await waitFor(() => expect(focusThread()?.querySelector(".fb-reply-trigger")).toBeTruthy());
    const reply = must(focusThread()?.querySelector<HTMLElement>(".fb-reply-trigger"), "original Reply");
    const control = focus === "focused Reply" ? reply : canvas();
    control.focus();
    expect(document.activeElement).toBe(control);
    const writes = [net.log.length, net.room(FEEDBACK_ROOM).log.length];

    await act(async () => { await notes.patch(thread, resolution(ASHA, 3), must(notes.get(thread)).value); });
    await waitFor(() => expect(focusThread()?.textContent).toContain("Resolved by Asha"));
    const resolved = must(focusThread(), "same resolved thread");
    expect(reply.isConnected).toBe(false);
    expect(shownThreads()[0]?.querySelector(".chat-body")?.textContent).toBe("Leave this other discussion open");
    expect(row("Leave this other discussion open")?.querySelector(".fb-reply-trigger")).toBeTruthy();
    expect(document.activeElement).toBe(focus === "focused Reply" ? resolved : canvas());
    expect(field("Reply to Asha")).toBeNull();
    expect([net.log.length, net.room(FEEDBACK_ROOM).log.length]).toEqual([writes[0], writes[1] + 1]);
  });

  it.each(["typed", "composing"] as const)("keeps an unsent in-memory reply copyable while a teammate resolves its thread (%s)", async input => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const thread = noteId("t");
    await notes.update(thread, newThread("asha1:1", ASHA, "Review this before handoff", 1));
    await mount(teamScope("member")); // This Host has no local draft store.
    await pickFrame(1);
    await click(commentButton());
    await openReply();
    const editor = must(field("Reply to Asha"));
    const text = input === "composing" ? "  返事の途中です  " : "  Keep every part of this\nprivate draft.  ";
    await act(() => {
      if (input === "composing") editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      editor.value = text;
      if (input === "typed") editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const writes = net.room(FEEDBACK_ROOM).log.length;
    await act(async () => { await notes.patch(thread, resolution(ASHA, 2), must(notes.get(thread)).value); });
    await waitFor(() => expect(shownThreads()[0]?.textContent).toContain("Resolved by Asha"));
    const copy = shownThreads()[0]?.querySelector<HTMLTextAreaElement>("textarea[readonly]");
    expect(copy?.value).toBe(text);
    expect(shownThreads()[0]?.querySelector('button[type="submit"]')).toBeNull();
    expect(net.room(FEEDBACK_ROOM).log).toHaveLength(writes + 1);
    canvas().focus();
    expect(document.activeElement).toBe(canvas());
    await act(async () => { await notes.patch(thread, resolution(null, 3), must(notes.get(thread)).value); });
    await waitFor(() => expect(field("Reply to Asha")?.value).toBe(text));
    await tick(40);
    const reopened = must(field("Reply to Asha"));
    expect(reopened.readOnly).toBe(false);
    expect(document.activeElement).toBe(canvas());
    expect(notes.entries().filter(e => e.value.kind === "reply")).toEqual([]);
    expect(net.room(FEEDBACK_ROOM).log).toHaveLength(writes + 2);
    await click(must(reopened.closest("form")?.querySelector('button[type="submit"]')));
    await waitFor(() => expect(notes.entries().filter(e => e.value.kind === "reply").map(e => e.value)).toMatchObject([
      { thread, text: text.trim() },
    ]));
    expect(net.room(FEEDBACK_ROOM).log).toHaveLength(writes + 3);
  });

  it("keeps focus outside the restored reply when a teammate reopens its thread", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const thread = noteId("t") as ThreadId;
    await notes.update(thread, newThread("asha1:1", ASHA, "Review this", 1));
    mocks.kv = fakeKv();
    await mount(teamScope("member"));
    await tick(40);
    await pickFrame(1);
    await click(commentButton());
    await openReply();
    const editor = must(field("Reply to Asha"), "reply editor");
    await waitFor(() => expect(document.activeElement).toBe(editor));
    await act(() => { editor.value = "Keep this private reply."; editor.dispatchEvent(new Event("input", { bubbles: true })); });
    await tick();

    const row = must(notes.get(thread), "seeded thread");
    await notes.patch(thread, resolution(ASHA, 2), row.value);
    await waitFor(() => expect(shownThreads()[0]?.querySelector("textarea[readonly]")).toBeTruthy());
    canvas().focus();
    expect(document.activeElement).toBe(canvas());
    const current = must(notes.get(thread), "resolved thread");
    await notes.patch(thread, resolution(null, 3), current.value);
    await waitFor(() => expect(field("Reply to Asha")?.value).toBe("Keep this private reply."));
    await tick(40);
    const restored = must(field("Reply to Asha"), "restored editor");
    expect(restored.readOnly).toBe(false);
    expect(document.activeElement).toBe(canvas());
    expect(notes.entries().filter(entry => entry.value.kind === "reply")).toEqual([]);
  });

  it.each(["return to draft check", "keep outside focus"] as const)("keeps an open saved reply copyable after teammate resolution: %s", async action => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const thread = noteId("t") as ThreadId;
    await notes.update(thread, newThread("asha1:1", ASHA, "Review this", 1));
    mocks.kv = fakeKv();
    await mount(teamScope("member"));
    await tick(40);
    await pickFrame(1);
    await click(commentButton());
    await openReply();
    const editor = field("Reply to Asha");
    if (!editor) throw new Error("Missing reply editor");
    await act(async () => { editor.value = "Keep this private reply."; editor.dispatchEvent(new Event("input", { bubbles: true })); });
    await tick();
    const row = notes.get(thread);
    if (!row) throw new Error("Missing seeded thread");
    await notes.patch(thread, resolution(ASHA, 2), row.value);
    await tick(40);

    const changedThread = shownThreads()[0];
    expect(changedThread?.textContent).toContain("Resolved by Asha");
    const draft = changedThread?.querySelector<HTMLTextAreaElement>("textarea[readonly]");
    expect(draft?.value).toBe("Keep this private reply.");
    expect(draft?.labels?.[0]?.textContent).toBe("Saved reply to Asha");
    expect(changedThread?.querySelector('button[type="submit"]')).toBeNull();
    expect(notes.entries().filter((entry) => entry.value.kind === "reply")).toEqual([]);

    const close = must(button("Close reply"), "close read-only saved reply");
    close.focus();
    const writes = net.room(FEEDBACK_ROOM).log.length;
    await act(() => {
      close.click();
      if (action === "keep outside focus") canvas().focus();
    });
    await waitFor(() => expect(changedThread?.querySelector("textarea")).toBeNull());
    const check = [...(changedThread?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === "Check saved reply");
    expect(document.activeElement).toBe(action === "keep outside focus" ? canvas() : must(check, "exact resolved thread's saved reply check"));
    expect(net.room(FEEDBACK_ROOM).log).toHaveLength(writes);
    const current = notes.get(thread);
    if (!current) throw new Error("Missing resolved thread");
    await notes.patch(thread, resolution(null, 3), current.value);
    await tick(40);
    await openReply();
    expect(field("Reply to Asha")?.value).toBe("Keep this private reply.");
    expect(notes.entries().filter((entry) => entry.value.kind === "reply")).toEqual([]);
  });

  it("does not offer a second reply while its first submission waits for acknowledgment", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const thread = noteId("t") as ThreadId;
    await notes.update(thread, newThread("asha1:1", ASHA, "Review this", 1));
    mocks.kv = fakeKv();
    await mount(teamScope("member")); await tick(40); await pickFrame(1); await click(commentButton()); await click(button("Reply"));
    const t = must(field("Reply to Asha"), "reply field");
    expect(t).toBeTruthy();
    await act(async () => { t.value = "One reply"; t.dispatchEvent(new Event("input", { bubbles: true })); });
    await tick();
    const relay = net.room(FEEDBACK_ROOM);
    relay.pause();
    try {
      await click(must(must(field("Reply to Asha"), "field").closest("form"), "form").querySelector('button[type="submit"]'));
      expect(relay.waiting).toBe(1);
      await click(button("Close reply")); await click(button("Reply"));
      expect(field("Reply to Asha")?.readOnly).toBe(true);
      expect(relay.waiting).toBe(1);
    } finally { relay.resume(); }
    await waitFor(async () => { await tick(30); expect(field("Reply to Asha")?.value).toBe(""); }, { timeout: 1400 });
    expect(notes.entries().filter((e) => e.value.kind === "reply").map((e) => e.value)).toMatchObject([{ thread, text: "One reply" }]);
  });

  it.skipIf(!process.env.MINI_P81_PACKAGED_PORTAL)("recovers private feedback drafts across a packaged Canvas host restart", async () => {
    const { MINI_P81_PACKAGED_PORTAL: portal, MINI_P81_HOST: binary, MINI_P81_HOST_SHA256: hash, MINI_P81_APP_SHA256: appHash,
      MINI_P81_ORG: orgId, MINI_P81_WORKSPACE: workspaceId, MINI_P81_SENDER_ID: senderId, MINI_P81_RECIPIENT_ID: readerId } = process.env;
    const url = new URL(portal ?? "");
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || !binary || !orgId || !workspaceId ||
      !senderId || !readerId || !/^[0-9a-f]{64}$/.test(appHash ?? "") ||
      createHash("sha256").update(readFileSync(binary)).digest("hex") !== hash) throw new Error("Expected pinned disposable Canvas fixtures.");
    const app = "dev.mini.canvas";
    const make = () => guardedHostFixture(binary, app, (code, message, status, detail) =>
      new MiniApiError(code as MiniApiError["code"], message, status, detail));
    const authorFixture = await make(), readerFixture = await make();
    type Runtime = Awaited<ReturnType<typeof authorFixture.open>>;
    const verify = async (runtime: Runtime) => {
      expect(await runtime.shell("GET", `/apps/${app}`)).toMatchObject({ id: app, firstParty: true, enabled: true, sha256: appHash });
      expect(await runtime.shell("GET", "/models/providers")).toEqual([]);
    };
    const connect = async (fixture: typeof authorFixture, email: string, id: string, name: string) => {
      const runtime = await fixture.open();
      const { id: account } = await runtime.shell("POST", "/accounts", { portalUrl: url.origin, email, password: "correct horse" });
      const active = { account, org: orgId, workspace: `${account}/${workspaceId}` };
      await runtime.shell("PUT", "/contexts/active", active);
      const installed = await runtime.shell("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: app }, trustFirstParty: true });
      if (installed.status === "review") await runtime.shell("POST", "/apps/install/confirm", { reviewId: installed.review.id,
        grants: installed.review.capabilities.filter((x: { id: string; autoGranted: boolean }) => !x.autoGranted && x.id === "storage.kv").map((x: { id: string }) => x.id) });
      await verify(runtime);
      const ids = { account, orgId, workspaceId };
      const scope: CollabScope = { ...ids, kind: "workspace", key: collabScopeKey("workspace", ids), label: { workspace: "Fixture canvas" },
        role: "member", capabilities: capabilitiesFor("member", "workspace"), self: { id, name } };
      return { runtime, scope, active };
    };
    let authorWrites = 0;
    const pending = new Set<Promise<unknown>>();
    const track = <T,>(work: Promise<T>) => {
      pending.add(work);
      void work.then(() => pending.delete(work), () => pending.delete(work));
      return work;
    };
    const drain = async () => { while (pending.size) await Promise.allSettled([...pending]); };
    const device = async (profile: Awaited<ReturnType<typeof connect>>, count = false) => {
      const { runtime, scope, active } = profile;
      const cap = <T,>(operation: string, args: unknown) => track(runtime.appRequest<T>("POST", `/cap/storage.kv/${operation}`, args));
      const guarded = await runtime.appKv();
      const kv: CollabHost["kv"] = {
        get: (key, scope) => track(guarded.get(key, scope)),
        compareExchange: (key, before, after, scope) => track(guarded.compareExchange(key, before, after, scope)),
        set: async (key, value, expectedWorkspace) => { await cap("setGuarded", { key, value, expectedWorkspace }); },
        delete: async (key, expectedWorkspace) => { await cap("deleteGuarded", { key, expectedWorkspace }); },
        list: async (prefix, expectedWorkspace) => (await cap<{ keys: string[] }>("listGuarded", { prefix, expectedWorkspace })).keys,
      };
      const bridge: CollabHost = { kv, appId: () => app, workspace: () => active.workspace, scope: () => scope,
        onScope: () => () => {}, hostEvent: () => () => {},
        request: (method, route, body) => {
          if (count && method === "POST" && route.split("?")[0].endsWith("/ops")) authorWrites++;
          if (!route.startsWith("/api/v1/collab/")) throw new Error("Expected exact local collaboration path.");
          return track(runtime.appRequest(method, route.slice("/api/v1".length), body));
        },
      };
      const collab: MiniCollab = { scope: bridge.scope, onScope: bridge.onScope, room: (name, opts) => createCollabRoom(bridge, name, opts), setMode() {} };
      return { kv, collab };
    };
    const screen = async (profile: Awaited<ReturnType<typeof connect>>, frame: 1 | 2, count = false) => {
      await act(async () => render(null, host));
      const room = await device(profile, count);
      mocks.workspace = profile.active.workspace; mocks.collab = room.collab; mocks.kv = room.kv;
      await act(async () => { render(<App />, host); });
      await waitFor(() => expect(canvas().getAttribute("aria-label")).toContain("2 shapes"));
      await pickFrame(frame);
      await waitFor(() => expect(commentButton()?.disabled).toBe(false));
      await click(commentButton());
      await waitFor(() => expect(field(`Comment on Frame ${frame}`)?.readOnly).toBe(false));
    };
    const openReply = async (name = "Asha") => {
      await waitFor(() => expect(button("Reply")).toBeTruthy());
      await click(button("Reply"));
      await waitFor(() => expect(field(`Reply to ${name}`)?.readOnly).toBe(false));
    };
    try {
      const author = await connect(authorFixture, "rahul@acme.test", senderId, "Me");
      const reader = await connect(readerFixture, "priya@acme.test", readerId, "Asha");
      const companion = await device(reader);
      const shapes = await companion.collab.room<Shape, never>("canvas", { presenceMs: 0 });
      const notes = await companion.collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote, presenceMs: 0 });
      opened.push(shapes, notes);
      await twoFrames(shapes);
      const thread = noteId("t") as ThreadId;
      await notes.update(thread, newThread("asha1:1", { id: readerId, name: "Asha" }, "A shared review thread", 1), { ifSeq: 0 });
      const replies = async () => {
        const current = await companion.collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote, presenceMs: 0 });
        try { return current.entries().filter(e => e.value.kind === "reply"); } finally { current.close(); }
      };
      await screen(author, 1, true);
      await openReply();
      const box = must(field("Reply to Asha"), "reply");
      await act(async () => { box.value = "Private reply after restart"; box.dispatchEvent(new Event("input", { bubbles: true })); });
      await waitFor(() => expect(host.textContent).toContain("Draft saved on this device only."));
      await screen(author, 2, true);
      await fillFrame(2, "Newer private frame draft");
      await waitFor(() => expect(host.textContent).toContain("Draft saved on this device only."));
      await act(async () => render(null, host));
      await drain();
      const pid = author.runtime.pid;
      author.runtime = await authorFixture.restart();
      expect(author.runtime.pid).not.toBe(pid);
      await verify(author.runtime);
      expect((await author.runtime.shell("GET", "/contexts")).active).toEqual(author.active);
      await screen(reader, 1);
      await openReply("You");
      expect(field("Reply to You")?.value).toBe("");
      await screen(reader, 2);
      expect(field("Comment on Frame 2")?.value).toBe("");
      await screen(author, 2, true);
      await waitFor(() => expect(field("Comment on Frame 2")?.value).toBe("Newer private frame draft"));
      await screen(author, 1, true);
      await openReply();
      await waitFor(() => expect(field("Reply to Asha")?.value).toBe("Private reply after restart"));
      expect(await replies()).toEqual([]);
      expect(authorWrites).toBe(0);
      await click(must(field("Reply to Asha"), "reply").closest("form")?.querySelector('button[type="submit"]') ?? null);
      await waitFor(async () => expect((await replies()).map(e => e.value)).toMatchObject([
        { kind: "reply", thread, text: "Private reply after restart" },
      ]));
      await screen(author, 2, true);
      await waitFor(() => expect(field("Comment on Frame 2")?.value).toBe("Newer private frame draft"));
      expect(await replies()).toHaveLength(1);
      expect(authorWrites).toBe(1);

      // A teammate deletes the second frame while the author is away. The local draft must remain copyable only by its owner.
      await act(async () => render(null, host));
      await drain();
      const deleted = must(shapes.get("asha1:2"), "second frame");
      await shapes.remove("asha1:2", { ifSeq: deleted.seq });
      const beforeSecondRestart = author.runtime.pid;
      author.runtime = await authorFixture.restart();
      expect(author.runtime.pid).not.toBe(beforeSecondRestart);
      await verify(author.runtime);
      expect((await author.runtime.shell("GET", "/contexts")).active).toEqual(author.active);
      const removedDraft = () => field("Saved comment for a removed frame");
      const showRemoved = async (profile: Awaited<ReturnType<typeof connect>>, count = false) => {
        await act(async () => render(null, host));
        await drain();
        const data = await device(profile, count);
        mocks.workspace = profile.active.workspace; mocks.collab = data.collab; mocks.kv = data.kv;
        await act(async () => { render(<App />, host); });
        await waitFor(() => expect(canvas().getAttribute("aria-label")).toContain("Canvas with 1 shape"));
        const commentsToggle = () => host.querySelector<HTMLButtonElement>('.bar button[aria-label^="Comments"]');
        await waitFor(() => expect(commentsToggle()).toBeTruthy());
        await click(commentsToggle());
        await waitFor(() => expect(button("View drafts for removed frames")).toBeTruthy());
        await click(button("View drafts for removed frames"));
      };
      await showRemoved(reader);
      await waitFor(() => expect(host.textContent).toContain("No saved drafts for removed frames."));
      expect(removedDraft()).toBeNull();
      await showRemoved(author, true);
      await waitFor(() => expect(removedDraft()?.value).toBe("Newer private frame draft"));
      expect(removedDraft()?.readOnly).toBe(true);
      const current = await companion.collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote, presenceMs: 0 });
      try {
        expect(current.entries()).toHaveLength(2); // original thread and deliberate reply only
        expect(JSON.stringify(current.entries())).not.toContain("Newer private frame draft");
      } finally { current.close(); }
      expect(await replies()).toHaveLength(1);
      expect(authorWrites).toBe(1);
    } finally {
      await act(async () => render(null, host));
      for (const room of opened.splice(0)) room.close();
      mocks.workspace = "ws_1";
      await drain();
      await Promise.all([authorFixture.close(), readerFixture.close()]);
    }
  }, 22000);

  // Real SDK team driver/outbox and real Portal, with the normal host API translated by a loopback test adapter.
  it.skipIf(!process.env.MINI_P81_PORTAL_BASE)("replays a durable offline reply once after Canvas remounts", async () => {
    const orgId = process.env.MINI_P81_ORG ?? "";
    const workspaceId = process.env.MINI_P81_WORKSPACE ?? "";
    const testRefusal = process.env.MINI_P81_REJECT === "1";
    const closeDuringRefusal = process.env.MINI_P81_CLOSE_REPLY === "1";
    const contact = (method: string, path: string, token: string, body?: unknown) => new Promise<unknown>((resolve, reject) => {
      const url = new URL(`/portal/v1${path}`, process.env.MINI_P81_PORTAL_BASE);
      if (url.hostname !== "127.0.0.1" || url.protocol !== "http:") { reject(new Error("Not a loopback fixture")); return; }
      const req = httpRequest(url, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } }, (res) => {
        let data = "";
        res.on("data", (c) => { data += String(c); });
        res.on("end", () => {
          if ((res.statusCode ?? 500) >= 400) {
            const status = res.statusCode ?? 500;
            reject(new MiniApiError(status === 403 ? "forbidden" : "invalid_input", `Fixture Portal returned ${status}`, status));
          }
          else { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } }
        });
      });
      req.on("error", reject);
      req.setTimeout(5000, () => req.destroy(new Error("Fixture Portal timed out")));
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
    const scope = (id: string, name: string): CollabScope => {
      const ids = { orgId, workspaceId, account: "fixture" };
      return { ...ids, kind: "workspace", key: collabScopeKey("workspace", ids), label: { workspace: "Fixture canvas" },
        role: "member", capabilities: capabilitiesFor("member", "workspace"), self: { id, name } };
    };
    function device(me: CollabScope, token: string) {
      const kv = fakeKv();
      let offline = false;
      const listeners = new Set<(e: MiniEvent) => void>();
      const h: CollabHost = {
        kv: kv as unknown as CollabHost["kv"], appId: () => "dev.mini.canvas", workspace: () => "ws_1",
        scope: () => me, onScope: () => () => {},
        hostEvent: (type, cb) => {
          if (type === "portal.resync") listeners.add(cb);
          return () => { listeners.delete(cb); };
        },
        async request<T>(method: string, path: string, body?: unknown) {
          if (offline) throw new MiniApiError("network_error", "Disconnected by this fixture");
          const url = new URL(path, "http://localhost");
          const [, , , , kind, id, room, op] = url.pathname.split("/");
          const since = url.searchParams.get("since");
          const dest = `/orgs/${orgId}/collab/${kind}/${id}/dev.mini.canvas/${room}${op ? `/${op}` : ""}${since ? `?since=${since}` : ""}`;
          return await contact(method, dest, token, body) as T;
        },
      };
      const collab: MiniCollab = { scope: h.scope, onScope: h.onScope, room: (name, opts) => createCollabRoom(h, name, opts), setMode() {} };
      return { kv, collab, disconnect: () => { offline = true; }, reconnect: () => {
        offline = false;
        for (const cb of listeners) cb({ type: "portal.resync", at: Date.now(), data: { orgId } });
      } };
    }
    const sender = scope(process.env.MINI_P81_SENDER_ID ?? "", "Me");
    const teammateScope = scope(process.env.MINI_P81_RECIPIENT_ID ?? "", "Asha");
    const left = device(sender, process.env.MINI_P81_SENDER_TOKEN ?? "");
    const right = device(teammateScope, process.env.MINI_P81_RECIPIENT_TOKEN ?? "");
    const canvasRoom = await right.collab.room<Shape, never>("canvas", { presenceMs: 0 });
    opened.push(canvasRoom);
    await twoFrames(canvasRoom);
    const notes = await right.collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote, presenceMs: 0 });
    opened.push(notes);
    const th = noteId("t") as ThreadId;
    await notes.update(th, newThread("asha1:1", { id: must(teammateScope.self, "teammate").id, name: "Asha" }, "Offline review fixture", 1), { ifSeq: 0 });
    const screen = async () => {
      await act(async () => { render(null, host); });
      mocks.collab = left.collab; mocks.kv = left.kv;
      await act(async () => { render(<App />, host); });
      await waitFor(async () => { await tick(30); expect(canvas().getAttribute("aria-label")).toContain("2 shapes"); });
      await pickFrame(1);
      await waitFor(async () => { await tick(30); expect(commentButton()?.disabled).toBe(false); });
      await click(commentButton());
      await waitFor(async () => { await tick(30); expect(button("Reply")).toBeTruthy(); });
      await click(button("Reply"));
      await waitFor(async () => { await tick(30); expect(field("Reply to Asha")).toBeTruthy(); });
    };
    const serverReplies = async () => {
      const fresh = await right.collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote, presenceMs: 0 });
      try { return fresh.entries().filter((e) => e.value.kind === "reply"); } finally { fresh.close(); }
    };
    await screen();
    left.disconnect();
    const t = field("Reply to Asha");
    if (!t) throw new Error("Reply form did not open");
    await act(async () => { t.value = "Send this reply once after reconnect"; t.dispatchEvent(new Event("input", { bubbles: true })); });
    await tick();
    await click(t.closest("form")?.querySelector('button[type="submit"]') ?? null);
    const outboxKey = () => [...left.kv.store.keys()].find((k) => k.includes(`${FEEDBACK_ROOM}/q2/`));
    await waitFor(() => expect(outboxKey()).toBeTruthy());
    const queued = left.kv.store.get(must(outboxKey(), "outbox key")) as { op: { id: string } };
    expect(await serverReplies()).toEqual([]);
    await screen(); // new Canvas and SDK rooms sharing only durable device storage, still offline
    expect(field("Reply to Asha")?.value).toBe("Send this reply once after reconnect");
    expect(field("Reply to Asha")?.readOnly).toBe(true);
    expect(host.textContent).toContain("Waiting to send when Canvas reconnects");
    expect(await serverReplies()).toEqual([]);
    if (testRefusal) {
      await contact("POST", `/workspaces/${workspaceId}/members`, process.env.MINI_P81_ADMIN_TOKEN ?? "", { userId: sender.self?.id, role: "viewer" });
      if (closeDuringRefusal) {
        await click(button("Close reply"));
        expect(field("Reply to Asha")).toBeNull();
      }
      left.reconnect();
      if (closeDuringRefusal) {
        await waitFor(() => expect(outboxKey()).toBeUndefined(), { timeout: 4500 });
        await tick(50);
        expect(field("Reply to Asha")).toBeNull();
      } else {
        await waitFor(async () => { await tick(30); expect(host.textContent).toContain("This comment was not accepted."); }, { timeout: 4500 });
      }
      expect(await serverReplies()).toEqual([]);
      expect(outboxKey()).toBeUndefined();
      await contact("POST", `/workspaces/${workspaceId}/members`, process.env.MINI_P81_ADMIN_TOKEN ?? "", { userId: sender.self?.id, role: "member" });
      await screen();
      expect(field("Reply to Asha")?.value).toBe("Send this reply once after reconnect");
      expect(host.textContent).toContain("This comment was not accepted.");
      expect(field("Reply to Asha")?.readOnly).toBe(false);
      expect(await serverReplies()).toEqual([]);
      await click(field("Reply to Asha")?.closest("form")?.querySelector('button[type="submit"]') ?? null);
      await waitFor(async () => {
        const delivered = await serverReplies();
        expect(delivered).toHaveLength(1);
        expect(delivered[0]?.id).not.toBe(queued.op.id);
        expect(delivered[0]?.value).toMatchObject({ thread: th, text: "Send this reply once after reconnect" });
      });
      return;
    }
    left.reconnect();
    await screen();
    await waitFor(async () => { await tick(30); expect(field("Reply to Asha")?.value).toBe(""); }, { timeout: 4500 });
    await waitFor(() => expect(outboxKey()).toBeUndefined());
    expect(await serverReplies()).toMatchObject([{ id: queued.op.id, value: { thread: th, text: "Send this reply once after reconnect" } }]);
    expect(await serverReplies()).toHaveLength(1);
  });

  it("keeps a separate unsent comment for each frame and sends it only to that frame", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await mount(teamScope("member"));
    await tick(40);
    await pickFrame(1);
    await click(commentButton());
    await fillFrame(1, "FRAME-ONE-DRAFT");
    await pickFrame(2);
    expect(field("Comment on Frame 2")?.value).toBe("");
    await fillFrame(2, "FRAME-TWO-DRAFT");
    await pickFrame(1);
    expect(field("Comment on Frame 1")?.value).toBe("FRAME-ONE-DRAFT");
    expect(notes.entries()).toHaveLength(0);
    await click(must(must(field("Comment on Frame 1"), "field").closest("form"), "form").querySelector('button[type="submit"]'));
    await pickFrame(2);
    expect(field("Comment on Frame 2")?.value).toBe("FRAME-TWO-DRAFT");
    await click(must(must(field("Comment on Frame 2"), "field").closest("form"), "form").querySelector('button[type="submit"]'));
    expect(notes.entries().map((x) => x.value)).toMatchObject([
      { frame: "asha1:1", text: "FRAME-ONE-DRAFT" }, { frame: "asha1:2", text: "FRAME-TWO-DRAFT" },
    ]);
  });

  it("submits one fallback Canvas comment for Enter and submit in the same tick", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await mount(teamScope("member"));
    await tick(40);
    await pickFrame(1);
    await waitFor(() => expect(commentButton()?.disabled).toBe(false));
    await click(commentButton());
    await waitFor(() => expect(field("Comment on Frame 1")).not.toBeNull());
    await fillFrame(1, "Exactly one comment submission");
    const input = must(field("Comment on Frame 1"));
    const form = must(input.closest("form"));
    const room = net.room(FEEDBACK_ROOM);
    room.pause();
    try {
      await act(() => {
        input.dispatchEvent(new KeyboardEvent("keydown", { key:"Enter", bubbles:true, cancelable:true }));
        form.dispatchEvent(new Event("submit", { bubbles:true, cancelable:true }));
      });
      expect(room.waiting).toBe(1);
    } finally { room.resume(); }
    await tick(70);
    expect(notes.entries().map(x => x.value)).toMatchObject([{ frame:"asha1:1", text:"Exactly one comment submission" }]);
    expect(room.log).toHaveLength(1);
  });

  it.each(["same thread", "other thread"] as const)("keeps the newer private fallback reply in the %s after a late confirmation", async (target) => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const original = noteId("t");
    const other = noteId("t");
    await notes.update(original, newThread("asha1:1", ASHA, "First discussion", 1), { ifSeq:0 });
    await notes.update(other, newThread("asha1:1", ASHA, "Second discussion", 2), { ifSeq:0 });
    await mount(teamScope("member"));
    await tick(40);
    await click(must(pins()[0], "comments pin"));
    const replies = () => [...host.querySelectorAll<HTMLButtonElement>(".fb-actions button")].filter(b => b.textContent?.trim() === "Reply");
    await click(must(replies()[0], "reply to first discussion"));
    const fill = async (value: string) => {
      const input = must(field("Reply to Asha"), "reply input");
      await act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles:true })); });
    };
    await fill("Submitted reply");
    const relay = net.room(FEEDBACK_ROOM);
    relay.pause();
    try {
      await click(must(field("Reply to Asha")?.closest("form")?.querySelector('button[type="submit"]'), "submit reply"));
      expect(relay.waiting).toBe(1);
      if (target === "other thread") await click(must(replies()[0], "reply to second discussion"));
      // On the same thread, typing the exact words again is still a fresh draft.
      if (target === "same thread") await fill("Editing");
      await fill(target === "same thread" ? "Submitted reply" : "Private second-thread draft");
    } finally { relay.resume(); }
    await tick(70);
    expect(field("Reply to Asha")?.value).toBe(target === "same thread" ? "Submitted reply" : "Private second-thread draft");
    expect(notes.entries().filter(e => e.value.kind === "reply").map(e => e.value))
      .toMatchObject([{ thread:original, text:"Submitted reply" }]);
  });

  it("reveals an exact unsent fallback reply after another frame visit and teammate resolution", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const original = noteId("t"), neighbor = noteId("t");
    await notes.update(original, newThread("asha1:1", ASHA, "Original discussion", 1), { ifSeq: 0 });
    await notes.update(neighbor, newThread("asha1:1", ASHA, "Other discussion", 2), { ifSeq: 0 });
    await mount(teamScope("member")); // No durable draft provider; this draft belongs to the mounted Comments room.
    await tick(40);
    await pickFrame(1);
    await waitFor(() => expect(commentButton()?.disabled).toBe(false));
    await click(commentButton());
    await tick(40);
    const row = (text: string) => shownThreads().find(li => li.querySelector(".chat-body")?.textContent === text);
    const control = (label: string) => [...(row("Original discussion")?.querySelectorAll("button, summary") ?? [])]
      .find(el => el.textContent?.trim() === label) as HTMLElement | undefined;
    await waitFor(() => expect(control("Reply")).toBeTruthy());
    await click(must(control("Reply")));
    const text = "  These exact notes are private.  ";
    await waitFor(() => expect(field("Reply to Asha")).toBeTruthy());
    const editor = must(field("Reply to Asha"), "reply input");
    await act(() => { editor.value = text; editor.dispatchEvent(new Event("input", { bubbles:true })); });
    await pickFrame(2);
    expect(field("Reply to Asha")).toBeNull();

    const relay = net.room(FEEDBACK_ROOM), writes = relay.log.length;
    await act(async () => { await notes.patch(original, resolution(ASHA, 3), must(notes.get(original)).value); });
    await pickFrame(1);
    await waitFor(() => expect(row("Original discussion")?.textContent).toContain("Resolved by Asha"));
    expect(control("Reply")).toBeUndefined();
    expect(row("Other discussion")?.querySelector("summary")).toBeNull();
    const disclosure = must(control("View unsent reply"), "recover the resolved thread’s private draft");
    expect(disclosure.closest("details")?.open).toBe(false);
    await click(disclosure);
    expect(disclosure.closest("details")?.open).toBe(true);
    const recovered = row("Original discussion")?.querySelector<HTMLTextAreaElement>("details textarea");
    expect(recovered?.value).toBe(text);
    expect(recovered?.readOnly).toBe(true);
    expect(row("Original discussion")?.querySelector('button[type="submit"]')).toBeNull();
    expect(relay.log).toHaveLength(writes + 1); // Only the teammate's resolution.

    await act(async () => { await notes.patch(original, resolution(null, 4), must(notes.get(original)).value); });
    await waitFor(() => expect(control("Reply")).toBeTruthy());
    expect(control("View unsent reply")).toBeUndefined();
    await click(must(control("Reply")));
    expect(field("Reply to Asha")?.value).toBe(text);
    expect(field("Reply to Asha")?.readOnly).toBe(false);
    expect(relay.log).toHaveLength(writes + 2);
    expect(notes.entries().filter(e => e.value.kind === "reply")).toEqual([]);
  });

  it("keeps a delayed Canvas comment error off a different frame", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await mount(teamScope("member"));
    await tick(40);
    await pickFrame(1);
    await waitFor(() => expect(commentButton()?.disabled).toBe(false));
    await click(commentButton());
    await waitFor(() => expect(field("Comment on Frame 1")).not.toBeNull());
    await fillFrame(1, "First private draft");
    const room = net.room(FEEDBACK_ROOM);
    const send = (n: number) => click(must(field(`Comment on Frame ${n}`)?.closest("form")?.querySelector('button[type="submit"]'), "comment button"));
    room.pause(); room.refuseAfter(0);
    try {
      await send(1);
      expect(room.waiting).toBe(1);
      await pickFrame(2);
      await waitFor(() => expect(field("Comment on Frame 2")).not.toBeNull());
      await fillFrame(2, "Second private draft");
    } finally { room.resume(); }
    await tick(80);
    expect(field("Comment on Frame 2")?.value).toBe("Second private draft");
    expect(host.textContent).not.toContain("The portal refused these ops.");
    expect(notes.entries()).toEqual([]);
    await pickFrame(1);
    expect(field("Comment on Frame 1")?.value).toBe("First private draft");
    try {
      await send(1);
      await waitFor(() => expect(host.textContent).toContain("The portal refused these ops."));
      expect(notes.entries()).toEqual([]);
    } finally { room.refuseAfter(Infinity); }
  });

  it("keeps a delayed Resolve refusal off a different frame", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const id = noteId("t");
    await notes.update(id, newThread("asha1:1", ASHA, "Review the original frame", 1), { ifSeq: 0 });
    await mount(teamScope("member"));
    await tick(40);
    await vi.waitFor(() => expect(pins()).toHaveLength(1));
    await click(need(pins()[0], "feedback pin"));
    await vi.waitFor(() => expect(button("Resolve")?.disabled).toBe(false));
    const room = net.room(FEEDBACK_ROOM);
    room.pause(); room.refuseAfter(0);
    try {
      await click(button("Resolve"));
      expect(room.waiting).toBe(1);
      await pickFrame(2);
      await vi.waitFor(() => expect(field("Comment on Frame 2")).not.toBeNull());
    } finally { room.resume(); }
    await tick(60);
    expect(host.textContent).not.toContain("The portal refused these ops.");
    expect(notes.get(id)?.value).toMatchObject({ resolved: null });
    await pickFrame(1);
    await vi.waitFor(() => expect(button("Resolve")?.disabled).toBe(false));
    try {
      await click(button("Resolve"));
      await vi.waitFor(() => expect(host.textContent).toContain("The portal refused these ops."));
      expect(notes.get(id)?.value).toMatchObject({ resolved: null });
    } finally { room.refuseAfter(Infinity); }
  });

  it("does not clear a different frame's draft when the first frame's send is acknowledged late", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await mount(teamScope("member"));
    await tick(40);
    await pickFrame(1);
    await click(commentButton());
    await fillFrame(1, "SENT-FROM-FIRST-FRAME");
    const relay = net.room(FEEDBACK_ROOM);
    relay.pause();
    try {
      await click(must(must(field("Comment on Frame 1"), "field").closest("form"), "form").querySelector('button[type="submit"]'));
      expect(relay.waiting).toBe(1);
      await pickFrame(2);
      await fillFrame(2, "UNSENT-ON-SECOND-FRAME");
    } finally { relay.resume(); }
    await tick(60);
    expect(field("Comment on Frame 2")?.value).toBe("UNSENT-ON-SECOND-FRAME");
    expect(notes.entries().map((x) => x.value)).toMatchObject([{ frame: "asha1:1", text: "SENT-FROM-FIRST-FRAME" }]);
  });

  it("keeps a pending Canvas comment until the poll confirms a numbered delivery", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const local = fakeKv();
    mocks.kv = local;
    const relay = net.room(FEEDBACK_ROOM);
    const text = "KEEP-UNTIL-CONFIRMED";
    const read = vi.fn();
    const writes = vi.fn();
    let unnumbered = true;
    await mount(teamScope("member"), client => {
      const open = client.collab.room.bind(client.collab);
      client.collab.room = async <T, A>(name: string, opts?: CollabRoomOptions<T>) => {
        const room = await open<T, A>(name, opts);
        if (name === FEEDBACK_ROOM) {
          const update = room.update.bind(room);
          const get = room.get.bind(room);
          let submitted: { id: string; value: T } | undefined;
          vi.spyOn(room, "update").mockImplementation((id, value, options) => {
            submitted = { id, value };
            writes(id);
            return update(id, value, options);
          });
          vi.spyOn(room, "get").mockImplementation(id => {
            if (unnumbered && submitted?.id === id) {
              read(id);
              return { id, seq: 0, value: submitted.value, by: "usr_ben", at: 1 };
            }
            return get(id);
          });
        }
        return room;
      };
    });
    await pickFrame(1);
    await click(commentButton());
    await waitFor(() => expect(field("Comment on Frame 1")?.readOnly).toBe(false));
    await fillFrame(1, text);
    await waitFor(() => expect(host.textContent).toContain("Draft saved on this device only."));
    relay.pause();
    try {
      await click(must(field("Comment on Frame 1"), "frame draft").closest("form")?.querySelector('button[type="submit"]') ?? null);
      await waitFor(() => expect(read).toHaveBeenCalled());
      await tick(50);
      expect(field("Comment on Frame 1")?.value).toBe(text);
      expect([...local.store.values()]).toContainEqual({ text, sending: writes.mock.calls[0]?.[0] });
      expect(host.textContent).not.toContain("Comment sent.");
      expect(notes.entries()).toEqual([]);
      expect(writes).toHaveBeenCalledTimes(1);
    } finally { unnumbered = false; relay.resume(); }
    await waitFor(() => expect(host.textContent).toContain("Comment sent."));
    expect(writes).toHaveBeenCalledTimes(1);
    expect(notes.entries()).toHaveLength(1);
    expect(notes.entries()[0]).toMatchObject({ id: writes.mock.calls[0]?.[0], value: { text } });
    expect(notes.entries()[0]?.seq).toBeGreaterThan(0);
  });

  it("checks a pending comment's acknowledgement only while the frame is on screen, and once at once on show", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    mocks.kv = fakeKv(); // the draft (and so the claim the check watches) lives in kv
    await mount(teamScope("member"));
    await tick(40);
    await pickFrame(1);
    await click(commentButton());
    await fillFrame(1, "SENT-WHILE-HIDDEN");
    const relay = net.room(FEEDBACK_ROOM);
    relay.pause();
    const acks = () => [...mocks.tickers].filter((k) => k.ms === 500);
    try {
      await click(must(must(field("Comment on Frame 1"), "field").closest("form"), "form").querySelector('button[type="submit"]'));
      expect(relay.waiting).toBe(1);
      await tick(20); // the effect that starts the check runs after the paint
      const [ack] = acks();
      expect(ack?.t).toBeDefined(); // visible: the 500 ms check runs as before
      setActive(false);
      const hiddenRuns = must(ack).runs;
      await tick(1200);
      // Hidden: no timer at all, so no wakeups for as long as it stays hidden (was 1,200 per 10 minutes).
      expect(acks().every((k) => k.t === undefined)).toBe(true);
      expect(must(ack).runs).toBe(hiddenRuns);
      setActive(true);
      expect(must(ack).runs).toBe(hiddenRuns + 1); // shown: it looks again at once
    } finally { relay.resume(); setActive(true); }
    await tick(60);
    expect(notes.entries().map((x) => x.value)).toMatchObject([{ frame: "asha1:1", text: "SENT-WHILE-HIDDEN" }]);
    await waitFor(() => expect(acks()).toEqual([]), { timeout: 2000 }); // acknowledged: the check stops
  });

  it("keeps a new draft typed on the same frame while its earlier send is pending", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await mount(teamScope("member"));
    await tick(40);
    await pickFrame(1);
    await click(commentButton());
    await fillFrame(1, "ORIGINAL-SENT-TEXT");
    const relay = net.room(FEEDBACK_ROOM);
    relay.pause();
    try {
      await click(must(must(field("Comment on Frame 1"), "field").closest("form"), "form").querySelector('button[type="submit"]'));
      expect(relay.waiting).toBe(1);
      await fillFrame(1, "NEW-UNSENT-TEXT");
    } finally { relay.resume(); }
    await tick(60);
    expect(field("Comment on Frame 1")?.value).toBe("NEW-UNSENT-TEXT");
    expect(notes.entries().map((x) => x.value)).toMatchObject([{ frame: "asha1:1", text: "ORIGINAL-SENT-TEXT" }]);
  });

  it.each(["comment", "reply"] as const)("a teammate receives only the completed Canvas %s", async (mode) => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const target = noteId("t");
    if (mode === "reply") await notes.update(target, newThread("asha1:1", ASHA, "Existing discussion", 1), { ifSeq:0 });
    await mount(teamScope("member"));
    await tick(40);
    if (mode === "reply") {
      await waitFor(() => expect(pins().length).toBeGreaterThan(0));
      await click(must(pins()[0], "comments pin"));
      await click(button("Reply"));
    } else {
      await pickFrame(1);
      await waitFor(() => expect(commentButton()?.disabled).toBe(false));
      await click(commentButton());
    }

    const label = mode === "reply" ? "Reply to Asha" : "Comment on Frame 1";
    await waitFor(() => expect(field(label)).not.toBeNull());
    const input = must(field(label), "feedback field");
    const form = must(input.closest("form"), "feedback form");
    const type = (value: string) => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles:true }));
    };
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles:true, cancelable:true }));
    const feedback = net.room(FEEDBACK_ROOM);
    const before = feedback.log.length;
    await act(() => { input.dispatchEvent(new Event("compositionstart", { bubbles:true })); type("Unfinished"); });
    await act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key:"Enter", bubbles:true, cancelable:true }));
      submit();
    });
    await tick(40);
    expect(feedback.log).toHaveLength(before);
    expect(notes.entries().map(row => row.value.text)).toEqual(mode === "reply" ? ["Existing discussion"] : []);

    await act(() => { type("Completed team feedback"); input.dispatchEvent(new Event("compositionend", { bubbles:true })); });
    await act(() => { submit(); });
    await waitFor(() => expect(feedback.log).toHaveLength(before + 1));
    const final = notes.entries().filter(row => row.value.text === "Completed team feedback");
    expect(final).toHaveLength(1);
    expect(final[0]?.value).toMatchObject(mode === "reply" ? { kind:"reply", thread:target } : { kind:"thread", frame:"asha1:1" });
  });

  it("groups observed numbered feedback by frame without disturbing an ordinary unsent reply", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const second = noteId("t");
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, "Check line spacing", 1));
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, "Check the heading", 2));
    await notes.update(second, newThread("asha1:2", ASHA, "Check the summary", 3));
    await notes.update(noteId("t"), newThread("asha1:3", ASHA, "Review of a removed frame", 4));
    const c = await mount(teamScope("member"));
    await click(button("Comments"));
    await openReply();
    const editor = must(field("Reply to Asha"), "ordinary reply draft");
    await act(() => { editor.value = "A private draft"; editor.dispatchEvent(new Event("input", { bubbles: true })); });
    const writes = () => [net.log.length, net.room(FEEDBACK_ROOM).log.length];
    const before = writes();
    const opens = vi.spyOn(c.collab, "room");
    const queue = () => host.querySelector('[aria-label="Review queue"]');
    const groups = () => [...(queue()?.querySelectorAll('li') ?? [])].map(li => li.textContent);
    await click(button("Review queue"));
    expect(groups()).toEqual(["Frame 1: 2 open threads", "Frame 2: 1 open thread"]);
    expect(queue()?.textContent).toContain("1 open thread on frames that aren’t available.");
    expect(canvas().getAttribute("aria-label")).not.toContain("selected");
    expect(field("Reply to Asha")).toBe(editor);
    expect(editor.value).toBe("A private draft");
    expect(writes()).toEqual(before);
    expect(opens).not.toHaveBeenCalled();

    await notes.patch(second, resolution(ASHA, 5), must(notes.get(second)).value);
    await waitFor(() => expect(groups()).toEqual(["Frame 1: 2 open threads"]));
    await notes.patch(second, resolution(null, 6), must(notes.get(second)).value);
    await waitFor(() => expect(groups()).toEqual(["Frame 1: 2 open threads", "Frame 2: 1 open thread"]));
    await click(button("Hide review queue"));
    expect(field("Reply to Asha")).toBe(editor);
    expect(editor.value).toBe("A private draft");
    expect(writes()).toEqual([before[0], must(before[1]) + 2]);
    expect(opens).not.toHaveBeenCalled();
  });

  it.each(["still-open thread", "resolved thread"] as const)("opens the exact Canvas review queue frame after closing a private reply on a %s", async originalThread => {
    const asha = await teammate();
    await twoFrames(asha);
    for (const id of ["asha1:1", "asha1:2"]) {
      const frame = must(asha.get(id));
      await asha.update(id, { ...frame.value, text: "Same heading" }, { ifSeq: frame.seq });
    }
    const notes = await notesOf();
    const first = noteId("t");
    await notes.update(first, newThread("asha1:1", ASHA, "First frame feedback", 1));
    await notes.update(noteId("t"), newThread("asha1:2", ASHA, "Exact second frame feedback", 2));
    const c = await mount(teamScope("member"));
    await click(button("Comments"));
    await waitFor(() => expect(button("Review queue")).not.toBeNull());
    await click(button("Review queue"));
    const writes = [net.log.length, net.room(FEEDBACK_ROOM).log.length];
    const opens = vi.spyOn(c.collab, "room");
    const target = () => host.querySelector<HTMLButtonElement>('[aria-label="Review queue"] button[aria-label="Open comments on Same heading (Frame 2), 1 open thread"]');
    expect(target()?.disabled).toBe(false);
    await openReply();
    const type = async (text: string) => {
      const editor = must(field("Reply to Asha"));
      await act(() => { editor.value = text; editor.dispatchEvent(new Event("input", { bubbles: true })); });
    };
    await type("Do not drop this exact unsent reply");
    expect(target()?.disabled).toBe(true);
    await click(target());
    expect(field("Reply to Asha")?.value).toBe("Do not drop this exact unsent reply");
    await click(button("Cancel"));
    expect(field("Reply to Asha")).toBeNull();
    if (originalThread === "resolved thread") {
      await act(async () => { await notes.patch(first, resolution(ASHA, 3), must(notes.get(first)).value); });
      await waitFor(() => expect(shownThreads().some(thread => thread.textContent?.includes("Resolved by Asha"))).toBe(true));
    }
    expect(target()?.disabled).toBe(false);
    must(target()).focus();
    await click(target());
    await waitFor(() => expect(host.querySelector(".feedback")?.getAttribute("aria-label")).toBe("Comments on Same heading (Frame 2)"));
    expect(document.activeElement?.textContent).toBe("Comments on Same heading (Frame 2)");
    expect(shownThreads().map(row => row.textContent)).toEqual([expect.stringContaining("Exact second frame feedback")]);
    await click(button("All comments"));
    if (originalThread === "resolved thread") {
      await act(async () => { await notes.patch(first, resolution(null, 4), must(notes.get(first)).value); });
    }
    const originalReply = () => shownThreads().find(row => row.textContent?.includes("First frame feedback"))
      ?.querySelector<HTMLButtonElement>(".fb-reply-trigger");
    await waitFor(async () => {
      if (!field("Reply to Asha") && originalReply()) await click(must(originalReply()));
      expect(field("Reply to Asha")?.value).toBe("Do not drop this exact unsent reply");
    });
    expect(notes.entries().filter(e => e.value.kind === "reply")).toEqual([]);
    expect([net.log.length, net.room(FEEDBACK_ROOM).log.length]).toEqual([writes[0], must(writes[1]) + (originalThread === "resolved thread" ? 2 : 0)]);
    expect(opens).not.toHaveBeenCalled();
  });

  it("names each thread's frame by its title, as Present does, and by number when it has none", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const titled = must(asha.get("asha1:1"));
    await asha.update("asha1:1", { ...titled.value, text: "Plan for spring" }, { ifSeq: titled.seq });
    const notes = await notesOf();
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, "Titled frame feedback", 1));
    await notes.update(noteId("t"), newThread("asha1:2", ASHA, "Untitled frame feedback", 2));
    await mount(teamScope("member"));
    await click(button("Comments"));
    await waitFor(() => expect(shownThreads()).toHaveLength(2));
    const frames = () => [...host.querySelectorAll<HTMLButtonElement>(".fb-frame button")].map(b => b.textContent);
    expect(frames()).toEqual(expect.arrayContaining(["Plan for spring", "Frame 2"]));
    expect(frames()).not.toContain("Frame 1");
  });

  it("keeps each private in-memory reply when ordinary Comments navigation hides its thread", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, "First feedback from Asha", 1));
    await notes.update(noteId("t"), newThread("asha1:2", ASHA, "Second feedback from Asha", 2));
    const c = await mount(teamScope("member")); // No device draft store in this host.
    await click(button("Comments"));
    await waitFor(() => expect(shownThreads()).toHaveLength(2));
    const opens = vi.spyOn(c.collab, "room");
    const writes = [net.log.length, net.room(FEEDBACK_ROOM).log.length];
    const frame = async (n: number) => {
      await click(must([...host.querySelectorAll<HTMLButtonElement>(".fb-frame button")].find(b => b.textContent === `Frame ${n}`)));
      await waitFor(() => expect(host.querySelector(".feedback")?.getAttribute("aria-label")).toBe(`Comments on Frame ${n}`));
    };
    const type = async (value: string) => {
      const editor = must(field("Reply to Asha"));
      await act(() => { editor.value = value; editor.dispatchEvent(new Event("input", { bubbles: true })); });
    };
    const first = "  Private first reply\nwith exact spacing.  ";
    const second = "A separate private reply for the second frame";
    await frame(1);
    await openReply();
    await type(first);
    await click(button("All comments"));
    await frame(2);
    await openReply();
    expect(field("Reply to Asha")?.value).toBe("");
    await type(second);
    await click(button("All comments"));
    await frame(1);
    await openReply();
    expect(field("Reply to Asha")?.value).toBe(first);
    await click(button("All comments"));
    await frame(2);
    await openReply();
    expect(field("Reply to Asha")?.value).toBe(second);
    expect([net.log.length, net.room(FEEDBACK_ROOM).log.length]).toEqual(writes);
    expect(opens).not.toHaveBeenCalled();
    expect(notes.entries().map(e => e.value.text)).toEqual(["First feedback from Asha", "Second feedback from Asha"]);
    await act(() => {
      const feedback = net.room(FEEDBACK_ROOM);
      if (!("replace" in feedback) || typeof feedback.replace !== "function") throw new Error("Feedback fixture cannot replace its replica");
      feedback.replace();
    });
    await waitFor(() => expect(field("Reply to Asha")?.value).toBe(""));
    await click(button("All comments"));
    await frame(1);
    await openReply();
    expect(field("Reply to Asha")?.value).toBe("");
    expect([net.log.length, net.room(FEEDBACK_ROOM).log.length]).toEqual(writes);
    expect(opens).not.toHaveBeenCalled();
  });

  it("does not duplicate a fallback reply when the sender switches frames before it returns", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const first = noteId("t"), second = noteId("t");
    await notes.update(first, newThread("asha1:1", ASHA, "First feedback", 1));
    await notes.update(second, newThread("asha1:2", ASHA, "Second feedback", 2));
    await mount(teamScope("member")); // No persistent draft provider.
    await click(button("Comments"));
    await waitFor(() => expect(shownThreads()).toHaveLength(2));
    const frame = async (n: number) => {
      await click(must([...host.querySelectorAll<HTMLButtonElement>(".fb-frame button")].find(b => b.textContent === `Frame ${n}`)));
      await waitFor(() => expect(host.querySelector(".feedback")?.getAttribute("aria-label")).toBe(`Comments on Frame ${n}`));
    };
    const form = () => must(field("Reply to Asha")?.closest("form"));
    const send = () => must(form().querySelector<HTMLButtonElement>('button[type="submit"]'));
    const relay = net.room(FEEDBACK_ROOM);
    const before = relay.log.length;
    await frame(1);
    await openReply();
    const editor = must(field("Reply to Asha"));
    await act(() => { editor.value = "A reply with exactly one delivery"; editor.dispatchEvent(new Event("input", { bubbles: true })); });
    relay.pause();
    let lockedOnReturn = false, sendingOnReturn = false;
    try {
      await click(send());
      expect(relay.waiting).toBe(1);
      await click(button("All comments"));
      await frame(2);
      await click(button("All comments"));
      await frame(1);
      await openReply();
      expect(field("Reply to Asha")?.value).toBe("A reply with exactly one delivery");
      lockedOnReturn = send().disabled;
      sendingOnReturn = form().textContent?.includes("Sending reply") ?? false;
      await click(send());
      await act(() => { form().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      await tick(30);
      expect(relay.waiting).toBe(1);
    } finally { relay.resume(); }
    await waitFor(() => expect(relay.waiting).toBe(0));
    await tick(80); // A second send queued behind the held request would be delivered now.
    expect(relay.log).toHaveLength(before + 1);
    expect(lockedOnReturn).toBe(true);
    expect(sendingOnReturn).toBe(true);
    await waitFor(() => expect(field("Reply to Asha")?.value ?? "").toBe(""));
    expect(notes.entries().filter(e => e.value.kind === "reply").map(e => e.value))
      .toMatchObject([{ thread: first, text: "A reply with exactly one delivery" }]);
  });


  it.each(["toolbar", "header", "already reviewed"] as const)("does not close the fallback frame comment during IME composition (%s)", async action => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf(), relay = net.room(FEEDBACK_ROOM);
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, "Review this original frame", 1));
    await mount(teamScope("member")); // No local draft storage.
    await pickFrame(1);
    await click(commentButton());
    await waitFor(() => expect(field("Comment on Frame 1")).toBeTruthy());
    const editor = must(field("Comment on Frame 1"));
    const writes = [net.log.length, relay.log.length];
    const hide = () => click(action === "toolbar"
      ? host.querySelector<HTMLButtonElement>('.bar button[aria-label^="Comments"]') : button("Close comments"));
    if (action === "already reviewed") {
      await act(() => {
        editor.value = "Existing draft";
        editor.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await hide();
      expect(button("Discard drafts and close")).not.toBeNull();
    }
    await act(() => { editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    if (action === "already reviewed") await click(button("Discard drafts and close")); else await hide();
    expect(field("Comment on Frame 1")).toBe(editor);
    if (action === "already reviewed") await click(button("Keep comments open"));
    else expect(button("Discard drafts and close")).toBeNull();

    const final = "  確認中のコメント  ";
    await act(() => {
      editor.value = final;
      editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: final }));
    });
    // No trailing input: the exact completed composition must still be staged for the normal review.
    await hide();
    expect(button("Discard drafts and close")).not.toBeNull();
    await click(button("Keep comments open"));
    expect(field("Comment on Frame 1")?.value).toBe(final);
    await hide();
    await click(button("Discard drafts and close"));
    expect(host.querySelector(".feedback:not([data-leaving])")).toBeNull();
    expect([net.log.length, relay.log.length]).toEqual(writes);
  });

  it.each(["toolbar", "header"] as const)("reviews unsent fallback Canvas comments before the %s closes the panel", async surface => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf(), relay = net.room(FEEDBACK_ROOM);
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, "A frame one thread", 1));
    await notes.update(noteId("t"), newThread("asha1:2", ASHA, "A frame two thread", 2));
    await mount(teamScope("member"));
    const toggle = () => host.querySelector<HTMLButtonElement>('.bar button[aria-label^="Comments"]');
    await click(toggle());
    await waitFor(() => expect(shownThreads()).toHaveLength(2));
    const frame = async (n: number) => {
      await click(must([...host.querySelectorAll<HTMLButtonElement>(".fb-frame button")].find(b => b.textContent === `Frame ${n}`)));
      await waitFor(() => expect(host.querySelector(".feedback")?.getAttribute("aria-label")).toBe(`Comments on Frame ${n}`));
    };
    const hide = () => click(surface === "toolbar" ? toggle() : button("Close comments"));
    const before = [net.log.length, relay.log.length];
    await frame(1);
    const raw = "  Unsent private comment\nfrom the original frame  ";
    await act(() => {
      const editor = must(field("Comment on Frame 1"));
      editor.value = raw;
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(button("All comments"));
    await frame(2);
    await hide();
    expect(host.querySelector(".feedback"), "an unsent fallback draft must not be dropped by panel close").not.toBeNull();
    expect(host.textContent).toContain("Close without keeping your comment drafts?");
    const oldDiscard = must(button("Discard drafts and close"));
    await click(button("Keep comments open"));
    await act(() => oldDiscard.click());
    expect(host.querySelector(".feedback")).not.toBeNull();
    await click(button("All comments"));
    await frame(1);
    expect(field("Comment on Frame 1")?.value).toBe(raw);

    await hide();
    if (surface === "toolbar") {
      await click(button("Discard drafts and close"));
      expect(host.querySelector(".feedback:not([data-leaving])")).toBeNull();
      await click(toggle());
      await waitFor(() => expect(field("Comment on Frame 1")?.value).toBe(""));
    } else {
      const expired = must(button("Discard drafts and close"));
      await act(() => {
        if (!("replace" in relay) || typeof relay.replace !== "function") throw new Error("Missing test room replacement");
        relay.replace();
      });
      await waitFor(() => expect(button("Discard drafts and close")).toBeNull());
      await act(() => expired.click());
      expect(host.querySelector(".feedback")).not.toBeNull();
    }
    await hide(); // The clean pane closes normally.
    expect(host.querySelector(".feedback:not([data-leaving])")).toBeNull();
    expect([net.log.length, relay.log.length]).toEqual(before);
  });

  it.each(["confirmed", "refused", "still queued", "lost reply"] as const)("keeps an SDK-queued fallback frame comment until its exact receipt (%s)", async outcome => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf(), relay = net.room(FEEDBACK_ROOM), open = relay.driver;
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, "First frame anchor", 1));
    await notes.update(noteId("t"), newThread("asha1:2", ASHA, "Second frame anchor", 2));
    type Driver = ReturnType<typeof open>;
    let deliver: Parameters<Driver["listen"]>[0] | undefined;
    let flush: (() => Promise<void>) | undefined;
    let calls = 0;
    vi.spyOn(relay, "driver").mockImplementation(ctx => {
      const driver = open(ctx);
      if (ctx.scope.self?.id !== "usr_me") return driver;
      return { ...driver, listen(fn) { deliver = fn; return driver.listen(fn); },
        send: async ops => {
          calls++;
          if (outcome === "lost reply") throw new MiniApiError("network_error", "Synthetic lost reply", 0);
          const head = Math.max(0, ...notes.entries().map(e => e.seq));
          flush = async () => {
            const result = outcome === "confirmed" ? await driver.send(ops)
              : { head, applied: [], rejected: [{ i: 0, code: "invalid" }] };
            deliver?.({ k: "flushed", ops, result });
          };
          return { head, applied: [], rejected: [], queued: true };
        } };
    });
    await mount(teamScope("member")); // No persistent draft provider.
    await click(button("Comments"));
    await waitFor(() => expect(shownThreads()).toHaveLength(2));
    const frame = async (n: number) => {
      await click(must([...host.querySelectorAll<HTMLButtonElement>(".fb-frame button")].find(b => b.textContent === `Frame ${n}`)));
      await waitFor(() => expect(host.querySelector(".feedback")?.getAttribute("aria-label")).toBe(`Comments on Frame ${n}`));
    };
    const fieldAt = () => field("Comment on Frame 1");
    const send = () => fieldAt()?.closest("form")?.querySelector<HTMLButtonElement>('button[type="submit"]');
    const text = "  Exactly one comment even when queued  ";
    await frame(1);
    const editor = must(fieldAt());
    await act(() => { editor.value = text; editor.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(must(send()));
    await waitFor(() => expect(calls).toBe(1));
    await click(button("All comments"));
    await frame(2);
    expect(field("Comment on Frame 2")?.value).toBe("");
    await click(button("All comments"));
    await frame(1);
    expect(fieldAt()?.value, "a queued note is not a posting receipt").toBe(text);
    expect(send()?.disabled).toBe(true);
    expect(fieldAt()?.closest("form")?.textContent).toContain("Waiting for Canvas to confirm this comment");

    const before = relay.log.length;
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, text.trim(), 7)); // same words, a different note and author
    await act(() => { must(fieldAt()?.closest("form")).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(fieldAt()?.value).toBe(text);
    expect(calls).toBe(1);
    if (outcome === "confirmed" || outcome === "refused") await act(async () => { await flush?.(); });
    if (outcome === "confirmed") {
      await waitFor(() => expect(fieldAt()?.value).toBe(""));
      expect(notes.entries().filter(e => e.value.text === text.trim() && e.value.author?.id === "usr_me")).toHaveLength(1);
      expect(relay.log).toHaveLength(before + 2);
    } else {
      expect(fieldAt()?.value).toBe(text);
      expect(send()?.disabled).toBe(outcome !== "refused");
      expect(relay.log).toHaveLength(before + 1);
    }
    if (outcome === "still queued") {
      await click(button("Close comments"));
      expect(host.querySelector(".feedback:not([data-leaving])")).toBeNull(); // Pending delivery is not an unsent draft.
      expect(button("Discard drafts and close")).toBeNull();
    }
    expect(calls).toBe(1);
  });

  it.each(["confirmed", "refused", "still queued", "lost reply", "newer text"] as const)("keeps an SDK-queued fallback reply until its exact receipt (%s)", async outcome => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf(), relay = net.room(FEEDBACK_ROOM), open = relay.driver;
    const target = noteId("t");
    await notes.update(target, newThread("asha1:1", ASHA, "First frame anchor", 1));
    await notes.update(noteId("t"), newThread("asha1:2", ASHA, "Second frame anchor", 2));
    type Driver = ReturnType<typeof open>;
    let deliver: Parameters<Driver["listen"]>[0] | undefined;
    let flush: (() => Promise<void>) | undefined;
    let calls = 0;
    vi.spyOn(relay, "driver").mockImplementation(ctx => {
      const driver = open(ctx);
      if (ctx.scope.self?.id !== "usr_me") return driver;
      return { ...driver, listen(fn) { deliver = fn; return driver.listen(fn); },
        send: async ops => {
          calls++;
          if (outcome === "lost reply") throw new MiniApiError("network_error", "Synthetic lost reply", 0);
          const head = Math.max(0, ...notes.entries().map(e => e.seq));
          flush = async () => {
            const result = (outcome === "confirmed" || outcome === "newer text") ? await driver.send(ops)
              : { head, applied: [], rejected: [{ i: 0, code: "invalid" }] };
            deliver?.({ k: "flushed", ops, result });
          };
          return { head, applied: [], rejected: [], queued: true };
        } };
    });
    await mount(teamScope("member")); // No persistent draft provider.
    await click(button("Comments"));
    await waitFor(() => expect(shownThreads()).toHaveLength(2));
    const frame = async (n: number) => {
      await click(must([...host.querySelectorAll<HTMLButtonElement>(".fb-frame button")].find(b => b.textContent === `Frame ${n}`)));
      await waitFor(() => expect(host.querySelector(".feedback")?.getAttribute("aria-label")).toBe(`Comments on Frame ${n}`));
    };
    const fieldAt = () => field("Reply to Asha");
    const send = () => fieldAt()?.closest("form")?.querySelector<HTMLButtonElement>('button[type="submit"]');
    const text = "  Exactly one reply even when queued  ";
    await frame(1);
    await openReply();
    const editor = must(fieldAt());
    await act(() => { editor.value = text; editor.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(must(send()));
    await waitFor(() => expect(calls).toBe(1));
    await click(button("All comments"));
    await frame(2);
    expect(fieldAt()).toBeNull();
    await click(button("All comments"));
    await frame(1);
    await openReply();
    expect(fieldAt()?.value, "a queued note is not a posting receipt").toBe(text);
    expect(send()?.disabled).toBe(true);
    expect(fieldAt()?.closest("form")?.textContent).toContain("Waiting for Canvas to confirm this reply");

    const before = relay.log.length;
    await notes.update(noteId("r"), newReply(target, ASHA, text.trim(), 7)); // same words and thread, a different note and author
    await act(() => { must(fieldAt()?.closest("form")).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(fieldAt()?.value).toBe(text);
    expect(calls).toBe(1);
    const newer = "  A different private follow-up  ";
    if (outcome === "newer text") {
      const current = must(fieldAt());
      await act(() => { current.value = newer; current.dispatchEvent(new Event("input", { bubbles: true })); });
      expect(field("Reply awaiting confirmation")?.value).toBe(text);
      expect(send()?.disabled).toBe(true);
    }
    if (outcome === "confirmed" || outcome === "refused" || outcome === "newer text") await act(async () => { await flush?.(); });
    if (outcome === "confirmed" || outcome === "newer text") {
      await waitFor(() => expect(fieldAt()?.value ?? "").toBe(outcome === "newer text" ? newer : ""));
      expect(field("Reply awaiting confirmation")).toBeNull();
      if (outcome === "newer text") expect(send()?.disabled).toBe(false);
      expect(notes.entries().filter(e => e.value.kind === "reply" && e.value.thread === target && e.value.text === text.trim() && e.value.author?.id === "usr_me")).toHaveLength(1);
      expect(relay.log).toHaveLength(before + 2);
    } else {
      expect(fieldAt()?.value).toBe(text);
      expect(send()?.disabled).toBe(outcome !== "refused");
      expect(relay.log).toHaveLength(before + 1);
    }
    if (outcome === "still queued") {
      await click(button("Close comments"));
      expect(host.querySelector(".feedback:not([data-leaving])")).toBeNull(); // Pending delivery is not an unsent draft.
      expect(button("Discard drafts and close")).toBeNull();
    }
    expect(calls).toBe(1);
  });

  it("posts a fallback frame comment only once when returning before its receipt", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, "First frame anchor", 1));
    await notes.update(noteId("t"), newThread("asha1:2", ASHA, "Second frame anchor", 2));
    await mount(teamScope("member")); // No persistent draft provider.
    await click(button("Comments"));
    await waitFor(() => expect(shownThreads()).toHaveLength(2));
    const frame = async (n: number) => {
      await click(must([...host.querySelectorAll<HTMLButtonElement>(".fb-frame button")].find(b => b.textContent === `Frame ${n}`)));
      await waitFor(() => expect(host.querySelector(".feedback")?.getAttribute("aria-label")).toBe(`Comments on Frame ${n}`));
    };
    const fieldAt = (n: number) => field(`Comment on Frame ${n}`);
    const form = () => must(fieldAt(1)?.closest("form"));
    const send = () => must(form().querySelector<HTMLButtonElement>('button[type="submit"]'));
    const gist = "A frame comment with exactly one delivery";
    const relay = net.room(FEEDBACK_ROOM);
    const before = relay.log.length;
    await frame(1);
    const editor = must(fieldAt(1));
    await act(() => { editor.value = gist; editor.dispatchEvent(new Event("input", { bubbles: true })); });
    relay.pause();
    let lockedOnReturn = false, sendingOnReturn = false;
    try {
      await click(send());
      expect(relay.waiting).toBe(1);
      await click(button("All comments"));
      await frame(2);
      expect(fieldAt(2)?.value).toBe("");
      await click(button("All comments"));
      await frame(1);
      expect(fieldAt(1)?.value).toBe(gist);
      lockedOnReturn = send().disabled;
      sendingOnReturn = form().textContent?.includes("Sending comment") ?? false;
      await click(send());
      await act(() => { form().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    } finally { relay.resume(); }
    await waitFor(() => expect(relay.waiting).toBe(0));
    await tick(80);
    expect(relay.log).toHaveLength(before + 1);
    expect(lockedOnReturn).toBe(true);
    expect(sendingOnReturn).toBe(true);
    await waitFor(() => expect(fieldAt(1)?.value).toBe(""));
    expect(notes.entries().filter(e => e.value.text === gist).map(e => e.value))
      .toMatchObject([{ kind: "thread", frame: "asha1:1", text: gist }]);
  });
  it.each(["resolve", "remove frame", "focus already left"] as const)("keeps the Review Queue keyboard position when a teammate retires a row (%s)", async change => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf(), first = noteId("t");
    await notes.update(first, newThread("asha1:1", ASHA, "Check the heading", 1));
    if (change !== "remove frame") await notes.update(noteId("t"), newThread("asha1:2", ASHA, "Check the summary", 2));
    await mount(teamScope("member"));
    await click(button("Comments"));
    await waitFor(() => expect(button("Review queue")).not.toBeNull());
    await click(button("Review queue"));
    const row = (n: number) => host.querySelector<HTMLButtonElement>(`[aria-label="Review queue"] button[aria-label="Open comments on Frame ${n}, 1 open thread"]`);
    const toggle = must(button("Hide review queue"));
    const ending = must(row(1));
    ending.focus();
    expect(document.activeElement).toBe(ending);
    const outside = must(button("Close comments"));
    if (change === "focus already left") outside.focus();

    const before = [net.log.length, net.room(FEEDBACK_ROOM).log.length] as const;
    if (change === "remove frame") await act(async () => { await asha.remove("asha1:1"); });
    else await act(async () => { await notes.patch(first, resolution(ASHA, 3), must(notes.get(first)).value); });
    await waitFor(() => expect(row(1)).toBeNull());
    expect(document.activeElement, "a vanished review row must not leave keyboard focus on the document")
      .toBe(change === "focus already left" ? outside : toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector(".feedback")?.getAttribute("aria-label")).not.toMatch(/^Comments on Frame/);
    expect([net.log.length, net.room(FEEDBACK_ROOM).log.length]).toEqual(change === "remove frame"
      ? [before[0] + 1, before[1]] : [before[0], before[1] + 1]);
    if (change !== "remove frame") expect(row(2)?.disabled).toBe(false);
  });

  it("separates a pending Canvas resolution from observed open feedback until its receipt", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const thread = noteId("t");
    await notes.update(thread, newThread("asha1:2", ASHA, "Review dimensions", 1));
    await mount(teamScope("member"));
    await click(button("Comments"));
    const queue = () => host.querySelector('[aria-label="Review queue"]');
    await click(button("Review queue"));
    expect(queue()?.textContent).toContain("Frame 2: 1 open thread");
    const feedback = net.room(FEEDBACK_ROOM);
    const before = feedback.log.length;
    feedback.pause();
    try {
      await click(button("Resolve"));
      await waitFor(() => expect(queue()?.textContent).toContain("1 thread awaiting confirmation."));
      expect(queue()?.textContent).not.toContain("No confirmed open threads");
      expect(feedback.log).toHaveLength(before);
    } finally { feedback.resume(); }
    await waitFor(() => expect(queue()?.textContent).toContain("No confirmed open threads in this view."));
    expect(queue()?.textContent).not.toContain("awaiting confirmation");
    expect(feedback.log).toHaveLength(before + 1);
  });

  it.each(["board", "comments", "outside focus"] as const)("preserves Comments keyboard focus when the review queue goes offline (%s)", async source => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, "Check the introduction", 1));
    await notes.update(noteId("t"), newThread("asha1:2", ASHA, "Check the handoff", 2));
    await mount(teamScope("viewer"));
    await click(host.querySelector('.bar button[aria-label^="Comments"]'));
    await waitFor(() => expect(button("Review queue")).not.toBeNull());
    await click(button("Review queue"));
    const queue = () => host.querySelector('[aria-label="Review queue"]');
    const row = must(queue()?.querySelector<HTMLButtonElement>('li[data-review-frame="asha1:2"] button'));
    const heading = must(host.querySelector<HTMLHeadingElement>(".feedback h2"));
    const outside = must(button("Close comments"));
    const original = source === "outside focus" ? outside : row;
    original.focus();
    expect(document.activeElement).toBe(original);
    const writes = [net.log.length, net.room(FEEDBACK_ROOM).log.length];
    const disconnected = source === "board" ? net : net.room(FEEDBACK_ROOM);
    await act(() => disconnected.status("offline"));
    await waitFor(() => expect(queue()).toBeNull());
    expect(heading.textContent).toBe("Comments");
    expect(host.querySelector(".feedback")?.textContent).toContain("Check the handoff");
    expect(document.activeElement).toBe(source === "outside focus" ? outside : heading);

    await act(() => disconnected.status("live"));
    await waitFor(() => expect(queue()?.textContent).toBe("Review queue"));
    expect(document.activeElement).toBe(source === "outside focus" ? outside : heading);
    expect([net.log.length, net.room(FEEDBACK_ROOM).log.length]).toEqual(writes);
  });

  it("retires an open Canvas review summary when a room is offline, replaced, or refused", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await notes.update(noteId("t"), newThread("asha1:2", ASHA, "Check the summary", 1));
    await mount(teamScope("viewer"));
    await click(button("Comments"));
    const queue = () => host.querySelector('[aria-label="Review queue"]');
    const expand = async () => {
      await waitFor(() => expect(button("Review queue")).not.toBeNull());
      await click(button("Review queue"));
      expect(queue()?.textContent).toContain("Frame 2: 1 open thread");
    };
    const writes = [net.log.length, net.room(FEEDBACK_ROOM).log.length];
    await expand();
    await act(() => net.status("offline"));
    await waitFor(() => expect(queue()).toBeNull());
    await act(() => net.status("live"));
    await expand();
    await act(() => net.replace());
    await waitFor(() => expect(queue()?.textContent).toBe("Review queue"));
    await expand();
    await act(() => net.room(FEEDBACK_ROOM).status("access-removed"));
    await waitFor(() => expect(queue()).toBeNull());
    expect(host.querySelector(".feedback")?.textContent).not.toContain("Check the summary");
    expect([net.log.length, net.room(FEEDBACK_ROOM).log.length]).toEqual(writes);
  });

  it("a comment left on a frame reaches a teammate on exactly that frame, and their reply and resolution show up live", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await mount(teamScope("member"));
    await tick(40); // the comments room opens once the canvas room has
    expect(pins()).toEqual([]);
    expect(commentButton(), "Comment shows only while a frame is focused").toBeNull();
    await pointer("pointerdown", 300, 250); await pointer("pointerup", 300, 250);
    expect(commentButton()?.getAttribute("aria-label")).toBe("Comment on Frame 1");
    await click(commentButton());
    await waitFor(() => expect(field("Comment on Frame 1")).not.toBeNull());
    await write("Comment on Frame 1", "Tighten the heading");
    const t = need(notes.entries().find((e) => e.value.kind === "thread"), "notes.entries().find((e) => e.value.kind === 'thre");
    expect(t.value).toMatchObject({ kind: "thread", frame: "asha1:1", text: "Tighten the heading", author: { id: "usr_me", name: "Me" }, resolved: null });
    expect(notes.entries()).toHaveLength(1);
    // One marker, on frame 1's top-right corner (view at -40,-40, zoom 1), none on frame 2.
    expect(pins().map((p) => [p.dataset.frame, p.textContent])).toEqual([["asha1:1", "1"]]);
    expect(pinAt("asha1:1")).toContain("translate(440px, 140px)");
    // The teammate replies, then resolves.
    await notes.batch([{ op: "set", id: noteId("r"), value: newReply(t.id as ThreadId, ASHA, "Done, have a look", 2), ifSeq: 0 }]);
    await tick(40);
    expect(shownThreads()[0]?.textContent).toContain("Done, have a look");
    await notes.patch(t.id, resolution(ASHA, 3), t.value);
    await tick(40);
    expect(shownThreads()[0]?.textContent).toContain("Resolved by Asha");
    expect(pins()[0]?.dataset.resolved).toBe("");
    // Reopened here, it is open again for the teammate.
    await click(button("Reopen"));
    expect(notes.get(t.id)?.value).toMatchObject({ resolved: null });
    expect(pins()[0]?.dataset.resolved).toBeUndefined();
  });

  it("refuses a stale resolution after a teammate resolves and reopens the same thread", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const tid = noteId("t");
    await notes.update(tid, newThread("asha1:1", ASHA, "Check contrast", 1), { ifSeq: 0 });
    await notes.update(noteId("r"), newReply(tid, ASHA, "The reply stays attached.", 2), { ifSeq: 0 });
    await mount(teamScope("member"));
    await tick(40);
    await click(need(pins()[0], "feedback pin"));
    const relay = net.room(FEEDBACK_ROOM);
    relay.hold("usr_me");
    try {
      await notes.patch(tid, resolution(ASHA, 3), need(notes.get(tid), "thread").value);
      await notes.patch(tid, resolution(null, 4), need(notes.get(tid), "thread").value);
      const reopened = need(notes.get(tid), "reopened thread");
      expect(reopened.value).toMatchObject({ resolved: null });
      const before = relay.log.length;
      await click(button("Resolve"));
      expect(relay.log.length).toBe(before);
      expect(need(notes.get(tid), "unchanged thread").seq).toBe(reopened.seq);
      expect(document.body.textContent).toContain("This thread changed");
    } finally { relay.release("usr_me"); }
    await tick(40);
    await click(button("Resolve"));
    expect(notes.get(tid)?.value).toMatchObject({ resolved: { by: { id: "usr_me" } } });
    expect(notes.entries().map(e => e.value)).toContainEqual(expect.objectContaining({ kind: "reply", text: "The reply stays attached." }));
  });

  it("cannot resolve the previous frame after switching the comments panel", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const first = noteId("t"), second = noteId("t");
    await notes.update(first, newThread("asha1:1", ASHA, "Review the first frame", 1), { ifSeq: 0 });
    await notes.update(second, newThread("asha1:2", ASHA, "Review the second frame", 2), { ifSeq: 0 });
    await mount(teamScope("member"));
    await tick(40);
    await click(need(pins().find(pin => pin.dataset.frame === "asha1:1"), "first feedback pin"));
    await waitFor(() => expect(button("Resolve")).toBeTruthy());
    const previousResolve = need(button("Resolve"), "first Resolve");
    await click(need(pins().find(pin => pin.dataset.frame === "asha1:2"), "second feedback pin"));
    await waitFor(() => expect(shownThreads()[0]?.textContent).toContain("Review the second frame"));
    const relay = net.room(FEEDBACK_ROOM);
    const before = relay.log.length;
    await click(previousResolve);
    expect(relay.log).toHaveLength(before);
    expect(notes.get(first)?.value).toMatchObject({ resolved: null });
    await click(button("Resolve"));
    expect(relay.log).toHaveLength(before + 1);
    expect(notes.get(second)?.value).toMatchObject({ resolved: { by: { id: "usr_me" } } });
  });

  it.each(["member", "viewer"] as const)("brings an off-screen frame into view from a teammate's comment for a %s", async role => {
    const asha = await teammate();
    await twoFrames(asha);
    const distant = await asha.update("asha1:1", rect({ kind: "frame", x: 1500, y: 150, w: 300, h: 200 }));
    const notes = await notesOf();
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, "Check the distant frame", 1), { ifSeq: 0 });
    await mount(teamScope(role));
    await click(button("Comments"));
    const control = () => host.querySelector<HTMLButtonElement>(".fb-thread .fb-frame button");
    await waitFor(() => expect(control()?.textContent?.trim()).toBe("Frame 1"));
    await waitFor(() => expect(pinAt(distant.id)).toContain("translate(1840px, 190px)"));
    const writes = [net.log.length, net.room(FEEDBACK_ROOM).log.length];
    const open = must(control(), "frame link in Comments");
    open.focus();
    await click(open);
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Comments on Frame 1"));
    expect(canvas().getAttribute("aria-label")).toContain("1 selected");
    await waitFor(() => expect(pinAt(distant.id), "the referenced frame must be visible, not just selected").toContain("translate(550px, 200px)"));

    await click(button("All comments"));
    await waitFor(() => expect(control()?.textContent?.trim()).toBe("Frame 1"));
    expect(pinAt(distant.id)).toContain("translate(550px, 200px)");
    expect(canvas().getAttribute("aria-label")).not.toContain("selected");
    expect([net.log.length, net.room(FEEDBACK_ROOM).log.length]).toEqual(writes);
  });


  it.each(["opening", "same frame", "newer focus", "pointer activation"] as const)("focuses the exact Canvas comments from its marker: %s", async action => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, "Review the marker's frame", 1), { ifSeq: 0 });
    await notes.update(noteId("t"), newThread("asha1:2", ASHA, "Review a different frame", 2), { ifSeq: 0 });
    await mount(teamScope("member"));
    const marker = () => pins().find(node => node.dataset.frame === "asha1:1");
    await waitFor(() => expect(marker()).toBeTruthy());
    const writes = [net.log.length, net.room(FEEDBACK_ROOM).log.length];
    const title = () => host.querySelector<HTMLElement>(".feedback .chat-title");
    if (action === "same frame") {
      await click(must(marker()));
      await waitFor(() => expect(title()?.textContent).toBe("Comments on Frame 1"));
    }
    const source = must(marker());
    source.focus();
    await act(() => {
      if (action === "pointer activation") source.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      else source.click();
      if (action === "newer focus") canvas().focus();
    });
    await waitFor(() => expect(title()?.textContent).toBe("Comments on Frame 1"));
    await waitFor(() => expect(document.activeElement).toBe(action === "newer focus" ? canvas() : action === "pointer activation" ? source : title()));
    expect(host.querySelector(".feedback")?.textContent).toContain("Review the marker's frame");
    expect(host.querySelector(".feedback")?.textContent).not.toContain("Review a different frame");
    expect([net.log.length, net.room(FEEDBACK_ROOM).log.length]).toEqual(writes);
  });

  it.each(["keyboard", "already open", "newer outside focus", "pointer"] as const)("opens the exact shape's Inspect comments from a pin: %s", async action => {
    mocks.settings = { labsReviewRound: true };
    const asha = await teammate();
    await twoFrames(asha);
    await asha.update("asha1:3", rect({ parent: { id: "asha1:1", pos: "V" }, x: 30, y: 30, text: "Review item" }));
    await asha.update("asha1:4", rect({ parent: { id: "asha1:2", pos: "V" }, x: 30, y: 30, text: "Review item" }));
    const notes = await notesOf();
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, "Only the first review item", 1, "asha1:3"), { ifSeq: 0 });
    await notes.update(noteId("t"), newThread("asha1:2", ASHA, "Only the second review item", 2, "asha1:4"), { ifSeq: 0 });
    await mount(teamScope("member"));
    const marker = () => pins().find(node => node.dataset.frame === "asha1:3");
    const heading = () => host.querySelector<HTMLElement>('.review section[aria-label="Comments here"] h3');
    await waitFor(() => expect(marker()).toBeTruthy());
    const writes = [net.log.length, net.room(FEEDBACK_ROOM).log.length];
    if (action === "already open") {
      await click(must(marker()));
      await waitFor(() => expect(heading()).toBeTruthy());
    }
    const source = must(marker());
    source.focus();
    await act(() => {
      if (action === "pointer") source.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      else source.click();
      if (action === "newer outside focus") canvas().focus();
    });
    await waitFor(() => expect(heading()?.textContent).toBe("Comments here"));
    expect(document.activeElement).toBe(action === "newer outside focus" ? canvas() : action === "pointer" ? source : heading());
    expect(host.querySelector(".review")?.textContent).toContain("Only the first review item");
    expect(host.querySelector(".review")?.textContent).not.toContain("Only the second review item");
    expect([net.log.length, net.room(FEEDBACK_ROOM).log.length]).toEqual(writes);
  });

  it.each(["Escape", "Close reply", "newer outside focus"])("returns keyboard focus only when a Canvas reply closes by %s", async action => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, "Review the first frame", 1), { ifSeq: 0 });
    await notes.update(noteId("t"), newThread("asha1:2", ASHA, "Review the other frame", 2), { ifSeq: 0 });
    if (action !== "Escape") mocks.kv = fakeKv();
    await mount(teamScope("member"));
    await click(button("Comments"));
    const thread = () => shownThreads().find(t => t.querySelector(".chat-body")?.textContent === "Review the first frame");
    const reply = () => [...(thread()?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === "Reply");
    await waitFor(() => expect(reply()).toBeTruthy());
    const writes = net.room(FEEDBACK_ROOM).log.length;
    const trigger = must(reply(), "first thread Reply");
    trigger.focus();
    await click(trigger);
    const composer = () => field("Reply to Asha");
    await waitFor(() => expect(document.activeElement).toBe(must(composer())));
    const input = must(composer());
    if (action === "Escape") {
      await act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    } else {
      const close = must(button("Close reply"), "Close reply");
      close.focus();
      await act(() => {
        close.click();
        if (action === "newer outside focus") canvas().focus();
      });
    }
    await waitFor(() => expect(composer()).toBeNull());
    expect(document.activeElement).toBe(action === "newer outside focus" ? canvas() : must(reply()));
    expect(net.room(FEEDBACK_ROOM).log).toHaveLength(writes);
  });

  it.each(["reopens for reading", "moves focus after activation"])("does not replay Canvas comment focus when the user %s", async action => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, "Review the exact frame", 1), { ifSeq: 0 });
    await mount(teamScope("member"));
    await pickFrame(1);
    await waitFor(() => expect(commentButton()?.disabled).toBe(false));
    const start = must(commentButton(), "Comment on Frame 1");
    const writes = net.room(FEEDBACK_ROOM).log.length;
    start.focus();
    await click(start);
    const composer = () => field("Comment on Frame 1");
    await waitFor(() => expect(document.activeElement).toBe(must(composer())));

    await click(button("Close comments"));
    await waitFor(() => expect(composer()).toBeNull());
    const browse = must(host.querySelector<HTMLButtonElement>('button[aria-label^="Comments"]'), "Comments control");
    await act(() => {
      if (action === "reopens for reading") {
        browse.focus();
        browse.click();
      } else {
        start.focus();
        start.click();
        canvas().focus();
      }
    });
    await waitFor(() => expect(composer()).toBeTruthy());
    expect(document.activeElement).toBe(action === "reopens for reading" ? browse : canvas());
    expect(host.querySelector(".feedback")?.textContent).toContain("Review the exact frame");
    expect(net.room(FEEDBACK_ROOM).log).toHaveLength(writes);
  });

  it("keeps keyboard focus in Comments when switching between a frame and all comments", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, "Review first frame", 1), { ifSeq: 0 });
    await notes.update(noteId("t"), newThread("asha1:2", ASHA, "Review second frame", 2), { ifSeq: 0 });
    await mount(teamScope("member"));
    await click(button("Comments"));
    const visibleTitle = () => host.querySelector<HTMLElement>(".feedback .chat-title");
    const entry = () => [...host.querySelectorAll<HTMLButtonElement>(".fb-frame button")].find(b => b.textContent?.trim() === "Frame 1");
    await waitFor(() => expect(entry()).toBeDefined());
    const first = must(entry(), "Frame 1 comments button");
    const writes = net.room(FEEDBACK_ROOM).log.length;
    first.focus();
    await click(first);
    await waitFor(() => expect(visibleTitle()?.textContent).toBe("Comments on Frame 1"));
    expect(document.activeElement?.textContent, "focus must move to the frame comment heading").toBe("Comments on Frame 1");
    expect(document.activeElement).toBe(visibleTitle());
    expect(visibleTitle()?.tagName, "the frame comment title must be a level two heading").toBe("H2");
    expect(host.querySelector(".feedback")?.textContent).not.toContain("Review second frame");

    const all = must(button("All comments"), "All comments button");
    all.focus();
    await click(all);
    expect(visibleTitle()?.textContent).toBe("Comments");
    expect(document.activeElement).toBe(visibleTitle());
    expect(host.querySelector(".feedback")?.textContent).toContain("Review second frame");

    // A click that does not start with keyboard focus inside the panel should leave other focus alone.
    canvas().focus();
    await click(must(entry(), "Frame 1 comments button again"));
    expect(visibleTitle()?.textContent).toBe("Comments on Frame 1");
    expect(document.activeElement).toBe(canvas());
    expect(net.room(FEEDBACK_ROOM).log).toHaveLength(writes);
  });

  it.each([
    { name: "moves keyboard focus to the Comments heading", moved: false },
    { name: "keeps focus moved elsewhere and does not replay an older Comment shortcut", moved: true },
  ])("$name when opening Comments from Inspect", async ({ moved }) => {
    mocks.settings = { labsReviewRound: true };
    const asha = await teammate();
    await twoFrames(asha);
    await asha.update("asha1:3", rect({ parent: { id: "asha1:1", pos: "V" }, x: 30, y: 30 }));
    const notes = await notesOf();
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, "Review the shape's contrast", 1, "asha1:3"), { ifSeq: 0 });
    await mount(teamScope("member"));
    const comment = net.room(FEEDBACK_ROOM);
    const writes = comment.log.length;
    const shapes = net.log.length;
    const heading = () => host.querySelector<HTMLElement>(".feedback .chat-title");
    if (moved) {
      await pickFrame(1);
      await click(commentButton());
      await waitFor(() => expect(document.activeElement).toBe(must(field("Comment on Frame 1"))));
    }

    const marker = () => pins().find(pin => pin.dataset.frame === "asha1:3");
    await waitFor(() => expect(marker()).toBeDefined());
    await click(must(marker(), "pinned shape comment"));
    await waitFor(() => expect(button("Reply in Comments")).toBeTruthy());
    const reply = must(button("Reply in Comments"));
    reply.focus();
    expect(document.activeElement).toBe(reply);
    // The focused button's native activation is delivered as a click.
    await act(() => {
      reply.click();
      if (moved) canvas().focus();
    });
    await waitFor(() => expect(heading()?.textContent).toBe("Comments on Frame 1"));
    expect(reply.isConnected).toBe(false);
    expect(document.activeElement).toBe(moved ? canvas() : heading());
    expect(host.querySelector(".feedback")?.textContent).toContain("Review the shape's contrast");
    expect(comment.log).toHaveLength(writes);
    expect(net.log).toHaveLength(shapes);
  });

  it("keeps a private shape comment draft when Inspect closes and reopens", async () => {
    mocks.settings = { labsReviewRound: true };
    const asha = await teammate();
    await twoFrames(asha);
    const comments = await notesOf();
    await mount(teamScope("member"));
    await pickFrame(1);
    const openInspect = async () => click(await reachButton("Inspect"));
    const compose = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label^="Comment on this"]');
    await openInspect();
    await waitFor(() => expect(compose()).toBeTruthy());
    await act(() => {
      const field = must(compose());
      field.value = "Keep the note for the review";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(button("Close inspect"));
    expect(compose()).toBeNull();
    await openInspect();
    await waitFor(() => expect(compose()).toBeTruthy());
    expect(compose()?.value).toBe("Keep the note for the review");
    expect(comments.entries()).toEqual([]);
  });

  it("keeps the exact unsent Inspect shape comment copyable when a teammate fills the room", async () => {
    mocks.settings = { labsReviewRound: true };
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf(), relay = net.room(FEEDBACK_ROOM);
    await mount(teamScope("member"));
    await pickFrame(1);
    await click(await reachButton("Inspect"));
    const compose = () => host.querySelector<HTMLTextAreaElement>('.review textarea[aria-label^="Comment on this"]');
    const copy = () => field("Unsent comment for this shape");
    const send = () => [...host.querySelectorAll<HTMLButtonElement>(".review button")].find(b => b.textContent === "Comment");
    await waitFor(() => expect(compose()).toBeTruthy());
    const draft = "  Keep this shape review\nexactly as typed  ";
    await act(() => {
      const input = must(compose());
      input.value = draft;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const peer = Array.from({ length: COLLAB_LIMITS.roomEntries }, (_, i) => ({
      op: "set" as const, id: noteId("t"), value: newThread("asha1:2", ASHA, `Peer comment ${i + 1}`, i + 1), ifSeq: 0,
    }));
    await act(async () => { await notes.batch(peer); });
    await waitFor(() => expect(host.querySelector(".review")?.textContent).toContain("This board holds the most comments"));
    expect(compose()).toBeNull();
    expect(send()).toBeUndefined();
    expect(copy()?.value, "the same shape must still show the exact private unsent text").toBe(draft);
    expect(copy()?.readOnly).toBe(true);
    await pickFrame(2);
    expect(copy()).toBeNull();
    await pickFrame(1);
    expect(copy()?.value).toBe(draft);
    expect(relay.log).toEqual(peer.map(({ id }) => expect.objectContaining({ op: "set", id })));

    await act(async () => { await notes.remove(must(peer.at(-1)).id); });
    await waitFor(() => expect(compose()?.value).toBe(draft));
    expect(compose()?.readOnly).toBe(false);
    expect(copy()).toBeNull();
    expect(send()?.disabled).toBe(false);
    expect(relay.log).toHaveLength(peer.length + 1); // Only the teammate filled the room and freed a slot.
  });

  it.each(["moved", "mixed threads", "original frame removed"] as const)("opens the filed comments for a teammate’s reviewed shape (%s)", async change => {
    mocks.settings = { labsReviewRound: true };
    const asha = await teammate();
    await twoFrames(asha);
    const id = "asha1:3", from = "asha1:1", to = "asha1:2";
    const original = rect({ parent: { id: from, pos: "V" }, x: 30, y: 30 });
    await asha.update(id, original);
    const notes = await notesOf();
    await notes.update(noteId("t"), newThread(from, ASHA, "Review filed on the original frame", 1, id), { ifSeq: 0 });
    await mount(teamScope("member"));
    const pin = () => pins().find(node => node.dataset.frame === id);
    await waitFor(() => expect(pin()).toBeTruthy());
    await click(must(pin()));
    await waitFor(() => expect(button("Reply in Comments")).toBeTruthy());
    await act(async () => { await asha.update(id, { ...original, parent: { id: to, pos: "V" } }); });
    await waitFor(() => expect(host.querySelector(".review")?.textContent).toContain("Frame 2's top-left corner"));
    if (change === "mixed threads") {
      await act(async () => { await notes.update(noteId("t"), newThread(to, ASHA, "A separate thread on the new frame", 2, id), { ifSeq: 0 }); });
      await waitFor(() => expect(host.querySelector(".review")?.textContent).toContain("A separate thread on the new frame"));
    }
    if (change === "original frame removed") {
      await act(async () => { await asha.remove(from); });
      await waitFor(() => expect(host.querySelector(".review")?.textContent).toContain("Frame 1's top-left corner"));
    }
    const writes = net.room(FEEDBACK_ROOM).log.length, boardWrites = net.log.length;
    const route = must(button(change === "mixed threads" ? "Reply in Comments on Frame 1" : "Reply in Comments"));
    route.focus();
    await click(route);
    const title = () => host.querySelector<HTMLElement>(".feedback .chat-title");
    await waitFor(() => expect(title()?.textContent).toBe(change === "original frame removed" ? "Comments" : "Comments on Frame 1"));
    expect(document.activeElement).toBe(title());
    expect(host.querySelector(".feedback")?.textContent).toContain("Review filed on the original frame");
    expect(host.querySelector(".feedback")?.textContent).not.toContain("A separate thread on the new frame");
    expect(net.room(FEEDBACK_ROOM).log).toHaveLength(writes);
    expect(net.log).toHaveLength(boardWrites);
  });

  it.each([false, true])("returns focus only when Close inspect owned focus (elsewhere: %s)", async (elsewhere) => {
    mocks.settings = { labsReviewRound: true };
    const asha = await teammate();
    await twoFrames(asha);
    await mount(teamScope("member"));
    await pickFrame(1);
    // Inspect opens from the More menu, so More is the control focus goes back to.
    const toggle = must(button("More"));
    await click(await reachButton("Inspect"));
    await waitFor(() => expect(button("Close inspect")).toBeTruthy());
    const close = must(button("Close inspect"));
    const target = elsewhere ? canvas() : close;
    target.focus();
    expect(document.activeElement).toBe(target);
    await act(() => { close.click(); });
    expect(close.isConnected).toBe(false);
    expect(toggle.isConnected).toBe(true);
    expect(document.activeElement).toBe(elsewhere ? canvas() : toggle);
  });

  it("keeps a private Inspect text draft when a teammate edits the same shared shape", async () => {
    mocks.settings = { labsReviewRound: true };
    const asha = await teammate();
    await twoFrames(asha);
    const id = "asha1:3";
    const shared = rect({ kind: "text", text: "Original shared text", parent: { id: "asha1:1", pos: "V" }, x: 30, y: 30, fill: "none", stroke: "none" });
    await asha.update(id, shared);
    await mount(teamScope("member"));
    await click(await reachButton("Layers"));
    const row = () => [...host.querySelectorAll<HTMLButtonElement>(".layers button")].find(b => b.querySelector(".layer-name")?.textContent === "Text: Original shared text");
    await waitFor(() => expect(row()).toBeTruthy());
    await click(must(row()));
    await click(await reachButton("Inspect"));
    const field = () => host.querySelector<HTMLTextAreaElement>('.review textarea[aria-label="Text"]');
    await waitFor(() => expect(field()?.value).toBe("Original shared text"));
    const editor = must(field());
    const edit = async (text: string) => {
      editor.focus();
      await act(() => { editor.value = text; editor.dispatchEvent(new Event("input", { bubbles: true })); });
    };
    const share = async (text: string) => {
      const count = net.log.length;
      await act(async () => { await asha.update(id, { ...shared, text }); });
      await waitFor(() => expect(host.querySelector(".review .chat-title")?.textContent).toBe(`Text: ${text}`));
      expect(net.log).toHaveLength(count + 1);
      return net.log.length;
    };

    const privateNote = "My first line\nMy second line";
    await edit(privateNote);
    const firstChange = await share("Teammate edit one");
    expect(field()?.value, "the peer update must not discard a private draft").toBe(privateNote);
    expect(field()).toBe(editor);
    expect(host.querySelector(".review")?.textContent).toContain("Board text changed. Your edit was kept.");
    await act(() => { editor.blur(); });
    expect(net.log).toHaveLength(firstChange);
    await click(button("Use board text"));
    expect(editor.value).toBe("Teammate edit one");
    expect(net.log).toHaveLength(firstChange);

    await edit(privateNote);
    const secondChange = await share("Teammate edit two");
    await act(() => { editor.blur(); });
    expect(net.log).toHaveLength(secondChange);
    await click(button("Apply my text"));
    await waitFor(() => expect(asha.get(id)?.value.text).toBe(privateNote));
    expect(net.log).toHaveLength(secondChange + 1);
    expect(button("Apply my text")).toBeNull();
  });

  it.each([false, true])("keeps typing usable after adopting a teammate's exact board text (newer outside focus: %s)", async outside => {
    mocks.settings = { labsReviewRound: true };
    const asha = await teammate();
    await twoFrames(asha);
    const id = "asha1:3";
    const shape = rect({ kind: "text", text: "Original shared text", parent: { id: "asha1:1", pos: "V" }, x: 30, y: 30, fill: "none", stroke: "none" });
    await asha.update(id, shape);
    await mount(teamScope("member"));
    await click(await reachButton("Layers"));
    await waitFor(() => expect(layerRow("Text: Original shared text")).toBeTruthy());
    await click(layerRow("Text: Original shared text"));
    await click(await reachButton("Inspect"));
    const editor = () => host.querySelector<HTMLTextAreaElement>('.review textarea[aria-label="Text"]');
    await waitFor(() => expect(editor()?.value).toBe("Original shared text"));
    const input = must(editor());
    input.focus();
    await act(() => { input.value = "My never-submitted words"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    const accepted = "The teammate's shared wording";
    await act(async () => { await asha.update(id, { ...shape, text: accepted }); });
    await waitFor(() => expect(button("Use board text")).toBeTruthy());
    const choice = must(button("Use board text"));
    choice.focus();
    const next = outside ? canvas() : input;
    if (outside) next.focus();
    expect(document.hasFocus()).toBe(true);
    expect(document.activeElement).toBe(outside ? next : choice);
    const writes = net.log.length;
    await click(choice); // The browser's activation event for the focused keyboard button.
    expect(choice.isConnected).toBe(false);
    expect(editor()).toBe(input);
    expect(input.value).toBe(accepted);
    expect(net.log).toHaveLength(writes);
    expect(asha.get(id)?.value.text).toBe(accepted);
    expect(document.activeElement).toBe(next);
  });

  it.each([false, true])("keeps the numeric editor usable after adopting a teammate's width (outside focus: %s)", async outside => {
    mocks.settings = { labsReviewRound: true };
    const asha = await teammate();
    await twoFrames(asha);
    const id = "asha1:3";
    const shape = rect({ w: 100, text: "Review this shape", parent: { id: "asha1:1", pos: "V" }, x: 30, y: 30 });
    await asha.update(id, shape);
    await mount(teamScope("member"));
    await click(await reachButton("Layers"));
    const row = must([...host.querySelectorAll<HTMLButtonElement>(".layers button")].find(b => b.textContent?.includes("Review this shape")));
    await click(row);
    await click(await reachButton("Inspect"));
    const field = () => host.querySelector<HTMLInputElement>('.review input[aria-label="Width in pixels"]');
    await waitFor(() => expect(field()?.value).toBe("100"));
    const numeric = must(field());
    numeric.focus();
    await act(() => { numeric.value = "245"; numeric.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { await asha.update(id, { ...shape, w: 160 }); });
    await waitFor(() => expect(button("Use board width")).toBeTruthy());
    const choice = must(button("Use board width"));
    choice.focus();
    const next = outside ? canvas() : numeric;
    if (outside) next.focus();
    expect(document.hasFocus()).toBe(true);
    expect(document.activeElement).toBe(outside ? next : choice);
    const writes = net.log.length;
    await click(choice);
    expect(choice.isConnected).toBe(false);
    expect(field()).toBe(numeric);
    expect(numeric.value).toBe("160");
    expect(net.log).toHaveLength(writes);
    expect(asha.get(id)?.value).toMatchObject({ w: 160 });
    expect(document.activeElement).toBe(next);
  });

  it.each([true, false])("deliberately clears an empty Inspect label only after a press (teammate edit: %s)", async teammateEdited => {
    mocks.settings = { labsReviewRound: true };
    const asha = await teammate();
    await twoFrames(asha);
    const id = "asha1:3";
    await asha.update(id, rect({ kind: "sticky", x: 30, y: 30, parent: { id: "asha1:1", pos: "V" } }));
    const relabel = async (text: string) => {
      const frame = must(asha.get(id));
      await act(async () => { await asha.update(id, { ...frame.value, text }, { ifSeq: frame.seq }); });
    };
    await relabel("Original sticky label");
    await mount(teamScope("member"));
    await click(await reachButton("Layers"));
    const row = () => [...host.querySelectorAll<HTMLButtonElement>(".layers button")].find(b => b.querySelector(".layer-name")?.textContent === "Sticky note: Original sticky label");
    await waitFor(() => expect(row()).toBeTruthy());
    await click(must(row()));
    await click(await reachButton("Inspect"));
    const editor = () => host.querySelector<HTMLTextAreaElement>('.review textarea[aria-label="Text"]');
    await waitFor(() => expect(editor()?.value).toBe("Original sticky label"));
    const field = must(editor());
    field.focus();
    await act(() => { field.value = ""; field.dispatchEvent(new Event("input", { bubbles: true })); });

    const previous = teammateEdited ? "Teammate revised label" : "Original sticky label";
    if (teammateEdited) await relabel(previous);
    const confirm = teammateEdited ? "Apply my text" : "Clear label";
    const beforeApply = net.log.length;
    await act(() => field.blur());
    expect(net.log).toHaveLength(beforeApply);
    expect(asha.get(id)?.value.text).toBe(previous);
    await waitFor(() => expect(button(confirm)).toBeTruthy());
    expect(field.value).toBe("");
    await click(button(confirm));
    await waitFor(() => expect(asha.get(id)?.value).toMatchObject({ kind: "sticky", text: "" }));
    expect(net.log).toHaveLength(beforeApply + 1);
    await click(button("Undo"));
    await waitFor(() => expect(asha.get(id)?.value.text).toBe(previous));
  });

  it("still treats clearing a standalone text shape in Inspect as cancel", async () => {
    mocks.settings = { labsReviewRound: true };
    const asha = await teammate();
    await twoFrames(asha);
    const id = "asha1:3";
    await asha.update(id, rect({ kind: "text", text: "Standalone wording", x: 30, y: 30,
      fill: "none", stroke: "none", parent: { id: "asha1:1", pos: "V" } }));
    await mount(teamScope("member"));
    await click(await reachButton("Layers"));
    const row = () => layerRow("Text: Standalone wording");
    await waitFor(() => expect(row()).toBeTruthy());
    await click(row());
    await click(await reachButton("Inspect"));
    const editor = () => host.querySelector<HTMLTextAreaElement>('.review textarea[aria-label="Text"]');
    await waitFor(() => expect(editor()?.value).toBe("Standalone wording"));
    const field = must(editor());
    const before = net.log.length;
    field.focus();
    await act(() => {
      field.value = "";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.blur();
    });
    expect(button("Clear label")).toBeNull();
    expect(field.value).toBe("Standalone wording");
    expect(asha.get(id)?.value).toMatchObject({ kind: "text", text: "Standalone wording" });
    expect(net.log).toHaveLength(before);
  });

  it("keeps an unsent Inspect comment copyable when a teammate deletes its shape", async () => {
    mocks.settings = { labsReviewRound: true };
    const asha = await teammate();
    await twoFrames(asha);
    const id = "asha1:3", frame = "asha1:1";
    await asha.update(id, rect({ kind: "rect", x: 30, y: 30, parent: { id: frame, pos: "V" } }));
    const notes = await notesOf();
    await mount(teamScope("member"));
    await click(await reachButton("Layers"));
    const row = () => [...host.querySelectorAll<HTMLButtonElement>(".layers button")].find(b => b.querySelector(".layer-name")?.textContent === "Rectangle");
    await waitFor(() => expect(row()).toBeTruthy());
    await click(must(row()));
    await click(await reachButton("Inspect"));
    const composer = () => field("Comment on this rectangle");
    await waitFor(() => expect(composer()).toBeTruthy());
    const draft = "  Keep this exact review\nfor a removed shape.  ";
    await act(() => {
      const form = must(composer());
      form.value = draft;
      form.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(composer()?.value).toBe(draft);
    const disclosure = () => [...host.querySelectorAll("summary")].find(el => el.textContent === "Private comment drafts for removed shapes");
    expect(disclosure()).toBeUndefined();
    const boardWrites = net.log.length;
    await act(async () => { await asha.remove(id); });
    await waitFor(() => expect(composer()).toBeNull());
    expect(disclosure()).toBeTruthy();
    await click(must(disclosure()));
    const copy = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Private comment draft for a removed shape, from Frame 1"]');
    expect(copy()?.value).toBe(draft);
    expect(copy()?.readOnly).toBe(true);
    expect(asha.get(id)).toBeUndefined();
    expect(notes.entries()).toEqual([]);
    expect(net.log).toHaveLength(boardWrites + 1);
    await act(async () => { await asha.update("asha1:4", rect({ kind: "rect", x: 30, y: 30, parent: { id: frame, pos: "V" } })); });
    await waitFor(() => expect(row()).toBeTruthy());
    await click(must(row()));
    await waitFor(() => expect(composer()?.value).toBe(""));
    expect(copy()?.value).toBe(draft);
    expect(asha.get(id)).toBeUndefined();
    expect(notes.entries()).toEqual([]);
    expect(net.log).toHaveLength(boardWrites + 2);
  });

  it("keeps an unsent Inspect comment copyable when a teammate moves its shape to another frame", async () => {
    mocks.settings = { labsReviewRound: true };
    const asha = await teammate();
    await twoFrames(asha);
    const id = "asha1:3", first = "asha1:1", second = "asha1:2";
    const placed = rect({ kind: "rect", x: 30, y: 30, parent: { id: first, pos: "V" } });
    await asha.update(id, placed);
    const notes = await notesOf();
    await mount(teamScope("member"));
    await click(await reachButton("Layers"));
    const row = () => [...host.querySelectorAll<HTMLButtonElement>(".layers button")].find(b => b.querySelector(".layer-name")?.textContent === "Rectangle");
    await waitFor(() => expect(row()).toBeTruthy());
    await click(must(row()));
    await click(await reachButton("Inspect"));
    const composer = () => field("Comment on this rectangle");
    await waitFor(() => expect(composer()).toBeTruthy());
    const draft = "  Private review on the first frame\nexactly  ";
    await act(() => {
      const form = must(composer());
      form.value = draft;
      form.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const move = async (to: typeof first | typeof second) => {
      const current = must(asha.get(id));
      await act(async () => { await asha.update(id, { ...placed, parent: { id: to, pos: "V" } }, { ifSeq: current.seq }); });
    };
    const boardWrites = net.log.length;
    await move(second);
    await waitFor(() => expect(composer()?.value).toBe(""));
    const summary = () => [...host.querySelectorAll("summary")].find(el => el.textContent === "Private comment drafts from another frame");
    expect(summary()).toBeTruthy();
    await click(must(summary()));
    const copy = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Private comment draft from Frame 1"]');
    expect(copy?.value).toBe(draft);
    expect(copy?.readOnly).toBe(true);
    expect(composer()?.value).toBe("");
    expect(notes.entries()).toEqual([]);
    await move(first);
    await waitFor(() => expect(composer()?.value).toBe(draft));
    expect(summary()).toBeUndefined();
    expect(notes.entries()).toEqual([]);
    expect(net.log).toHaveLength(boardWrites + 2);
  });

  it("does not post an Inspect draft to its old frame when a teammate moves the shape during submit", async () => {
    mocks.settings = { labsReviewRound: true };
    const asha = await teammate();
    await twoFrames(asha);
    const shape = "asha1:3", first = "asha1:1", second = "asha1:2";
    const original = rect({ x: 30, y: 30, parent: { id: first, pos: "V" } });
    await asha.update(shape, original);
    const notes = await notesOf();
    const open = net.driver;
    let whenMoved: (() => void) | undefined, raced = 0;
    vi.spyOn(net, "driver").mockImplementation(ctx => {
      const driver = open(ctx);
      if (ctx.room !== "canvas" || ctx.scope.self?.id !== "usr_me") return driver;
      return { ...driver, listen(next) {
        return driver.listen(event => {
          next(event);
          if (event.k !== "ops" || !event.ops.some(op => op.op === "set" && op.id === shape) || !whenMoved) return;
          const submit = whenMoved;
          whenMoved = undefined;
          raced++;
          submit();
        });
      } };
    });
    await mount(teamScope("member"));
    await click(await reachButton("Layers"));
    const row = () => [...host.querySelectorAll<HTMLButtonElement>(".layers button")].find(b => b.querySelector(".layer-name")?.textContent === "Rectangle");
    await waitFor(() => expect(row()).toBeTruthy());
    await click(must(row()));
    await click(await reachButton("Inspect"));
    const editor = () => field("Comment on this rectangle");
    await waitFor(() => expect(editor()).not.toBeNull());
    const oldEditor = must(editor());
    const draft = "  Private review for the original frame\nexactly  ";
    const enter = (field: HTMLTextAreaElement) => {
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    };
    await act(() => { oldEditor.value = draft; oldEditor.dispatchEvent(new Event("input", { bubbles: true })); });
    const before = net.room(FEEDBACK_ROOM).log.length;
    whenMoved = () => enter(oldEditor);
    const last = must(asha.get(shape));
    await act(async () => { await asha.update(shape, { ...original, parent: { id: second, pos: "V" } }, { ifSeq: last.seq }); });
    expect(raced).toBe(1);
    await waitFor(() => expect(editor()?.value).toBe(""));
    expect(notes.entries(), "a submit delivered before repaint must not post against the old frame").toEqual([]);
    expect(net.room(FEEDBACK_ROOM).log).toHaveLength(before);
    expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Private comment draft from Frame 1"]')?.value).toBe(draft);

    const fresh = must(editor());
    await act(() => {
      fresh.value = "A fresh comment for the current frame";
      fresh.dispatchEvent(new Event("input", { bubbles: true }));
      enter(fresh);
    });
    await waitFor(() => expect(notes.entries()).toHaveLength(1));
    expect(notes.entries()[0]?.value).toMatchObject({ frame: second, shape, text: "A fresh comment for the current frame" });
    expect(net.room(FEEDBACK_ROOM).log).toHaveLength(before + 1);
    expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Private comment draft from Frame 1"]')?.value).toBe(draft);
  });

  it("keeps a submitted Inspect width when a teammate wins the in-flight write", async () => {
    const asha = await teammate();
    const id = "asha1:1";
    const shape = rect();
    await asha.update(id, shape);
    let release!: () => void, writes = 0;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const open = net.driver;
    vi.spyOn(net, "driver").mockImplementation(ctx => {
      const driver = open(ctx);
      return { ...driver, send: async ops => {
        if (ctx.scope.self?.id === "usr_me" && ops.some(op => op.op === "set" && op.id === id && (op.value as Shape).w === 240)) {
          writes++;
          await gate;
        }
        return driver.send(ops);
      } };
    });
    mocks.settings = { labsReviewRound: true };
    await mount(teamScope("member"));
    await pointer("pointerdown", 50, 50);
    await pointer("pointerup", 50, 50);
    await click(await reachButton("Inspect"));
    const width = () => host.querySelector<HTMLInputElement>('.review input[aria-label="Width in pixels"]');
    await waitFor(() => expect(width()?.value).toBe("100"));
    const edit = must(width());
    const enter = () => edit.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true, bubbles: true }));
    try {
      edit.focus();
      await act(() => {
        edit.value = "240";
        edit.dispatchEvent(new Event("input", { bubbles: true }));
        enter();
      });
      await waitFor(() => expect(writes).toBe(1));
      await act(() => { enter(); });
      expect(writes).toBe(1);
      expect(asha.get(id)?.value).toMatchObject({ w: 100 });
      await act(async () => { await asha.update(id, { ...shape, w: 180 }); });
      await act(() => release());
      await waitFor(() => expect(host.querySelector(".toast-wrap")?.textContent).toContain("Their change was kept."));
      expect(width()?.value).toBe("240");
      expect(host.textContent).toContain("Width changed on the board to 180px");
      await act(() => { enter(); edit.blur(); });
      expect(writes).toBe(1);
      expect(asha.get(id)?.value).toMatchObject({ w: 180 });
      await click(button("Apply my width"));
      await waitFor(() => expect(asha.get(id)?.value).toMatchObject({ w: 240 }));
      expect(writes).toBe(2);
    } finally { release(); }
  });


  it("keeps a submitted Inspect label when a teammate wins the in-flight write", async () => {
    const asha = await teammate();
    const id = "asha1:1";
    const shape = { ...rect(), text: "Original agenda" };
    await asha.update(id, shape);
    let release!: () => void, releaseRetry!: () => void, writes = 0;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const retryGate = new Promise<void>(resolve => { releaseRetry = resolve; });
    const open = net.driver;
    vi.spyOn(net, "driver").mockImplementation(ctx => {
      const driver = open(ctx);
      return { ...driver, send: async ops => {
        if (ctx.scope.self?.id === "usr_me" && ops.some(op => op.op === "set" && op.id === id)) {
          writes++;
          if (writes === 1) await gate;
          if (writes === 2) await retryGate;
        }
        return driver.send(ops);
      } };
    });
    mocks.settings = { labsReviewRound: true };
    await mount(teamScope("member"));
    await pointer("pointerdown", 50, 50);
    await pointer("pointerup", 50, 50);
    await click(await reachButton("Inspect"));
    const label = () => host.querySelector<HTMLTextAreaElement>('.review textarea[aria-label="Text"]');
    await waitFor(() => expect(label()?.value).toBe("Original agenda"));
    const edit = must(label());
    try {
      await act(() => {
        edit.focus();
        edit.value = "Draft agenda";
        edit.dispatchEvent(new Event("input", { bubbles: true }));
        edit.blur();
      });
      await waitFor(() => expect(writes).toBe(1));
      expect(asha.get(id)?.value).toMatchObject({ text: "Original agenda" });
      await act(async () => { await asha.update(id, { ...shape, text: "Teammate agenda" }); });
      await act(() => release());
      await waitFor(() => expect(host.querySelector(".toast-wrap")?.textContent).toContain("Their change was kept."));
      expect(label()?.value, "the submitted label must survive the shared conflict").toBe("Draft agenda");
      expect(host.textContent).toContain("Board text changed. Your edit was kept.");
      await act(() => { edit.focus(); edit.blur(); });
      expect(writes).toBe(1);
      expect(asha.get(id)?.value).toMatchObject({ text: "Teammate agenda" });
      await click(button("Apply my text"));
      await waitFor(() => expect(writes).toBe(2));
      expect(host.textContent).toContain("Waiting to confirm this text edit");
      await act(() => {
        edit.focus();
        edit.value = "Newer private agenda";
        edit.dispatchEvent(new Event("input", { bubbles: true }));
        edit.blur();
      });
      await act(() => releaseRetry());
      await waitFor(() => expect(asha.get(id)?.value).toMatchObject({ text: "Draft agenda" }));
      await waitFor(() => expect(host.textContent).not.toContain("Waiting to confirm this text edit"));
      expect(label()?.value).toBe("Newer private agenda");
      expect(writes).toBe(2);
    } finally { release(); releaseRetry(); }
  });
  it("places a Canvas review version without posting a receipt to a thread a teammate removed", async () => {
    mocks.settings = { labsReviewRound: true };
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const frame = "asha1:1", removed = noteId("t"), retained = noteId("t");
    await notes.update(removed, newThread(frame, ASHA, "Review spacing", 1));
    await notes.update(retained, newThread(frame, ASHA, "Review heading", 2));
    const ask = vi.fn(async () => ({ text: JSON.stringify({
      summary: "Reviewed frame layout",
      shapes: [{ kind: "rect", x: 0, y: 0, w: 100, h: 60 }],
      answers: [{ comment: "c1", done: true, note: "Spacing adjusted" }, { comment: "c2", done: true, note: "Heading revised" }],
    }) }));
    mocks.call = ask; // Scripted proposal only; no Agent is run.
    await mount(teamScope("member"));
    await pickFrame(1);
    await click(await reachButton("Inspect"));
    await waitFor(() => expect(button("Draft next version")?.disabled).toBe(false));
    await click(button("Draft next version"));
    const place = () => [...host.querySelectorAll<HTMLButtonElement>(".review button")].find(b => b.textContent?.startsWith("Place beside"));
    await waitFor(() => expect(place()?.disabled).toBe(false));
    expect(ask).toHaveBeenCalledTimes(1);
    const history = net.room(VERSIONS_ROOM);
    const comments = net.room(FEEDBACK_ROOM);
    const before = [net.log.length, history.log.length, comments.log.length];
    history.pause();
    try {
      await click(must(place()));
      await waitFor(() => expect(history.waiting).toBe(1));
      expect(asha.entries().filter(e => e.value.kind === "frame")).toHaveLength(3);
      await act(async () => { await notes.remove(removed); });
      await waitFor(() => expect(host.querySelector(".review")?.textContent).not.toContain("Review spacing"));
      expect(history.log).toHaveLength(must(before[1]));
      expect(comments.log).toHaveLength(must(before[2]) + 1);
    } finally { await act(() => history.resume()); }
    await waitFor(() => expect(notes.entries().some(e => e.value.kind === "reply" && e.value.thread === retained)).toBe(true));
    expect(notes.entries().filter(e => e.value.kind === "reply").map(e => e.value)).toEqual([
      expect.objectContaining({ thread: retained, text: expect.stringContaining("Heading revised") }),
    ]);
    expect(comments.log).toHaveLength(must(before[2]) + 2);
    expect(history.log).toHaveLength(must(before[1]) + 1);
    expect(net.log).toHaveLength(must(before[0]) + 2); // One frame and the single proposed shape.
    await waitFor(() => expect(host.textContent).toContain("Skipped 1 comment receipt because the original feedback was no longer available."));
    expect(asha.entries().filter(e => e.value.kind === "frame")).toHaveLength(3);
  });

  it("recovers the exact version history in Inspect without placing or sharing anything", async () => {
    mocks.settings = { labsReviewRound: true };
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await notes.update(noteId("t"), newThread("asha1:2", ASHA, "Review this latest frame", 1), { ifSeq: 0 });
    const peer = fakeCollab(teamScope("member", ASHA), net);
    const lineage = await peer.collab.room<Version, never>(VERSIONS_ROOM, { validate: validVersion });
    opened.push(lineage);
    await lineage.update("v:aaaaaaaaaaaa", {
      kind: "version", frame: "asha1:2", of: "asha1:1", by: ASHA, at: 1,
      summary: "Teammate's saved second round", answered: [], from: [],
    }, { ifSeq: 0 });
    const writes = () => [net.log.length, net.room(VERSIONS_ROOM).log.length, net.room(FEEDBACK_ROOM).log.length];
    const before = writes();
    const client = fakeCollab(teamScope("member"), net);
    const original = client.collab.room.bind(client.collab);
    let reads = 0;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    client.collab.room = (async (name, options) => {
      if (name === VERSIONS_ROOM) {
        if (++reads === 1) throw new Error("Fixture version history unavailable.");
        await held;
      }
      return original(name, options);
    }) as MiniCollab["room"];
    mocks.collab = client.collab;
    await act(() => render(<App />, host));
    await waitFor(() => expect(canvas().getAttribute("aria-label")).toContain("2 shapes"));
    await pointer("pointerdown", 600, 230);
    await pointer("pointerup", 600, 230);
    await click(await reachButton("Inspect"));
    await waitFor(() => expect(button("Draft next version")).toBeTruthy());
    try {
      expect(reads).toBe(1);
      const retry = button("Retry opening version history");
      expect(retry, "Inspect must offer an explicit recovery when the exact version room cannot open").toBeTruthy();
      expect(host.textContent).toContain("Fixture version history unavailable.");
      expect(button("Draft next version")?.disabled).toBe(true);
      expect(host.querySelector(".review-chain")).toBeNull();
      await click(button("Close inspect"));
      await click(await reachButton("Inspect"));
      expect(reads).toBe(1);

      const retryAgain = must(button("Retry opening version history"), "reopened version history retry");
      retryAgain.focus();
      await act(() => { retryAgain.click(); retryAgain.click(); });
      expect(reads).toBe(2);
      expect(document.activeElement?.textContent).toBe("Next version");
      expect(button("Draft next version")?.disabled).toBe(true);
      expect(writes()).toEqual(before);
      await act(async () => { release(); await held; });
      await waitFor(() => expect([...host.querySelectorAll(".review-round")].map(el => el.textContent)).toEqual(["v1", "v2"]));
      expect(host.querySelector('.review-round[aria-current="true"]')?.textContent).toBe("v2");
      expect(button("Draft next version")?.disabled).toBe(false);
      expect(button("Retry opening version history")).toBeNull();
      expect(writes()).toEqual(before);
    } finally { release(); }
  });

  it("recovers the exact shared Comments room after an initial read failure", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, "Keep the earlier teammate feedback", 1), { ifSeq: 0 });
    const client = fakeCollab(teamScope("member"), net);
    const open = client.collab.room.bind(client.collab);
    let commentReads = 0;
    let resolve = () => {};
    const paused = new Promise<void>(ok => { resolve = ok; });
    client.collab.room = (async (name, opts) => {
      if (name === FEEDBACK_ROOM) {
        if (++commentReads === 1) throw new Error("Fixture comment room read failed");
        await paused;
      }
      return open(name, opts);
    }) as MiniCollab["room"];
    mocks.collab = client.collab;
    await act(() => { render(<App />, host); });
    await waitFor(() => expect(button("Comments")).toBeTruthy());
    await click(button("Comments"));
    await waitFor(() => expect(host.querySelector(".feedback")?.textContent).toContain("Fixture comment room read failed"));
    expect(commentReads).toBe(1);
    expect(shownThreads()).toHaveLength(0);
    const commentWrites = net.room(FEEDBACK_ROOM).log.length;

    await click(button("Close comments"));
    await click(button("Comments"));
    expect(commentReads).toBe(1);
    const retry = button("Retry opening comments");
    expect(retry, "comments need a deliberate read-only recovery after the initial failure").toBeTruthy();
    retry?.focus();
    await act(() => { retry?.click(); retry?.click(); });
    expect(commentReads).toBe(2);
    expect(document.activeElement).toBe(host.querySelector(".feedback .chat-title"));
    expect(shownThreads()).toHaveLength(0);
    expect(host.querySelector(".feedback")?.textContent).not.toContain("Fixture comment room read failed");

    await act(() => { resolve(); });
    await waitFor(() => expect(shownThreads()[0]?.textContent).toContain("Keep the earlier teammate feedback"));
    expect(shownThreads()).toHaveLength(1);
    expect(button("Retry opening comments")).toBeNull();
    expect(net.room(FEEDBACK_ROOM).log).toHaveLength(commentWrites);
  });

  it("lets Canvas Inspect retry the exact failed pinned-comments read without opening another panel", async () => {
    mocks.settings = { labsReviewRound: true };
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, "Keep this pinned review", 1, "asha1:1"), { ifSeq: 0 });
    const client = fakeCollab(teamScope("member"), net);
    const open = client.collab.room.bind(client.collab);
    let commentReads = 0;
    let release = () => {};
    const held = new Promise<void>(done => { release = done; });
    client.collab.room = (async (name, opts) => {
      if (name === FEEDBACK_ROOM) {
        if (++commentReads === 1) throw new Error("Fixture comment room read failed");
        await held;
      }
      return open(name, opts);
    }) as MiniCollab["room"];
    mocks.collab = client.collab;
    const writes = net.room(FEEDBACK_ROOM).log.length;
    const shapes = net.log.length;
    const inspect = () => host.querySelector<HTMLElement>(".review");
    const inspectButton = () => reachButton("Inspect");
    const retry = () => [...(inspect()?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === "Retry opening comments");
    try {
      await act(() => render(<App />, host));
      await waitFor(async () => expect(await moreOffers("Inspect", host)).toBe(true));
      await pickFrame(1);
      await click(await inspectButton());
      await waitFor(() => expect(inspect()?.textContent).toContain("Fixture comment room read failed"));
      expect(commentReads).toBe(1);
      expect(inspect()?.textContent).not.toContain("Keep this pinned review");
      const stale = retry();
      expect(stale, "the source error should be retryable from this Inspect panel").toBeTruthy();
      const close = must(button("Close inspect"));
      await act(() => { close.click(); stale?.click(); });
      expect(commentReads).toBe(1);

      await click(await inspectButton());
      const current = must(retry(), "current comments retry");
      current.focus();
      await act(() => { current.click(); current.click(); });
      expect(commentReads).toBe(2);
      expect(document.activeElement?.textContent).toBe("Comments here");
      expect(inspect()?.textContent).toContain("Loading comments");
      await act(async () => { release(); await held; });
      await waitFor(() => expect(inspect()?.textContent).toContain("Keep this pinned review"));
      expect(retry()).toBeUndefined();
      expect(host.querySelector(".feedback")).toBeNull();
      expect(net.room(FEEDBACK_ROOM).log).toHaveLength(writes);
      expect(net.log).toHaveLength(shapes);
    } finally { release(); }
  });


  it.each(["Workshop", "Comments"] as const)("keeps an unfinished Workshop title on the %s toolbar route", async destination => {
    const peer = fakeCollab(teamScope("member", ASHA), net);
    const workshop = await peer.collab.room<WorkshopEntry, never>(WORKSHOP_ROOM, { validate: validEntry });
    opened.push(workshop);
    await mount(teamScope("member"));
    await click(await reachButton("Workshop"));
    const panel = () => host.querySelector("aside.workshop");
    const title = () => panel()?.querySelector<HTMLInputElement>(".wk-form input");
    await waitFor(() => expect(title()).toBeTruthy());
    const draft = "  Unfinished private workshop planning  ";
    await act(() => {
      const editor = must(title());
      editor.value = draft;
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const writes = [net.log.length, net.room(WORKSHOP_ROOM).log.length];
    await click(await reachButton(destination));
    if (!panel()) { // Recover the old behavior's actual loss, not merely the missing warning.
      await click(await reachButton("Workshop"));
      await waitFor(() => expect(title()).toBeTruthy());
    }
    expect(title()?.value, "a toolbar action must not silently discard the title").toBe(draft);
    expect(host.querySelector(".feedback")).toBeNull();
    const discard = () => button("Discard title and close");
    await waitFor(() => expect(discard()).toBeTruthy());
    await click(button("Keep workshop open"));
    expect(title()?.value).toBe(draft);
    expect(discard()).toBeNull();
    await click(await reachButton(destination));
    await click(discard());
    await waitFor(() => expect(panel()).toBeNull());
    await waitFor(() => expect(!!host.querySelector(".feedback")).toBe(destination === "Comments"));
    await click(await reachButton("Workshop"));
    await waitFor(() => expect(title()?.value).toBe(""));
    await click(await reachButton("Workshop")); // No draft: closes normally without a confirmation.
    expect(panel()).toBeNull();
    expect(discard()).toBeNull();
    expect(workshop.entries()).toEqual([]);
    expect([net.log.length, net.room(WORKSHOP_ROOM).log.length]).toEqual(writes);
  });
  it.each(["title", "outside"] as const)("keeps a private title copyable when a teammate starts first, without stealing %s focus", async ownership => {
    const peer = fakeCollab(teamScope("member", ASHA), net);
    const workshop = await peer.collab.room<WorkshopEntry, never>(WORKSHOP_ROOM, { validate: validEntry });
    opened.push(workshop);
    await mount(teamScope("member"));
    await click(await reachButton("Workshop"));
    const panel = () => host.querySelector("aside.workshop");
    const title = () => panel()?.querySelector<HTMLInputElement>(".wk-form input");
    const privateTitle = () => panel()?.querySelector<HTMLTextAreaElement>('[aria-label="Unsent workshop title"]');
    await waitFor(() => expect(title()).toBeTruthy());
    const draft = "  My proposed difficult decision  ";
    await act(() => {
      const editor = must(title());
      editor.focus();
      editor.value = draft;
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      editor.setSelectionRange(3, 17, "backward");
      if (ownership === "outside") canvas().focus();
    });
    const relay = net.room(WORKSHOP_ROOM), writes = relay.log.length;
    const other = newSession("sharedstart1", "Teammate's workshop", ASHA, 1);
    await act(async () => { await workshop.update(sessionId(ASHA.id), other, { ifSeq: 0 }); });
    await waitFor(() => expect(panel()?.querySelector("h2")?.textContent).toBe(other.title));
    expect(title()).toBeNull();
    expect(privateTitle()?.value).toBe(draft);
    expect(privateTitle()?.readOnly).toBe(true);
    expect(document.activeElement).toBe(ownership === "title" ? privateTitle() : canvas());
    if (ownership === "title") {
      const copy = must(privateTitle());
      expect([copy.selectionStart, copy.selectionEnd, copy.selectionDirection]).toEqual([3, 17, "backward"]);
    }
    expect(button("Start workshop")).toBeNull();

    await click(button("Close workshop"));
    await waitFor(() => expect(button("Discard title and close")).toBeTruthy());
    await click(button("Keep workshop open"));
    expect(privateTitle()?.value).toBe(draft);
    await click(button("Close workshop"));
    await click(button("Discard title and close"));
    expect(panel()).toBeNull();
    await click(await reachButton("Workshop"));
    await waitFor(() => expect(panel()?.querySelector("h2")?.textContent).toBe(other.title));
    expect(privateTitle()).toBeNull();
    expect(relay.log).toHaveLength(writes + 1); // Only the teammate started a workshop.
    expect(workshop.entries().map(row => row.value)).toEqual([other]);
  });

  it("reopens the same shared Workshop after a temporary room read failure", async () => {
    const author = fakeCollab(teamScope("member", ASHA), net);
    const room = await author.collab.room<WorkshopEntry, never>(WORKSHOP_ROOM, { validate: validEntry });
    opened.push(room);
    await room.update(sessionId(ASHA.id), newSession("archiveboard", "Asha's existing workshop", ASHA, 1));
    const client = fakeCollab(teamScope("member"), net);
    const open = client.collab.room.bind(client.collab);
    let reads = 0;
    let release = () => {};
    const held = new Promise<void>(done => { release = done; });
    client.collab.room = (async (name, opts) => {
      if (name === WORKSHOP_ROOM) {
        if (++reads === 1) throw new Error("Fixture Workshop connection unavailable");
        await held;
      }
      return open(name, opts);
    }) as MiniCollab["room"];
    mocks.collab = client.collab;
    const panel = () => host.querySelector("aside.workshop");
    const retry = () => button("Retry opening workshop");
    try {
      await act(() => { render(<App />, host); });
      await waitFor(async () => expect(await moreOffers("Workshop", host)).toBe(true));
      await click(await reachButton("Workshop"));
      await waitFor(() => expect(panel()?.textContent).toContain("Fixture Workshop connection unavailable"));
      expect(reads).toBe(1);
      expect(panel()?.textContent).not.toContain("Asha's existing workshop");
      const writes = [net.log.length, net.room(WORKSHOP_ROOM).log.length];
      expect(retry(), "a temporary Workshop read failure needs an explicit retry").toBeTruthy();
      const old = must(retry(), "retry opening Workshop");
      const close = must(button("Close workshop"), "close Workshop");
      await act(() => { close.click(); old.click(); });
      expect(panel()).toBeNull();
      expect(reads).toBe(1);

      await click(await reachButton("Workshop"));
      await waitFor(() => expect(retry()).toBeTruthy());
      const current = must(retry(), "current Workshop retry");
      await act(() => { current.click(); current.click(); });
      expect(reads).toBe(2);
      expect(panel()?.textContent).toContain("Opening the workshop");
      expect(panel()?.textContent).not.toContain("Fixture Workshop connection unavailable");
      expect(panel()?.textContent).not.toContain("Asha's existing workshop");
      await act(async () => { release(); await held; });
      await waitFor(() => expect(panel()?.textContent).toContain("Asha's existing workshop"));
      expect(retry()).toBeNull();
      expect([net.log.length, net.room(WORKSHOP_ROOM).log.length]).toEqual(writes);
    } finally { release(); }
  });

  it.each(["viewer", "member"] as const)("gives the %s an accurate empty Canvas Comments hint", async (role) => {
    await mount(teamScope(role));
    const before = [net.log.length, net.room(FEEDBACK_ROOM).log.length];
    await click(await reachButton("Comments"));
    await waitFor(() => expect(host.textContent).toContain("No comments yet"));
    expect(host.textContent).toContain(role === "viewer" ? "Comments on this board appear here." : "Select a frame on the board to comment on it.");
    if (role === "viewer") {
      expect(host.textContent).toContain("You can read these comments but not add to them");
      expect(host.textContent).not.toContain("Select a frame on the board to comment on it.");
    }
    expect([net.log.length, net.room(FEEDBACK_ROOM).log.length]).toEqual(before);
  });

  it("does not call an offline Canvas comment list empty", async () => {
    await mount(teamScope("member"));
    await click(button("Comments"));
    await waitFor(() => expect(host.textContent).toContain("No comments yet"));
    const relay = net.room(FEEDBACK_ROOM);
    const before = relay.log.length;
    await act(() => relay.status("offline"));
    expect(host.textContent).toContain("Comments may be out of date.");
    expect(host.textContent).not.toContain("No comments yet");
    await act(() => relay.status("live"));
    expect(host.textContent).toContain("No comments yet");
    expect(relay.log).toHaveLength(before);
  });

  it("labels cached resolved Canvas comments rather than claiming all are resolved offline", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const tid = noteId("t");
    await notes.update(tid, { ...newThread("asha1:1", ASHA, "Review font size", 1), ...resolution(ASHA, 2) }, { ifSeq: 0 });
    await mount(teamScope("member"));
    await click(button("Comments"));
    await waitFor(() => expect(host.textContent).toContain("Every thread is resolved"));
    const relay = net.room(FEEDBACK_ROOM);
    const before = relay.log.length;
    await act(() => relay.status("offline"));
    expect(host.textContent).toContain("Saved on this device: 0 open, 1 resolved.");
    expect(host.textContent).not.toContain("Every thread is resolved");
    expect(shownThreads()[0]?.textContent).toContain("Review font size");
    await act(() => relay.status("live"));
    expect(host.textContent).toContain("Every thread is resolved");
    expect(host.textContent).not.toContain("Saved on this device:");
    expect(relay.log).toHaveLength(before);
  });

  it("does not submit a new thread resolution while offline", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const tid = noteId("t");
    await notes.update(tid, newThread("asha1:1", ASHA, "Review font size", 1), { ifSeq: 0 });
    await mount(teamScope("member"));
    await tick(40);
    await click(need(pins()[0], "feedback pin"));
    const relay = net.room(FEEDBACK_ROOM);
    const before = relay.log.length;
    await act(() => relay.status("offline"));
    expect(host.textContent).toContain("You are offline. Comments may be out of date.");
    expect(host.textContent).toContain("Saved on this device: 1 open, 0 resolved.");
    expect(shownThreads()[0]?.textContent).toContain("Review font size");
    expect(button("Resolve")?.disabled).toBe(true);
    await click(button("Resolve"));
    expect(relay.log.length).toBe(before);
    expect(notes.get(tid)?.value).toMatchObject({ resolved: null });
    await act(() => relay.status("live"));
    expect(host.textContent).not.toContain("Comments may be out of date");
    expect(shownThreads()[0]?.textContent).toContain("Review font size");
  });

  it("keeps a reply draft copyable without attempting to send after a teammate fills the comments room", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const thread = noteId("t");
    await notes.update(thread, newThread("asha1:1", ASHA, "Review the heading", 1));
    const local = fakeKv();
    mocks.kv = local;
    await mount(teamScope("member"));
    await waitFor(() => expect(pins()[0]).toBeTruthy());
    await click(must(pins()[0]));
    await openReply();
    await waitFor(() => expect(field("Reply to Asha")?.readOnly).toBe(false));
    const draft = "  Keep these private review words\nexactly  ";
    const reply = must(field("Reply to Asha"));
    await act(() => { reply.value = draft; reply.dispatchEvent(new Event("input", { bubbles: true })); });
    await waitFor(() => expect([...local.store.values()]).toContainEqual({ text: draft }));
    const oldSend = must(reply.closest("form")?.querySelector<HTMLButtonElement>('button[type="submit"]'));
    const filler = Array.from({ length: COLLAB_LIMITS.roomEntries - 1 }, () => noteId("t"));
    await act(async () => {
      for (const [i, id] of filler.entries()) await notes.update(id, newThread("asha1:2", ASHA, `Another frame’s feedback ${i}`, i + 2));
    });
    await waitFor(() => expect(host.textContent).toContain("nothing new can be added."));
    const writes = net.room(FEEDBACK_ROOM).log.length;
    expect(field("Reply to Asha")).toBeNull();
    const recovery = () => [...host.querySelectorAll<HTMLTextAreaElement>(".feedback textarea")]
      .find(box => box.labels?.[0]?.textContent === "Saved reply to Asha");
    await waitFor(() => expect(recovery()?.value).toBe(draft));
    expect(recovery()?.readOnly).toBe(true);
    await act(() => oldSend.click());
    expect([...local.store.values()]).toContainEqual({ text: draft });
    expect(net.room(FEEDBACK_ROOM).log).toHaveLength(writes);

    await act(async () => { await notes.remove(must(filler.at(-1))); });
    await waitFor(() => expect(field("Reply to Asha")?.readOnly).toBe(false));
    const resumed = must(field("Reply to Asha"));
    expect(resumed.value).toBe(draft);
    await click(must(resumed.closest("form")?.querySelector('button[type="submit"]')));
    await waitFor(() => expect(notes.entries().filter(e => e.value.kind === "reply").map(e => e.value))
      .toEqual([expect.objectContaining({ thread, text: draft.trim() })]));
    expect(net.room(FEEDBACK_ROOM).log).toHaveLength(writes + 2);
  });

  it("does not offer replies until a shared thread reopen is confirmed", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const tid = noteId("t");
    await notes.update(tid, { ...newThread("asha1:1", ASHA, "Check the heading", 1), ...resolution(ASHA, 2) });
    mocks.kv = fakeKv();
    await mount(teamScope("member"));
    await pickFrame(1);
    await click(button("Comments"));
    await waitFor(() => expect(button("Reopen")).toBeTruthy());
    const feedback = net.room(FEEDBACK_ROOM);
    const beforeReopen = feedback.log.length;
    feedback.pause();
    try {
      await click(button("Reopen"));
      await waitFor(() => expect(host.textContent).toContain("Waiting for Canvas to confirm this thread."));
      expect(notes.get(tid)?.value).toMatchObject({ resolved: expect.anything() });
      expect(button("Reply")?.disabled).toBe(true);
      await click(button("Reply"));
      expect(field("Reply to Asha")).toBeNull();
      expect(feedback.log).toHaveLength(beforeReopen);
    } finally { feedback.resume(); }
    await waitFor(() => expect(button("Reply")?.disabled).toBe(false));
    await click(button("Reply"));
    await waitFor(() => expect(field("Reply to Asha")?.readOnly).toBe(false));
    const reply = must(field("Reply to Asha"));
    await act(() => { reply.value = "Heading updated"; reply.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(must(reply.closest("form")?.querySelector('button[type="submit"]')));
    await waitFor(() => expect(notes.entries().filter(e => e.value.kind === "reply").map(e => e.value))
      .toEqual([expect.objectContaining({ thread: tid, text: "Heading updated" })]));
    expect(feedback.log).toHaveLength(beforeReopen + 2);
  });

  it("shows a pending resolution as unconfirmed and prevents a second action", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const tid = noteId("t");
    await notes.update(tid, newThread("asha1:1", ASHA, "Verify line spacing", 1), { ifSeq: 0 });
    await mount(teamScope("member"));
    await tick(40);
    await click(need(pins()[0], "feedback pin"));
    const relay = net.room(FEEDBACK_ROOM);
    relay.pause();
    try {
      await click(button("Resolve"));
      expect(relay.waiting).toBe(1);
      expect(document.body.textContent).toContain("Waiting for Canvas to confirm this thread.");
      expect(document.body.textContent).not.toContain("Resolved by you");
      expect(button("Reopen")?.disabled).toBe(true);
      await click(button("Reopen"));
      expect(relay.waiting).toBe(1);
    } finally { relay.resume(); }
    await tick(40);
    expect(notes.get(tid)?.value).toMatchObject({ resolved: { by: { id: "usr_me" } } });
    expect(document.body.textContent).toContain("Resolved by you");
  });

  it("a marker follows its frame when moved; a deleted frame keeps its thread as frame removed, and undo brings it back", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const tid = noteId("t");
    await notes.batch([{ op: "set", id: tid, value: newThread("asha1:1", ASHA, "Too tight", 1), ifSeq: 0 }]);
    await mount(teamScope("member"));
    await tick(40); // the comments room opens once the canvas room has
    expect(pinAt("asha1:1")).toContain("translate(440px, 140px)");
    // Open it from the marker and reply.
    await click(need(pins()[0], "pins()[0]"));
    await waitFor(() => expect(button("Reply")).toBeTruthy());
    await click(button("Reply"));
    await waitFor(() => expect(field("Reply to Asha")).toBeTruthy());
    await write("Reply to Asha", "Loosened it");
    expect(notes.entries().find((e) => e.value.kind === "reply")?.value).toMatchObject({ thread: tid, text: "Loosened it", author: { id: "usr_me" } });
    // The teammate moves the frame: the marker goes with it.
    const f = need(asha.get("asha1:1"), "asha.get('asha1:1')");
    await asha.batch([{ op: "set", id: "asha1:1", value: { ...(f.value as Shape), x: 150, y: 120 }, ifSeq: f.seq }]);
    await tick(150);
    expect(pinAt("asha1:1")).toContain("translate(490px, 160px)");
    // Deleting the frame leaves the thread in the room, listed as frame removed, with no marker.
    await pointer("pointerdown", 300, 250); await pointer("pointerup", 300, 250);
    await key("Delete");
    await tick(40);
    expect(asha.get("asha1:1")).toBeUndefined();
    expect(pins()).toEqual([]);
    expect(notes.get(tid)).toBeDefined();
    const orphan = host.querySelector(".fb-thread[data-orphan]");
    expect(orphan?.textContent).toContain("Frame removed");
    expect(orphan?.textContent).toContain("Too tight");
    await click(button("Undo"));
    await tick(40);
    expect(pins().map((p) => p.dataset.frame)).toEqual(["asha1:1"]);
    expect(host.querySelector(".fb-thread[data-orphan]")).toBeNull();
  });

  it("keeps read-only keyboard focus with the shared thread when its frame link retires", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await notes.update(noteId("t"), newThread("asha1:1", ASHA, "Keep the original warning", 1));
    await notes.update(noteId("t"), newThread("asha1:2", ASHA, "Review the second design", 2));
    await mount(teamScope("viewer"));
    await waitFor(() => expect(pins()).toHaveLength(2));
    await click(must(pins().find(pin => pin.dataset.frame === "asha1:1")));
    await waitFor(() => expect(button("All comments")).toBeTruthy());
    await click(button("All comments"));
    await waitFor(() => expect(host.querySelectorAll(".fb-thread")).toHaveLength(2));
    const thread = must([...host.querySelectorAll<HTMLElement>(".fb-thread")].find(row => row.textContent?.includes("Keep the original warning")));
    const link = must(thread.querySelector<HTMLButtonElement>(".fb-frame button"));
    link.focus();
    expect(document.activeElement).toBe(link);
    const before = notes.entries();
    await act(async () => { await asha.remove("asha1:1"); });
    await waitFor(() => expect(thread.hasAttribute("data-orphan")).toBe(true));
    expect(thread.textContent).toContain("Frame removed");
    expect(thread.textContent).toContain("Keep the original warning");
    expect(link.isConnected).toBe(false);
    expect(document.activeElement).toBe(thread);
    expect(notes.entries()).toEqual(before);
  });

  it("a view-only role sees the markers and threads but cannot add, and says so", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await notes.batch([{ op: "set", id: noteId("t"), value: newThread("asha1:2", ASHA, "Wrong colour", 1), ifSeq: 0 }]);
    const sent = net.room(FEEDBACK_ROOM).log.length;
    await mount(teamScope("viewer"));
    await tick(40);
    expect(pins().map((p) => p.dataset.frame)).toEqual(["asha1:2"]);
    expect(commentButton()).toBeNull();
    await click(need(pins()[0], "pins()[0]"));
    expect(shownThreads()[0]?.textContent).toContain("Wrong colour");
    expect(host.querySelector(".chat")?.textContent).toContain("You can read these comments but not add to them");
    expect(button("Reply")).toBeNull();
    expect(button("Resolve")).toBeNull();
    expect(host.querySelector(".chat textarea")).toBeNull();
    expect(net.room(FEEDBACK_ROOM).log.length).toBe(sent);
  });
});

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

it("dismisses just one Canvas refused message before the panel repaint", async () => {
  let finish!: (ok: boolean) => void;
  const pending = new Promise<boolean>(resolve => { finish = resolve; });
  const dismiss = vi.fn(() => pending);
  const send = vi.fn(async () => undefined);
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
    items: [], failed: {}, refusals: [
      { clientId: "original", from: "user:usr_me", conversation: "fixture", body: "First refused draft", at: 1 },
      { clientId: "neighbor", from: "user:usr_me", conversation: "fixture", body: "Other refused draft", at: 2 },
    ], dismissRefusal: dismiss, me: "user:usr_me", names: {}, unread: 0, send,
    async readSendReceipt() { return undefined; }, markRead() {},
  };
  const paint = async (visible: CanvasChat) => {
    await act(async () => { render(<ChatPanel chat={visible} peers={[]} onClose={() => {}} />, host); });
  };
  const buttons = () => [...host.querySelectorAll("button")].filter(b => b.textContent === "Dismiss refused message");
  await paint(chat);
  try {
    const [one, two] = buttons();
    await act(() => { one.click(); one.click(); two.click(); });
    expect(dismiss.mock.calls).toEqual([["original"]]);
    expect(buttons().every(b => b.disabled)).toBe(true);
    await act(async () => { finish(true); });
    await paint({ ...chat, refusals: chat.refusals.slice(1) });
    expect((host.querySelector('textarea[aria-label="Refused message text"]') as HTMLTextAreaElement)?.value).toBe("Other refused draft");
    expect(buttons()[0]?.disabled).toBe(false);
    expect(send).not.toHaveBeenCalled();
  } finally { await act(async () => { finish(true); }); }
});

it("retires a reviewed export when the shared board is replaced under the same handle", async () => {
  const asha = await teammate();
  const id = "asha1:1";
  await asha.update(id, rect({ kind: "text", text: "Original fixture caption" }));
  await mount(teamScope("member"));
  const file = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test/replaced-canvas");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const menu = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === "Download SVG");
  await click(button("Export"));
  const old = must(menu(), "original SVG action");
  expect(old.disabled).toBe(false);

  await asha.update(id, rect({ kind: "text", text: "Recovered fixture caption" }));
  net.replace();
  await waitFor(() => expect(host.textContent).toContain("This canvas was replaced"));
  const writes = net.log.length;
  await act(() => { old.click(); });
  expect(file, "an obsolete review must not create a file for the replacement board").not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
  expect(button("Export")?.getAttribute("aria-expanded")).toBe("false");

  await click(button("Export"));
  await click(must(menu(), "new SVG action"));
  expect(file).toHaveBeenCalledTimes(1);
  expect(download).toHaveBeenCalledTimes(1);
  const blob = must(file.mock.calls[0]?.[0], "synthetic export") as Blob;
  const svg = new DOMParser().parseFromString(await blob.text(), "image/svg+xml");
  expect([...svg.querySelectorAll("tspan")].map(span => span.textContent).join(" ")).toBe("Recovered fixture caption");
  expect(net.log).toHaveLength(writes);
});

it("does not hand old PNG bytes to the browser after a shared board is replaced", async () => {
  const asha = await teammate();
  const id = "asha1:1";
  await asha.update(id, rect({ kind: "text", text: "Original fixture caption" }));
  await mount(teamScope("member"));
  const toast = vi.mocked(mini.ui.toast);
  toast.mockClear();
  const encoded: BlobCallback[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(cb => { encoded.push(cb); });
  const file = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test/canvas");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const start = async () => {
    await click(button("Export"));
    const png = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(item => item.textContent?.trim().startsWith("Download PNG"));
    await click(must(png, "PNG download action"));
  };
  await start();
  expect(encoded).toHaveLength(1);
  expect(download).not.toHaveBeenCalled();

  await asha.update(id, rect({ kind: "text", text: "Recovered fixture caption" }));
  net.replace();
  await waitFor(() => expect(host.textContent).toContain("This canvas was replaced"));
  const writes = net.log.length;
  const oldImage = new Blob(["old synthetic PNG"], { type: "image/png" });
  await act(async () => { encoded[0]?.(oldImage); });
  expect(file, "an obsolete encode must not hand bytes to the browser").not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
  expect(host.querySelector(".export-notice")).toBeNull();
  expect(host.textContent).not.toContain("Could not export.");

  await start();
  expect(encoded).toHaveLength(2);
  const freshImage = new Blob(["fresh synthetic PNG"], { type: "image/png" });
  await act(async () => { encoded[1]?.(freshImage); });
  expect(file).toHaveBeenCalledExactlyOnceWith(freshImage);
  expect(download).toHaveBeenCalledTimes(1);
  // The board's own notice says where it went, once, and takes no focus; the shell's toast is not used for it.
  await waitFor(() => expect(host.querySelector(".export-notice")?.textContent).toContain("Saved as canvas-board.png"));
  expect(host.querySelectorAll('.export-notice [role="status"]')).toHaveLength(1);
  // The notice never takes the focus.
  expect(host.querySelector(".export-notice")?.contains(document.activeElement)).toBe(false);
  expect(toast).not.toHaveBeenCalled();
  expect(net.log).toHaveLength(writes);
});


it("does not finish copying an old PNG after a teammate replaces the shared board", async () => {
  const asha = await teammate();
  const id = "asha1:1";
  await asha.update(id, rect({ kind: "text", text: "Original fixture caption" }));
  await mount(teamScope("member"));
  const toast = vi.mocked(mini.ui.toast);
  toast.mockClear();
  const encoded: BlobCallback[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(cb => { encoded.push(cb); });
  const copied: Blob[] = [];
  const write = vi.fn(async (items: { values: Record<string, Promise<Blob>> }[]) => {
    for (const { values } of items) copied.push(must(await values["image/png"]));
  });
  vi.stubGlobal("ClipboardItem", class { constructor(public values: Record<string, Promise<Blob>>) {} });
  const prior = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write } });
  const start = async () => {
    await click(button("Export"));
    const png = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === "Copy as PNG");
    await click(must(png, "PNG copy action"));
  };
  try {
    await start();
    expect(encoded).toHaveLength(1);
    expect(write).toHaveBeenCalledTimes(1); // Activation must be used before the asynchronous PNG encode.
    expect(copied).toEqual([]);

    await asha.update(id, rect({ kind: "text", text: "Recovered fixture caption" }));
    net.replace();
    await waitFor(() => expect(host.textContent).toContain("This canvas was replaced"));
    const writes = net.log.length;
    const oldImage = new Blob(["old synthetic PNG"], { type: "image/png" });
    await act(async () => { encoded[0]?.(oldImage); });
    expect(copied, "the obsolete ClipboardItem must not deliver an image").toEqual([]);
    expect(host.querySelector(".export-notice")).toBeNull();
    expect(host.textContent).not.toContain("Could not copy the picture here.");

    await start();
    expect(encoded).toHaveLength(2);
    expect(write).toHaveBeenCalledTimes(2);
    const freshImage = new Blob(["fresh synthetic PNG"], { type: "image/png" });
    await act(async () => { encoded[1]?.(freshImage); });
    expect(copied).toEqual([freshImage]);
    await waitFor(() => expect(host.querySelector(".export-notice")?.textContent).toContain("Copied as PNG."));
    expect(toast).not.toHaveBeenCalled();
    expect(net.log).toHaveLength(writes);
  } finally {
    if (prior) Object.defineProperty(navigator, "clipboard", prior);
    else Reflect.deleteProperty(navigator, "clipboard");
    vi.unstubAllGlobals();
  }
});

async function runMindPaste() {
  await click(await reachButton("Command menu"));
  const field = must(host.querySelector<HTMLInputElement>('input[role="combobox"]'), "Command search");
  await act(() => { field.value = "Paste as mind map"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await click([...host.querySelectorAll('[role="option"]')].find(node => node.textContent?.includes("Paste as mind map")) ?? null);
}

it.each(["board replacement", "a newer paste", "a direct outline paste"] as const)("drops the late mind-map clipboard result after %s", async change => {
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  let release!: (text: string) => void;
  const pending = new Promise<string>(resolve => { release = resolve; });
  const readText = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce("Current fixture map\n- Next step");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText } });
  try {
    await mount(teamScope("member"));
    await runMindPaste();
    expect(readText).toHaveBeenCalledTimes(1);
    if (change === "board replacement") {
      net.replace();
      await waitFor(() => expect(host.textContent).toContain("This canvas was replaced"));
    } else {
      if (change === "a direct outline paste") {
        const event = new Event("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "clipboardData", { value: { getData: (kind: string) => kind === "text/plain" ? "Current fixture map\n- Next step" : "" } });
        await act(() => { document.body.dispatchEvent(event); });
        expect(event.defaultPrevented).toBe(true);
      } else await runMindPaste();
      await waitFor(() => expect(net.log).toContainEqual(expect.objectContaining({ value: expect.objectContaining({ text: "Current fixture map" }) })));
    }
    const before = net.log.length;
    await act(async () => { release("Retired fixture map\n- Old step"); await pending; });
    await tick(50);
    expect(net.log, "the retired clipboard response must not write").toHaveLength(before);
    if (change === "board replacement") await runMindPaste();
    await waitFor(() => expect(net.log.filter(op => op.op === "set" && (op.value as Shape).text === "Current fixture map")).toHaveLength(1));
    expect(readText).toHaveBeenCalledTimes(change === "a direct outline paste" ? 1 : 2);
    expect(net.log).not.toContainEqual(expect.objectContaining({ value: expect.objectContaining({ text: "Retired fixture map" }) }));
  } finally {
    release("");
    if (original) Object.defineProperty(navigator, "clipboard", original);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it.each(["same board", "board replaced"] as const)("waits for the shared mind-map paste receipt after the relay applies the edit (%s)", async change => {
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const readText = vi.fn().mockResolvedValueOnce("- Held map\n  - Child").mockResolvedValueOnce("- Fresh map");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText } });
  const toast = vi.mocked(mini.ui.toast);
  const added = () => toast.mock.calls.map(([text]) => text).filter(text => text.startsWith("Added a mind map"));
  const open = net.driver;
  let release = () => {}, receipts = 0;
  const held = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(net, "driver").mockImplementation(ctx => {
    const driver = open(ctx);
    if (ctx.room !== "canvas" || ctx.scope.self?.id !== "usr_me") return driver;
    return { ...driver, async send(ops) {
      const reply = await driver.send(ops);
      if (ops.some(op => op.op === "set" && (op.value as Shape).text === "Held map")) {
        // The relay already stored this paste. Only the original writer's acknowledgement is outstanding.
        receipts++;
        await held;
      }
      return reply;
    } };
  });
  try {
    await mount(teamScope("member"));
    toast.mockClear();
    await runMindPaste();
    await waitFor(() => expect(receipts).toBe(1));
    expect(net.log.filter(op => op.op === "set" && (op.value as Shape).text === "Held map")).toHaveLength(1);
    expect(added()).toEqual([]);
    if (change === "board replaced") {
      net.replace();
      await waitFor(() => expect(host.textContent).toContain("This canvas was replaced"));
    }
    await act(async () => { release(); await held; });
    const current = change === "same board" ? ["Added a mind map of 2 nodes."] : [];
    if (change === "same board") await waitFor(() => expect(added()).toEqual(current));
    else await tick();
    expect(added()).toEqual(current);
    await runMindPaste();
    await waitFor(() => expect(added()).toEqual([...current, "Added a mind map of 1 node."]));
    expect(readText).toHaveBeenCalledTimes(2);
    expect(receipts).toBe(1);
    expect(net.log.filter(op => op.op === "set" && (op.value as Shape).text === "Fresh map")).toHaveLength(1);
  } finally {
    release();
    if (original) Object.defineProperty(navigator, "clipboard", original);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

// Batch 26: Chat and the Comments discard dialog hand focus back as Comments' own close does (BoardView's lostFocus),
// and the bar's Chat count pops once (commentMotion.ts replay) when someone else writes while Chat is closed.
describe("Canvas chat and Comments, focus and the count", () => {
  const board = () => host.querySelector<HTMLCanvasElement>(".stage canvas");
  const keyOn = async (el: Element | null, k: string) => {
    await act(async () => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
    await tick();
  };
  const openChat = async (chat: ReturnType<typeof chatNet>) => {
    mocks.messages = chat.api("usr_me");
    await mount(teamScope("member"));
    await waitFor(() => expect(barChat()).not.toBeNull());
    await click(await chatButton());
    await waitFor(() => expect(composer()).not.toBeNull());
  };

  it.each(["Close chat", "Escape in the message box", "Escape on the close button"] as const)("hands focus to the board when Chat closes by %s and its bar button is gone", async (via) => {
    const chat = chatNet();
    const channel = chat.channel("canvas:canvas", ["usr_me", "usr_asha"]);
    chat.store(channel.id, "usr_asha", "Hello");
    await openChat(chat);
    await waitFor(() => expect(channel.read.get("usr_me")).toBe(1));
    const close = must(button("Close chat"));
    if (via === "Escape in the message box") { must(composer()).focus(); await keyOn(composer(), "Escape"); }
    else if (via === "Escape on the close button") { close.focus(); await keyOn(close, "Escape"); }
    else { close.focus(); await click(close); }
    expect(host.querySelector('aside.chat[data-mini-region="chat"]')).toBeNull();
    expect(barChat()).toBeNull();
    expect(document.activeElement).toBe(board());
  });

  it("hands focus to the bar's Chat button when messages still wait unread", async () => {
    const chat = chatNet();
    const channel = chat.channel("canvas:canvas", ["usr_me", "usr_asha"]);
    chat.store(channel.id, "usr_asha", "Still unread");
    chat.refuseNextRead();
    await openChat(chat);
    await waitFor(() => expect(chat.reads).toHaveLength(1));
    must(composer()).focus();
    await keyOn(composer(), "Escape");
    expect(barChat()?.getAttribute("aria-label")).toBe("Chat, 1 unread");
    expect(document.activeElement).toBe(barChat());
  });

  it("leaves focus alone when it was somewhere else as Chat closes", async () => {
    const chat = chatNet();
    const channel = chat.channel("canvas:canvas", ["usr_me", "usr_asha"]);
    chat.store(channel.id, "usr_asha", "Hello");
    await openChat(chat);
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      outside.focus();
      await click(button("Close chat"));
      expect(document.activeElement).toBe(outside);
    } finally { outside.remove(); }
  });

  it("pops the Chat count once when someone else writes while Chat is closed, and not for what was already unread", async () => {
    const chat = chatNet();
    const channel = chat.channel("canvas:canvas", ["usr_me", "usr_asha"]);
    chat.store(channel.id, "usr_asha", "Waiting when the board opened");
    mocks.messages = chat.api("usr_me");
    await mount(teamScope("member"));
    await waitFor(() => expect(barChat()?.getAttribute("aria-label")).toBe("Chat, 1 unread"));
    await tick(40);
    const count = () => barChat()?.querySelector(".fb-count");
    expect(count()?.hasAttribute("data-pop"), "what was already unread is taken in quietly").toBe(false);
    await act(() => { chat.store(channel.id, "usr_asha", "A new one"); });
    await waitFor(() => expect(barChat()?.getAttribute("aria-label")).toBe("Chat, 2 unread"));
    expect(count()?.hasAttribute("data-pop")).toBe(true);
    // Once: after the pop ends, nothing starts it again until someone else writes.
    count()?.removeAttribute("data-pop");
    await tick(40);
    expect(count()?.hasAttribute("data-pop")).toBe(false);
  });

  it("keeps the Chat count still with less motion", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    try {
      const chat = chatNet();
      const channel = chat.channel("canvas:canvas", ["usr_me", "usr_asha"]);
      mocks.messages = chat.api("usr_me");
      await mount(teamScope("member"));
      await tick(60);
      await act(() => { chat.store(channel.id, "usr_asha", "A new one"); });
      await waitFor(() => expect(barChat()?.getAttribute("aria-label")).toBe("Chat, 1 unread"));
      expect(barChat()?.querySelector(".fb-count")?.hasAttribute("data-pop")).toBe(false);
    } finally { document.documentElement.removeAttribute("data-motion"); }
  });

  it("hands focus to the Comments button after Discard drafts and close", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    await mount(teamScope("member")); // No local draft storage: the panel keeps the draft and asks before dropping it.
    await pointer("pointerdown", 300, 230);
    await pointer("pointerup", 300, 230);
    await click(commentButton());
    await waitFor(() => expect(field("Comment on Frame 1")?.readOnly).toBe(false));
    const editor = must(field("Comment on Frame 1"));
    await act(async () => { editor.value = "An unsent thought"; editor.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(button("Close comments"));
    const discard = must(button("Discard drafts and close"));
    discard.focus();
    expect(document.activeElement).toBe(discard);
    await click(discard);
    expect(host.querySelector(".chat.feedback:not([data-leaving])")).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('.bar button[aria-label^="Comments"]'));
  });
});
