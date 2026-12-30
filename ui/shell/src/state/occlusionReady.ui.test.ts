// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { useOverlayHold, useOverlayReady } from "@mini/kit";
import { installOcclusion, occlude, receiveOcclusion, RELEASE_DELAY_MS, whenOcclusionReady } from "./occlusion";

const sent: unknown[] = [];
const host = window as Window & { __MINI_SHELL__?: { occlusionHidden(seq: number): void } };
const root = document.createElement("div");

function Overlay({ reason }: { reason: string }) {
  useOverlayHold(reason);
  return h("div", { "data-ready": String(useOverlayReady()) });
}
/** A native page on screen: with none there is nothing to wait for. */
const page = document.createElement("iframe");
page.setAttribute("data-native", "");
page.getBoundingClientRect = () => ({ left: 250, top: 48, width: 900, height: 700, right: 1150, bottom: 748, x: 250, y: 48, toJSON: () => ({}) }) as DOMRect;
const ready = () => root.firstElementChild?.getAttribute("data-ready");

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("__MINI__", { desktop: true });
  vi.stubGlobal("ipc", { postMessage: (message: string) => sent.push(JSON.parse(message)) });
  installOcclusion();
  document.body.append(page);
  sent.length = 0;
});
afterEach(() => {
  act(() => render(null, root));
  vi.advanceTimersByTime(RELEASE_DELAY_MS);
  page.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("holds a delayed split-page overlay through paint until native hide and reuses the hold across a dialog handoff", async () => {
  act(() => render(h(Overlay, { reason: "menu" }), root));
  await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
  expect(ready()).toBe("false");
  const pages = ["left", "right"].map((id, i) => ({ id, x: i * 300, y: 0, w: 300, h: 600, png: "AAAA" }));
  receiveOcclusion({ seq: 10, pages, waitForHide: true });
  await act(async () => { await vi.advanceTimersByTimeAsync(80); });
  expect(sent).toContainEqual({ type: "occlusionPainted", seq: 10 });
  expect(ready()).toBe("false");
  await act(async () => {
    receiveOcclusion({ seq: 9, pages: [], done: true });
    host.__MINI_SHELL__?.occlusionHidden(9);
  });
  expect(ready()).toBe("false");
  await act(async () => { host.__MINI_SHELL__?.occlusionHidden(10); });
  expect(ready()).toBe("true");
  act(() => render(null, root));
  await act(async () => { render(h(Overlay, { reason: "dialog" }), root); });
  expect(ready()).toBe("true");
  expect(sent).not.toContainEqual({ type: "occlude", on: false });
  receiveOcclusion({ seq: 10, pages: [], done: true });
});

it("requires a fresh hide when an app joins a lifted menu even when all snapshots fail", async () => {
  const release = occlude("menu");
  try {
    receiveOcclusion({ seq: 11, lifted: true, pages: [] });
    await whenOcclusionReady();
    act(() => render(h(Overlay, { reason: "app" }), root));
    await act(async () => {
      receiveOcclusion({ seq: 11, pages: [], done: true });
      receiveOcclusion({ seq: 12, pages: [], waitForHide: true });
    });
    expect(sent).toContainEqual({ type: "occlusionPainted", seq: 12 });
    expect(ready()).toBe("false");
    await act(async () => { host.__MINI_SHELL__?.occlusionHidden(12); });
    expect(ready()).toBe("true");
    receiveOcclusion({ seq: 12, pages: [], done: true });
  } finally { release(); }
});

it("shows an empty window immediately without a paint round trip", async () => {
  act(() => render(h(Overlay, { reason: "menu" }), root));
  await act(async () => { receiveOcclusion({ seq: 13, pages: [], waitForHide: false }); });
  expect(ready()).toBe("true");
  expect(sent).not.toContainEqual({ type: "occlusionPainted", seq: 13 });
  receiveOcclusion({ seq: 13, pages: [], done: true });
});

it("ignores hide after release and still supports a legacy desktop without hide confirmations", async () => {
  act(() => render(h(Overlay, { reason: "menu" }), root));
  receiveOcclusion({ seq: 14, pages: [], waitForHide: true });
  act(() => render(null, root));
  vi.advanceTimersByTime(RELEASE_DELAY_MS);
  act(() => render(h(Overlay, { reason: "dialog" }), root));
  await act(async () => { host.__MINI_SHELL__?.occlusionHidden(14); });
  expect(ready()).toBe("false");
  await act(async () => {
    receiveOcclusion({ seq: 14, pages: [], done: true });
    receiveOcclusion({ seq: 15, pages: [] });
  });
  expect(ready()).toBe("true");
  expect(sent).toContainEqual({ type: "occlusionPainted", seq: 15 });
  receiveOcclusion({ seq: 15, pages: [], done: true });
});

it("does not wait where no native page is on screen", async () => {
  page.remove();
  act(() => render(h(Overlay, { reason: "menu" }), root));
  expect(ready()).toBe("true");
});
