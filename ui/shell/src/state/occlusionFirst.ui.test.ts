// @vitest-environment happy-dom
// A menu over a native page is drawn at once (CONTRACT § 5, "Pop-ups over native pages"): it does not wait for the desktop to say it
// lifted the shell, and the hold already says where the menu is, so its part over the page and its part beside it show together.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { MenuItem, Popover } from "@mini/kit";
import { installOcclusion, liftRefused, occlude, receiveOcclusion, RELEASE_DELAY_MS, shieldRefused } from "./occlusion";

type Msg = { type: string; on?: boolean; lift?: boolean; rects?: unknown[]; modal?: boolean };
let sent: Msg[] = [];
const root = document.createElement("div");
const page = document.createElement("iframe");
page.setAttribute("data-native", "");
page.getBoundingClientRect = () => ({ left: 250, top: 48, width: 900, height: 700, right: 1150, bottom: 748, x: 250, y: 48, toJSON: () => ({}) }) as DOMRect;
const box = (el: Element | null) => { if (el) el.getBoundingClientRect = () => ({ left: 20, top: 30, width: 200, height: 90, right: 220, bottom: 120, x: 20, y: 30, toJSON: () => ({}) }) as DOMRect; };
const menu = () => document.querySelector(".mini-menu");
const open = () => { act(() => render(h(Popover, { x: 20, y: 30, onClose: () => {}, children: h(MenuItem, { children: "Copy" }) }), root)); box(menu()); box(document.querySelector(".mini-menu-backdrop")); };
const holds = () => sent.filter((m) => m.type === "occlude");
const frame = () => act(() => { vi.advanceTimersByTime(40); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("__MINI__", { desktop: true, platform: "macos" });
  vi.stubGlobal("ipc", { postMessage: (m: string) => sent.push(JSON.parse(m)) });
  liftRefused.value = false; shieldRefused.value = false;
  installOcclusion();
  document.body.append(page);
  sent = [];
});
let seq = 100;
afterEach(() => {
  act(() => render(null, root));
  vi.advanceTimersByTime(RELEASE_DELAY_MS + 40);
  receiveOcclusion({ seq: ++seq, pages: [], done: true });
  page.remove();
  document.querySelectorAll("[data-exit]").forEach((e) => { e.remove(); });
  vi.useRealTimers(); vi.unstubAllGlobals();
});

it("is on screen before the desktop has answered, with no entrance, and the hold says where it is", () => {
  open();
  expect(menu()?.getAttribute("data-ready")).toBe("1");
  expect(menu()?.hasAttribute("data-at-once")).toBe(true);
  expect(document.documentElement.hasAttribute("data-overlays-lifted")).toBe(true);
  frame();
  expect(holds()).toEqual([{ type: "occlude", on: true, lift: true, backdrop: true, rects: [{ x: 20, y: 30, w: 200, h: 90, r: 0 }], modal: true, keyboard: true }]);
  receiveOcclusion({ seq: ++seq, lifted: true, pages: [] });
  act(() => { vi.advanceTimersByTime(1100); });
  expect(holds().at(-1)).toEqual({ type: "occlude", on: true, lift: true, backdrop: true }); // a beat only keeps the hold
});

it("a menu that closes before its first frame asks for nothing and leaves no mark", () => {
  open();
  act(() => render(null, root));
  frame();
  expect(holds()).toEqual([]);
  expect(document.documentElement.hasAttribute("data-overlays-lifted")).toBe(false);
});

it("waits, as before, once the desktop answered a menu with pictures", () => {
  open(); frame();
  act(() => { receiveOcclusion({ seq: ++seq, pages: [], waitForHide: false }); });
  expect(shieldRefused.value).toBe(true);
  expect(document.documentElement.hasAttribute("data-overlays-lifted")).toBe(false);
  act(() => render(null, root));
  vi.advanceTimersByTime(RELEASE_DELAY_MS + 40);
  receiveOcclusion({ seq: ++seq, pages: [], done: true });
  document.querySelectorAll(".mini-menu").forEach((e) => { e.remove(); });
  open();
  expect(menu()?.getAttribute("data-ready")).toBe("0");
  expect(menu()?.hasAttribute("data-at-once")).toBe(false);
});

it("pictures for a small box with no click shield (macOS 27) say nothing about a menu", () => {
  const toast = occlude("toast");
  frame();
  expect(holds()[0]).toMatchObject({ on: true, lift: true });
  receiveOcclusion({ seq: ++seq, pages: [], waitForHide: false });
  expect(liftRefused.value).toBe(true);
  expect(shieldRefused.value).toBe(false);
  toast();
  vi.advanceTimersByTime(RELEASE_DELAY_MS + 40);
  receiveOcclusion({ seq: ++seq, pages: [], done: true });
  open();
  expect(menu()?.getAttribute("data-ready")).toBe("1");
});

it("keeps its entrance where no page is on screen", () => {
  page.remove();
  open();
  expect(menu()?.getAttribute("data-ready")).toBe("1");
  expect(menu()?.hasAttribute("data-at-once")).toBe(false);
});
