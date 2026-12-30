// @vitest-environment happy-dom
// An app's own menu over a native page (CONTRACT § 5, "Pop-ups over native pages"): the frame keeps what the app
// reports (`overlay.rects`) with its hold, so the page stays live under the menu. The boxes are the frame's own (never
// outside it); a second frame cannot touch them; every way the hold ends (the app closing, a reload, hiding, unmounting)
// lets it go.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { AppFrame } from "./AppFrame";
import { frameById } from "./bridge";
import { api } from "../api/client";
import * as client from "../api/client";
import { layout, winW } from "../state/store";
import { backdropHeld, installOcclusion, liftable, liftRefused, occluded, receiveOcclusion, shieldRefused, unliftableHeld } from "../state/occlusion";
import { keepClearBoxes } from "../state/keepClear";
import { tabDrag } from "../state/tabDrag";
import { must } from "../testSupport";

const A = "dev.mini.browser", B = "dev.mini.notes";
const itemA = { id: "a1", appId: A, viewId: "main", slot: "pane" as const };
const itemB = { id: "b1", appId: B, viewId: "main", slot: "pane" as const };
const mk = (id: string) => ({ id, version: "1.0.0", enabled: true, manifest: { name: id, entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } }) as unknown as InstalledApp;
const wins = new Map<HTMLIFrameElement, { postMessage: ReturnType<typeof vi.fn> }>();
const sentToDesktop: Record<string, unknown>[] = [];
let rootA: HTMLElement, rootB: HTMLElement;

beforeEach(() => {
  rootA = document.createElement("div"); rootB = document.createElement("div"); document.body.append(rootA, rootB);
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockImplementation(function (this: HTMLIFrameElement) {
    if (!wins.has(this)) wins.set(this, { postMessage: vi.fn() });
    return wins.get(this) as unknown as Window;
  });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
  vi.spyOn(api, "appToken").mockResolvedValue({ token: "token_0123456789" } as never);
  vi.spyOn(api, "settings").mockResolvedValue({});
  vi.spyOn(api, "started").mockResolvedValue({} as never);
  layout.value = { mode: 2, items: [itemA, itemB] }; winW.value = 1600;
  // The macOS desktop, which lifts the shell over live pages: the only place an app's boxes count (state/occlusion.ts `liftsUnderShield`).
  vi.stubGlobal("__MINI__", { desktop: true, platform: "macos" });
  vi.stubGlobal("ipc", { postMessage: () => {} });
  sentToDesktop.length = 0;
});
afterEach(() => {
  act(() => { render(null, rootA); render(null, rootB); }); rootA.remove(); rootB.remove();
  layout.value = { mode: 1, items: [] };
  liftRefused.value = false; shieldRefused.value = false;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const menu = { x: 10, y: 20, w: 100, h: 50, r: 8 };
const mount = async (root: HTMLElement, item: typeof itemA, hidden = false) => {
  await act(async () => { render(h(AppFrame, { item, app: mk(item.appId), hidden }), root); });
  return { frame: must(frameById(item.id)), iframe: must(root.querySelector("iframe")) as HTMLIFrameElement };
};
const place = (iframe: HTMLIFrameElement, left: number, top: number, width: number, height: number) => {
  iframe.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
};
/** What the frame's own window posts: the same shape as the SDK's `mini.ui.overlayRects`. */
const report = (iframe: HTMLIFrameElement, body: unknown, over: { source?: unknown; origin?: string } = {}) => {
  const ev = new MessageEvent("message", { data: body, origin: over.origin ?? "null" });
  Object.defineProperty(ev, "source", { value: "source" in over ? over.source : wins.get(iframe) });
  act(() => { window.dispatchEvent(ev); });
};
const rects = (...r: object[]) => ({ mini: 1, type: "overlay.rects", rects: r });
const modal = (...r: object[]) => ({ ...rects(...r), modal: true });
const state = () => [occluded.value, liftable.value, backdropHeld.value, unliftableHeld.value];

it("an app that reports nothing holds as before: the pages are swapped for pictures", async () => {
  const { frame } = await mount(rootA, itemA);
  frame.handler({ type: "occlude", on: true });
  expect(state()).toEqual([true, false, false, true]);
  frame.handler({ type: "occlude", on: false });
  expect(state()).toEqual([false, false, false, false]);
});

it("boxes reported before the hold count from its first moment, as a backdrop when modal", async () => {
  const { frame, iframe } = await mount(rootA, itemA);
  report(iframe, modal(menu));
  expect(occluded.value).toBe(false); // the boxes alone hold nothing
  frame.handler({ type: "occlude", on: true });
  expect(state()).toEqual([true, true, true, false]);
  frame.handler({ type: "occlude", on: false });
});

it("follows the app's boxes while it holds, and a clear takes the page back to pictures", async () => {
  const { frame, iframe } = await mount(rootA, itemA);
  frame.handler({ type: "occlude", on: true });
  expect(state()).toEqual([true, false, false, true]);
  report(iframe, rects(menu));
  expect(state()).toEqual([true, true, false, false]); // not modal: liftable, no backdrop
  report(iframe, modal(menu, { x: 200, y: 20, w: 50, h: 50 }));
  expect(state()).toEqual([true, true, true, false]);
  report(iframe, rects());
  expect(state()).toEqual([true, false, false, true]);
  frame.handler({ type: "occlude", on: false });
});

it("a tab carried out of the Browser's row lets the pages go when its document is reloaded, or ends after it was hidden", async () => {
  const tab = { appId: A, tabId: "t1", url: "https://trains.example/", title: "Trains", sourceInstance: "a1" };
  const { frame } = await mount(rootA, itemA);
  await act(async () => { frame.handler({ type: "hello", doc: "one" }); });
  frame.handler({ type: "ui/tabDrag", active: true, tab });
  expect(state()).toEqual([true, false, false, true]);
  // The document that would have told of the end is gone.
  await act(async () => { frame.handler({ type: "hello", doc: "two" }); });
  expect(tabDrag.value).toBeNull();
  expect(occluded.value).toBe(false);

  frame.handler({ type: "ui/tabDrag", active: true, tab });
  await mount(rootA, itemA, true); // something else came to the front in its pane meanwhile
  frame.handler({ type: "ui/tabDrag", active: false, end: { x: -40, y: 10, unhandled: true } });
  expect(tabDrag.value).toBeNull();
  expect(occluded.value).toBe(false);
  // A hidden view starts none.
  frame.handler({ type: "ui/tabDrag", active: true, tab });
  expect(tabDrag.value).toBeNull();
});

it("ignores a malformed report and keeps the last good one", async () => {
  const { frame, iframe } = await mount(rootA, itemA);
  report(iframe, modal(menu));
  frame.handler({ type: "occlude", on: true });
  for (const bad of [
    modal({ ...menu, x: Number.NaN }), modal({ ...menu, w: 1e9 }), modal(...Array.from({ length: 17 }, () => menu)),
    { ...modal(menu), modal: "yes" }, { mini: 1, type: "overlay.rects", rects: "no" }, { mini: 1, type: "overlay.rects" },
  ]) report(iframe, bad);
  expect(state()).toEqual([true, true, true, false]);
  frame.handler({ type: "occlude", on: false });
});

it("takes reports only from its own window and the host's origins", async () => {
  const { frame, iframe } = await mount(rootA, itemA);
  frame.handler({ type: "occlude", on: true });
  report(iframe, modal(menu), { source: {} });
  report(iframe, modal(menu), { source: null });
  report(iframe, modal(menu), { origin: "http://evil.example" });
  expect(state()).toEqual([true, false, false, true]);
  report(iframe, modal(menu), { origin: "http://localhost" });
  expect(state()).toEqual([true, true, true, false]);
  frame.handler({ type: "occlude", on: false });
});

it("a second app cannot make the first one live, nor change its boxes", async () => {
  const a = await mount(rootA, itemA);
  const b = await mount(rootB, itemB);
  a.frame.handler({ type: "occlude", on: true });
  report(b.iframe, modal(menu)); // b reports a menu, but never holds: nothing happens to a
  expect(state()).toEqual([true, false, false, true]);
  b.frame.handler({ type: "occlude", on: true });
  expect(state()).toEqual([true, false, true, true]); // a is still pictures: the whole is not liftable
  report(a.iframe, rects(menu));
  expect(state()).toEqual([true, true, true, false]);
  a.frame.handler({ type: "occlude", on: false });
  expect(state()).toEqual([true, true, true, false]); // b's own hold and boxes stand
  b.frame.handler({ type: "occlude", on: false });
  expect(occluded.value).toBe(false);
});

it("a hidden frame's report and hold are ignored, and hiding lets go of an open one", async () => {
  const hidden = await mount(rootA, itemA, true);
  report(hidden.iframe, modal(menu));
  hidden.frame.handler({ type: "occlude", on: true });
  expect(occluded.value).toBe(false);
  act(() => { render(null, rootA); });
  const { frame, iframe } = await mount(rootA, itemA);
  report(iframe, modal(menu));
  frame.handler({ type: "occlude", on: true });
  expect(occluded.value).toBe(true);
  await act(async () => { render(h(AppFrame, { item: itemA, app: mk(A), hidden: true }), rootA); });
  expect(state()).toEqual([false, false, false, false]);
});

it("a reload mid-menu (a new hello) lets go, and its old boxes do not carry over", async () => {
  const { frame, iframe } = await mount(rootA, itemA);
  report(iframe, modal(menu));
  frame.handler({ type: "occlude", on: true });
  expect(state()).toEqual([true, true, true, false]);
  await act(async () => { await frame.handler({ type: "hello", doc: "d2" } as never); });
  expect(occluded.value).toBe(false);
  frame.handler({ type: "occlude", on: true });
  expect(state()).toEqual([true, false, false, true]); // the old document's boxes are gone
  frame.handler({ type: "occlude", on: false });
});

it("unmounting mid-menu lets go, and a later report from the gone frame does nothing", async () => {
  const { frame, iframe } = await mount(rootA, itemA);
  report(iframe, modal(menu));
  frame.handler({ type: "occlude", on: true });
  expect(occluded.value).toBe(true);
  act(() => { render(null, rootA); });
  expect(state()).toEqual([false, false, false, false]);
  report(iframe, modal(menu));
  expect(occluded.value).toBe(false);
});

it("tells the desktop the boxes placed on the frame and clipped to it, again when the frame moves", async () => {
  vi.stubGlobal("__MINI__", { desktop: true, platform: "macos" });
  vi.stubGlobal("ipc", { postMessage: (m: string) => sentToDesktop.push(JSON.parse(m)) });
  installOcclusion();
  const { frame, iframe } = await mount(rootA, itemA);
  place(iframe, 300, 40, 400, 300);
  report(iframe, modal({ x: 10, y: 20, w: 100, h: 50, r: 8 }, { x: 350, y: 250, w: 900, h: 900 }));
  frame.handler({ type: "occlude", on: true });
  receiveOcclusion({ seq: 3, lifted: true, pages: [] });
  await new Promise((r) => setTimeout(r, 40));
  const last = () => [...sentToDesktop].reverse().find((m) => m.type === "overlayRects") as { rects: unknown[]; modal: boolean };
  expect(last().rects).toEqual([{ x: 310, y: 60, w: 100, h: 50, r: 8 }, { x: 650, y: 290, w: 50, h: 50, r: 0 }]);
  expect(last().modal).toBe(true);
  place(iframe, 320, 40, 400, 300); // the pane moved
  window.dispatchEvent(new Event("resize"));
  await new Promise((r) => setTimeout(r, 60));
  expect(last().rects[0]).toEqual({ x: 330, y: 60, w: 100, h: 50, r: 8 });
  frame.handler({ type: "occlude", on: false });
  await new Promise((r) => setTimeout(r, 40));
  expect(last().rects).toEqual([]);
  vi.unstubAllGlobals();
});

it("says in init whether the page can stay live under the app's menu: only where the desktop lifts", async () => {
  const sent = async () => {
    const { frame, iframe } = await mount(rootA, itemA);
    await act(async () => { await frame.handler({ type: "hello", doc: "d1" } as never); });
    await new Promise((r) => setTimeout(r, 20));
    const post = must(wins.get(iframe)).postMessage;
    const init = post.mock.calls.map((c) => c[0] as { type?: string; liveOverlays?: boolean }).find((m) => m.type === "init");
    act(() => { render(null, rootA); });
    return init;
  };
  vi.stubGlobal("__MINI__", { desktop: false });
  expect((await sent())?.liveOverlays).toBe(false);
  vi.stubGlobal("__MINI__", { desktop: true, platform: "macos" });
  expect((await sent())?.liveOverlays).toBe(true);
  vi.stubGlobal("__MINI__", { desktop: true, platform: "windows" });
  expect((await sent())?.liveOverlays).toBe(false);
  vi.unstubAllGlobals();
});

/** What the frame's window was sent, by `type`. */
const posted = (iframe: HTMLIFrameElement, type: string) => must(wins.get(iframe)).postMessage.mock.calls.map((c) => c[0] as { type?: string; on?: boolean }).filter((m) => m.type === type);
const handshake = async (frame: { handler: (m: never) => unknown }) => {
  await act(async () => { await frame.handler({ type: "hello", doc: "d1" } as never); });
  await new Promise((r) => setTimeout(r, 20));
};

it("a window that gives up lifting: the open menu stops counting and the app is told, once", async () => {
  const { frame, iframe } = await mount(rootA, itemA);
  await handshake(frame);
  expect(posted(iframe, "overlay.live")).toEqual([]); // init said it; nothing changed since
  report(iframe, modal(menu));
  frame.handler({ type: "occlude", on: true });
  expect(state()).toEqual([true, true, true, false]);
  act(() => { shieldRefused.value = true; });
  expect(posted(iframe, "overlay.live")).toEqual([{ mini: 1, type: "overlay.live", on: false }]);
  expect(state()).toEqual([true, false, false, true]); // pictures, as for any other pop-up
  report(iframe, modal(menu, { ...menu, x: 40 })); // the app was still measuring
  expect(state()).toEqual([true, false, false, true]);
  frame.handler({ type: "occlude", on: false });
  expect(state()).toEqual([false, false, false, false]);
  act(() => { shieldRefused.value = true; }); // no change, no second message
  expect(posted(iframe, "overlay.live")).toHaveLength(1);
});

it("after a refusal a new menu is a plain hold, and a new document hears liveOverlays false", async () => {
  shieldRefused.value = true;
  const { frame, iframe } = await mount(rootA, itemA);
  await handshake(frame);
  expect(posted(iframe, "init").map((m) => (m as { liveOverlays?: boolean }).liveOverlays)).toEqual([false]);
  report(iframe, modal(menu));
  frame.handler({ type: "occlude", on: true });
  expect(state()).toEqual([true, false, false, true]);
  expect(posted(iframe, "overlay.live")).toEqual([]);
});

it("a refusal that was only about small boxes (macOS 27) leaves a menu live, and turns down boxes with no click shield", async () => {
  liftRefused.value = true;
  const { frame, iframe } = await mount(rootA, itemA);
  await handshake(frame);
  expect(posted(iframe, "init").map((m) => (m as { liveOverlays?: boolean }).liveOverlays)).toEqual([true]);
  report(iframe, modal(menu));
  frame.handler({ type: "occlude", on: true });
  expect(state()).toEqual([true, true, true, false]);
  frame.handler({ type: "occlude", on: false });
  report(iframe, { ...modal(menu), modal: false });
  frame.handler({ type: "occlude", on: true });
  expect(state()).toEqual([true, false, false, true]);
});

it("a frame that unmounts stops listening for the refusal", async () => {
  const { frame, iframe } = await mount(rootA, itemA);
  await handshake(frame);
  act(() => { render(null, rootA); });
  act(() => { shieldRefused.value = true; });
  expect(posted(iframe, "overlay.live")).toEqual([]);
});

it("what an app keeps clear counts while its frame is on screen, and goes with a reload or the frame", async () => {
  const { frame, iframe } = await mount(rootA, itemA);
  place(iframe, 100, 50, 400, 300);
  act(() => { frame.handler({ type: "keepClear", rects: [{ x: 10, y: 200, w: 380, h: 90 }] }); });
  const at = () => keepClearBoxes().map(({ x, y, w, h: tall }) => [x, y, w, tall]);
  expect(at()).toEqual([[110, 250, 380, 90]]);
  await mount(rootA, itemA, true); // another tab in front of it
  expect(at()).toEqual([]);
  await mount(rootA, itemA);
  expect(at()).toHaveLength(1);
  act(() => render(null, rootA));
  expect(at()).toEqual([]);
});
