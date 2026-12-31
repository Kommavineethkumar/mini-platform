// @vitest-environment happy-dom
// Pointer tail on screen (labs.pointertail; command.html#pointer-tail and #island): with the lab off nothing changes and no
// frame is asked for anything. On, while the window is focused, what runs follows the pointer as a tail (hidden from screen
// readers, which keep the island's live region), braids, goes under the caret's line while typing, parks at the pane edge
// after 3 s of stillness and holds still while the pointer reaches for it. Press and hold it, or Shift+Esc (in the shell or in
// an app's frame), and it unfurls into a menu: Stop is the run's own sidebar Stop, Steer sends one line through the Agent's own
// steer action, an approval only opens its card. Unfocused or on touch, the island is the status again. Reduced motion jumps.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { applyMotion } from "@mini/kit";

const bridge = vi.hoisted(() => ({ central: new Map<string, (ctx: { itemId: string }, msg: unknown) => void>(), sent: [] as unknown[] }));
vi.mock("./bridge", async (orig) => {
  const m = await orig<typeof import("./bridge")>();
  return {
    ...m,
    broadcast: vi.fn((msg: unknown) => { bridge.sent.push(msg); }),
    handleCentrally: vi.fn((type: string, fn: (ctx: { itemId: string }, msg: unknown) => void) => { bridge.central.set(type, fn); }),
  };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn(async () => null) }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), iconUrl: () => "", invoke: vi.fn() } };
});

import { PointerTail } from "./PointerTail";
import { IslandView } from "./Island";
import { TAIL_COMMANDS, TAIL_PALETTE_COMMANDS, TAIL_UNFURL } from "./pointerTailCommands";
import { labPointerTail } from "../state/labSignals";
import { AGENT_APP, CARET_GAP, EDGE, GAP, HOLD_MS, LINE_MAX, PARK_MS } from "../state/pointerTail";
import {
  BLUR_GRACE_MS, FRAME_MIN_MS, FRAME_UNFURL_MS, OUT_GRACE_MS, caretAt, pointerAt, resetPointerTailForTest, setTailDepsForTest, tailFocused, tailOpen, tailParked, tailPos, tailShown, wirePointerTail,
  type TailDeps,
} from "../state/pointerTailStore";
import { activityState } from "../state/islandActivities";
import { emptyActivities } from "@mini/sdk/activities";
import { sidebarEntries } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";
import { apps, coarsePointer, islands, toasts, winW } from "../state/store";
import { labTabletRooms } from "../state/labSignals";
import { presenter } from "../state/islandWire";
import { dock } from "./voice/hostState";
import { menubarHasPerson } from "../state/desktopBridge";
import { must } from "../testSupport";

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const RUN: SbEntry = {
  appId: AGENT_APP, id: "run:r1", kind: "run", title: "Working…", subtitle: "Tidy the launch folder", parentId: "c1",
  state: { agent: true, loading: true }, actions: [{ id: "stop", label: "Stop run", destructive: true }],
};
const LEFT = { x: 0, y: 40, w: 600, h: 760 }, RIGHT = { x: 600, y: 40, w: 600, h: 760 };

let root: HTMLElement;
let focusedNow = true;
let deps: { [K in keyof TailDeps]: ReturnType<typeof vi.fn> };
// The menu is the kit's Popover, drawn in the overlay root, so these look in the whole document.
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const tail = () => q('[data-testid="pointer-tail"]');
const menu = () => q('.mini-menu[aria-label="Running now"]');
const steerBox = () => q('[data-testid="pointer-tail-steer"]');
const pill = () => q(".ptail-pill");
const items = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].map((b) => b.textContent);
const button = (label: string) => {
  const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent === label);
  if (!b) throw new Error(`no button ${label}`);
  return b;
};
const at = () => tailPos.value;
const fire = (el: EventTarget, type: string, init: Record<string, unknown> = {}) => act(() => {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  for (const [k, v] of Object.entries(init)) Object.defineProperty(ev, k, { value: v });
  el.dispatchEvent(ev);
});
const shiftEsc = (el: EventTarget = window) => fire(el, "keydown", { key: "Escape", shiftKey: true });
const fromFrame = (msg: Record<string, unknown>) => act(() => { bridge.central.get("tail.at")?.({ itemId: "i-notes" }, { type: "tail.at", ...msg }); });
const move = (x: number, y: number) => act(() => { pointerAt({ x, y }); });
const holdOpen = () => {
  const p = pill();
  if (!p) throw new Error("no tail");
  fire(p, "pointerdown", { button: 0, pointerType: "mouse", clientX: 10, clientY: 10, pointerId: 1 });
  act(() => { vi.advanceTimersByTime(HOLD_MS); });
};

beforeEach(() => {
  vi.useFakeTimers();
  applyMotion("full");
  focusedNow = true;
  bridge.sent = []; bridge.central.clear();
  apps.value = [app(AGENT_APP, "Agent"), app("dev.mini.browser", "Browser")];
  presenter.value = "builtin";
  coarsePointer.value = false;
  toasts.value = [];
  activityState.value = emptyActivities();
  sidebarEntries.value = [RUN];
  islands.value = {
    "dev.mini.browser": { appId: "dev.mini.browser", kind: "working", text: "invoice.pdf", at: 1 },
    [AGENT_APP]: { appId: AGENT_APP, kind: "working", text: "Tidying · 4 of 9", at: 2 },
  } as never;
  resetPointerTailForTest();
  deps = {
    panes: vi.fn(() => [LEFT, RIGHT]), frameAt: vi.fn(() => ({ x: 600, y: 40 })), frameShows: vi.fn(() => true), view: vi.fn(() => ({ w: 1200, h: 800 })), focused: vi.fn(() => focusedNow),
    stop: vi.fn(async () => null), steer: vi.fn(async () => ({ status: "ok", output: { steered: true }, invocation: "inv" })), route: vi.fn(), openRun: vi.fn(async () => null),
    land: vi.fn(async (_app: string, then: () => unknown) => { await then(); }),
  };
  setTailDepsForTest(deps as unknown as TailDeps);
  wirePointerTail();
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h("div", {}, h(IslandView, {}), h(PointerTail, {})), root));
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  labPointerTail.value = false;
  resetPointerTailForTest();
  islands.value = {} as never; sidebarEntries.value = []; apps.value = []; toasts.value = []; dock.value = { w: 0, h: 0 }; menubarHasPerson.value = false;
  applyMotion("system");
  vi.useRealTimers(); vi.clearAllMocks();
});

const on = () => act(() => { labPointerTail.value = true; });
const leave = () => { focusedNow = false; act(() => { window.dispatchEvent(new Event("blur")); vi.advanceTimersByTime(BLUR_GRACE_MS + 1); }); };

describe("Pointer tail", () => {
  it("does nothing with the lab off: no tail, the island as it was, and no frame is asked anything", () => {
    expect(tail()).toBeNull();
    expect(q("button.island")).not.toBeNull();
    move(100, 100);
    shiftEsc();
    expect(menu()).toBeNull();
    expect(bridge.sent).toEqual([]);
    expect(must(TAIL_PALETTE_COMMANDS[0]).available()).toBe(false);
  });

  it("asks every frame for positions while on, and tells them to stop when it goes off", () => {
    on();
    expect(bridge.sent).toEqual([{ type: "tail.watch", on: true }]);
    act(() => { labPointerTail.value = false; });
    expect(bridge.sent).toEqual([{ type: "tail.watch", on: true }, { type: "tail.watch", on: false }]);
  });

  it("asks frames only for Shift+Esc while nothing runs, and looks for no caret in its own window for a letter", () => {
    const field = document.createElement("textarea"), typed = () => { const e = new Event("input", { bubbles: true }); Object.defineProperty(e, "isTrusted", { value: true }); field.dispatchEvent(e); };
    const runs = islands.value, rows = sidebarEntries.value;
    document.body.appendChild(field); field.focus();
    act(() => { islands.value = {} as never; sidebarEntries.value = []; });
    on();
    expect(bridge.sent).toEqual([{ type: "tail.watch", on: true, quiet: true }]);
    const looked = vi.spyOn(window, "getComputedStyle");
    typed();
    expect(looked).not.toHaveBeenCalled();
    act(() => { islands.value = runs; sidebarEntries.value = rows; });
    expect(bridge.sent.at(-1)).toEqual({ type: "tail.watch", on: true });
    typed();
    expect(looked).toHaveBeenCalled();
    looked.mockRestore(); field.remove();
  });

  it("on touch or in tablet mode frames are told to stop, so Shift+Esc stays the app's, and are asked again after", () => {
    act(() => { coarsePointer.value = true; });
    on();
    expect(bridge.sent).toEqual([]); // on, but the tail cannot show here: no frame is asked for anything
    expect(tailShown.value).toBe(false);
    fromFrame({ unfurl: true });
    expect(menu()).toBeNull();
    act(() => { coarsePointer.value = false; });
    expect(bridge.sent).toEqual([{ type: "tail.watch", on: true }]);
    const wasW = winW.value;
    act(() => { labTabletRooms.value = true; winW.value = 800; });
    expect(tailShown.value).toBe(false);
    expect(bridge.sent).toEqual([{ type: "tail.watch", on: true }, { type: "tail.watch", on: false }]);
    act(() => { labTabletRooms.value = false; winW.value = wasW; });
    expect(bridge.sent.at(-1)).toEqual({ type: "tail.watch", on: true });
    // An unfocused window does not stop the watch (a frame there gets no keys anyway).
    focusedNow = false;
    act(() => { window.dispatchEvent(new Event("blur")); vi.advanceTimersByTime(1); });
    expect(bridge.sent).toHaveLength(3);
  });

  it("names the pane (app) the top one belongs to, and not when the label already does", () => {
    apps.value = [...apps.value, app("dev.mini.notes", "Notes")];
    on();
    expect(q('[data-testid="pointer-tail-where"]')).toBeNull(); // "Agent run" from the Agent
    act(() => { sidebarEntries.value = [{ ...RUN, appId: "dev.mini.notes" }]; });
    expect(q('[data-testid="pointer-tail-where"]')?.textContent).toBe("in Notes");
    expect(pill()?.getAttribute("title")).toContain("in Notes");
    // Parked, the line goes but the pane stays named.
    expect(must(tail(), "tail").hasAttribute("data-parked")).toBe(true);
    expect(q('[data-testid="pointer-tail-where"]')).not.toBeNull();
  });

  it("Open lands in the pane that owns it (or beside the focused one) first, then opens there; Review does not land", async () => {
    const order: string[] = [];
    deps.land.mockImplementation(async (appId: string, then: () => unknown) => { order.push(`land ${appId}`); await then(); });
    deps.openRun.mockImplementation(async () => { order.push("openRun"); return null; });
    deps.route.mockImplementation((op: string, key: string) => { order.push(`${op} ${key}`); });
    on();
    holdOpen();
    const opens = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].filter((b) => b.textContent === "Open");
    await act(async () => { must(opens()[0]).click(); });
    expect(menu()).toBeNull();
    expect(deps.land).toHaveBeenCalledWith(AGENT_APP, expect.any(Function));
    expect(deps.openRun).toHaveBeenCalledWith(RUN);
    holdOpen();
    await act(async () => { must(opens()[1]).click(); });
    expect(order).toEqual([`land ${AGENT_APP}`, "openRun", "land dev.mini.browser", "open dev.mini.browser/@island"]);
  });

  it("takes the island's place while the window is focused: hidden from screen readers, the island's live region kept", () => {
    on();
    expect(tail()).not.toBeNull();
    expect(must(tail(), "tail").getAttribute("aria-hidden")).toBe("true");
    expect(q("button.island")).toBeNull();
    expect(q('.island-wrap [data-tail], .island-wrap[data-tail]')).not.toBeNull();
    const live = q('[role="status"][aria-live="polite"]');
    expect(live?.textContent).toContain("Tidying");
  });

  it("braids what runs: the Agent's run by name in place of its one line, the download beside it", () => {
    on();
    expect(root.querySelectorAll(".ptail-braid i").length).toBe(2);
    expect(q(".ptail-pill b")?.textContent).toBe("Agent run");
    expect(q(".ptail-line")?.textContent).toBe("Tidy the launch folder · working");
    expect(q(".ptail-more")?.textContent).toBe("+1");
  });

  it("follows the pointer GAP away, parks at the edge of the pane the work is in after 3 s of stillness, and wakes when moved", () => {
    on();
    expect(tailParked.value).toBe(true);
    move(700, 300);
    expect(tailParked.value).toBe(false);
    expect(at()).toEqual({ x: 700 + GAP, y: 300 + GAP });
    act(() => { vi.advanceTimersByTime(PARK_MS - 10); });
    expect(tailParked.value).toBe(false);
    act(() => { vi.advanceTimersByTime(20); });
    expect(tailParked.value).toBe(true);
    expect(must(tail(), "tail").hasAttribute("data-parked")).toBe(true);
    // The pointer is in the right pane, nearer its left edge (the seam) than any other: the tail stands inside it there.
    expect(at().x).toBe(600 + EDGE);
    move(900, 500);
    expect(tailParked.value).toBe(false);
  });

  it("holds still while the pointer reaches for it, so it can be pressed", () => {
    on();
    move(100, 100);
    const was = { ...at() };
    move(106, 105);
    expect(at()).toEqual(was);
    move(400, 120);
    expect(at()).toEqual({ x: 400 + GAP, y: 120 + GAP });
  });

  it("follows the pointer inside an app's frame from the frame's own report, and parks when it leaves the window", () => {
    on();
    fromFrame({ x: 50, y: 60 });
    expect(at()).toEqual({ x: 600 + 50 + GAP, y: 40 + 60 + GAP });
    fromFrame({ out: true });
    expect(tailParked.value).toBe(false);
    act(() => { vi.advanceTimersByTime(OUT_GRACE_MS); });
    expect(tailParked.value).toBe(true);
  });

  it("goes under the caret's line while typing, never over it, and gives the lead back when the pointer moves on", () => {
    on();
    move(100, 100);
    act(() => { caretAt({ x: 300, y: 200, w: 1, h: 18 }); });
    expect(at()).toEqual({ x: 300, y: 200 + 18 + CARET_GAP });
    fromFrame({ caret: { x: 10, y: 20, w: 1, h: 16 } });
    expect(at()).toEqual({ x: 610, y: 40 + 20 + 16 + CARET_GAP });
    move(101, 101);
    expect(at().y).toBe(40 + 20 + 16 + CARET_GAP);
    move(500, 400);
    expect(at()).toEqual({ x: 500 + GAP, y: 400 + GAP });
  });

  it("jumps instead of trailing with reduced motion", () => {
    on();
    expect(must(tail(), "tail").hasAttribute("data-jump")).toBe(false);
    act(() => { applyMotion("reduced"); move(300, 300); });
    expect(must(tail(), "tail").hasAttribute("data-jump")).toBe(true);
  });

  it("unfurls into a menu on press and hold, not on a short press or a drag", () => {
    on();
    const p = must(pill(), "pill");
    fire(p, "pointerdown", { button: 0, pointerType: "mouse", clientX: 10, clientY: 10, pointerId: 1 });
    act(() => { vi.advanceTimersByTime(HOLD_MS - 50); });
    fire(p, "pointerup", { pointerId: 1 });
    act(() => { vi.advanceTimersByTime(HOLD_MS); });
    expect(menu()).toBeNull();
    fire(p, "pointerdown", { button: 0, pointerType: "mouse", clientX: 10, clientY: 10, pointerId: 1 });
    fire(p, "pointermove", { clientX: 30, clientY: 10, pointerId: 1 });
    act(() => { vi.advanceTimersByTime(HOLD_MS); });
    expect(menu()).toBeNull();
    holdOpen();
    expect(menu()?.getAttribute("role")).toBe("menu");
    expect(menu()?.getAttribute("aria-hidden")).toBeNull();
    expect(items()).toEqual(["Stop", "Steer…", "Open", "Open"]);
    expect(document.activeElement?.textContent).toBe("Stop");
  });

  it("unfurls and folds with Shift+Esc, from the shell or from an app's frame, and Escape folds it", () => {
    on();
    shiftEsc();
    expect(menu()).not.toBeNull();
    shiftEsc();
    expect(menu()).toBeNull();
    fromFrame({ unfurl: true });
    expect(menu()).not.toBeNull();
    fire(document.activeElement ?? window, "keydown", { key: "Escape" });
    expect(menu()).toBeNull();
    // The palette's way in.
    act(() => { must(TAIL_COMMANDS[TAIL_UNFURL])(); vi.advanceTimersByTime(1); });
    expect(menu()).not.toBeNull();
  });

  it("Stop is the run's own sidebar Stop, and nothing else", async () => {
    on();
    holdOpen();
    await act(async () => { button("Stop").click(); });
    expect(deps.stop).toHaveBeenCalledWith(RUN);
    expect(deps.steer).not.toHaveBeenCalled();
    expect(menu()).toBeNull();
  });

  it("Steer opens a one-line box whose line goes to that run through the Agent's own steer action", async () => {
    on();
    holdOpen();
    act(() => { button("Steer…").click(); });
    expect(steerBox()?.getAttribute("role")).toBe("dialog");
    expect(menu()).toBeNull();
    const input = must(q<HTMLInputElement>(".ptail-steer input"), "steer input");
    expect(document.activeElement).toBe(input);
    expect(button("Send").disabled).toBe(true);
    act(() => { input.value = "  skip the   archive folder "; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { button("Send").click(); });
    expect(deps.steer).toHaveBeenCalledTimes(1);
    expect(must(deps.steer.mock.calls[0]).slice(0, 2)).toEqual(["r1", "skip the archive folder"]);
    expect(toasts.value.at(-1)?.text).toBe("Sent to the run. It takes it at its next step.");
    expect(steerBox()).toBeNull();
    expect(menu()).toBeNull();
  });

  it("a steer that needs an approval says so and approves nothing; Escape in the box goes back to the menu", async () => {
    on();
    deps.steer.mockImplementation(async () => ({ status: "pending", request: "req_9", expiresAt: 0, invocation: "inv" }));
    holdOpen();
    act(() => { button("Steer…").click(); });
    fire(must(document.activeElement), "keydown", { key: "Escape" });
    expect(steerBox()).toBeNull();
    expect(menu()?.getAttribute("role")).toBe("menu");
    expect((document.activeElement as HTMLElement | null)?.textContent).toBe("Steer…");
    act(() => { button("Steer…").click(); });
    const input = must(q<HTMLInputElement>(".ptail-steer input"), "steer input");
    act(() => { input.value = "stop after step 5"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { button("Send").click(); });
    expect(toasts.value.at(-1)?.text).toBe("This needs your approval. Open Requests to decide.");
    expect(deps.route).not.toHaveBeenCalled();
  });

  it("shows a waiting approval as a mark whose only press opens the approval card", () => {
    islands.value = { ...islands.value, "core.requests": { appId: "core.requests", kind: "needs", text: "Send 1 email to Maya", at: 3, requestId: "q1" } } as never;
    on();
    expect(q(".ptail-mark")).not.toBeNull();
    holdOpen();
    expect(items()).not.toContain("Allow once");
    expect(items()).not.toContain("Allow");
    act(() => { button("Review").click(); });
    expect(deps.route).toHaveBeenCalledWith("open", "core.requests/@island");
    expect(deps.land).not.toHaveBeenCalled();
    expect(menu()).toBeNull();
  });

  it("gives the status back to the island when the window is not focused, and on touch", () => {
    on();
    expect(tailShown.value).toBe(true);
    shiftEsc();
    expect(menu()).not.toBeNull();
    focusedNow = false;
    act(() => { window.dispatchEvent(new Event("blur")); vi.advanceTimersByTime(1); });
    expect(tailOpen.value).toBe(false); // the menu folds at once
    act(() => { vi.advanceTimersByTime(BLUR_GRACE_MS); });
    expect(tailFocused.value).toBe(false);
    expect(tail()).toBeNull();
    expect(q("button.island")).not.toBeNull();
    shiftEsc();
    expect(menu()).toBeNull();
    focusedNow = true;
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(tail()).not.toBeNull();
    act(() => { coarsePointer.value = true; });
    expect(tail()).toBeNull();
    expect(q("button.island")).not.toBeNull();
  });

  it("with the Island app presenting, its docked pill steps aside for the tail, and the quiet Voice pill stays one press away", () => {
    apps.value = [...apps.value, app("dev.mini.voice", "Voice")];
    act(() => { presenter.value = "app"; dock.value = { w: 140, h: 30 }; });
    expect(q('[data-testid="island-rest"]')).toBeNull();
    on();
    expect(tail()).not.toBeNull();
    expect(q('[data-testid="island-rest"]')?.getAttribute("aria-label")).toBe("Start voice");
    // An open card (taller than a pill) is the person's own doing and stays; unfocused, the app's pill is the status again.
    act(() => { dock.value = { w: 360, h: 220 }; });
    expect(q('[data-testid="island-rest"]')).toBeNull();
    act(() => { dock.value = { w: 140, h: 30 }; });
    leave();
    expect(q('[data-testid="island-rest"]')).toBeNull();
  });

  describe("the Voice button in the top bar", () => {
    const voicePill = () => q('[data-testid="island-rest"]');
    const wrap = () => must(q<HTMLElement>(".island-wrap"), "the island's wrap");
    const withVoice = () => act(() => { apps.value = [...apps.value, app("dev.mini.voice", "Voice")]; });
    const idle = () => act(() => { islands.value = {} as never; sidebarEntries.value = []; });

    it("is the same pill, mic and word, while Mini draws the island itself: never an empty pill with a hidden button in it", () => {
      withVoice(); on();
      expect(presenter.value).toBe("builtin"); // the Island app is starting, updating, or not there
      expect(voicePill()?.textContent).toBe("Voice");
      expect(voicePill()?.querySelector("svg")).not.toBeNull();
      expect(wrap().querySelector('[data-rest="hover"]')).toBeNull();
      expect(wrap().style.boxShadow).toBe("none"); // the pill has its own edge: no second one round it
      const was = must(voicePill()).outerHTML;
      act(() => { presenter.value = "app"; dock.value = { w: 140, h: 30 }; });
      expect(must(voicePill()).textContent).toBe("Voice");
      expect(must(voicePill()).className).toBe(must(new DOMParser().parseFromString(was, "text/html").querySelector("button")).className);
    });

    it("always says its word: nothing in the styles waits for the pointer to show it", () => {
      const css = readFileSync(resolve(__dirname, "../styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      const rules = [...css.matchAll(/([^{}]*rest-label[^{}]*)\{([^}]*)\}/g)].map((m) => m[2] ?? "");
      for (const body of rules) expect(body).not.toMatch(/opacity:\s*0|max-width:\s*0/);
      // The band's long rows of buttons never squeeze it to nothing.
      expect(css).toMatch(/\.island\.rest \{[^}]*max-width: none/);
    });

    it("stands alone with nothing running, whether the window has the keyboard or not", () => {
      withVoice(); idle(); on();
      act(() => { presenter.value = "app"; dock.value = { w: 140, h: 30 }; });
      expect(voicePill()).not.toBeNull();
      leave();
      expect(tailShown.value).toBe(false);
      expect(voicePill()).not.toBeNull(); // before: the Island app's "Mini" beside Voice
      act(() => { presenter.value = "builtin"; });
      expect(voicePill()).not.toBeNull();
    });

    it("stays as it is while Mini's own menu bar window is open, and gives the status to the island once the person has left", () => {
      withVoice(); on();
      act(() => { presenter.value = "app"; dock.value = { w: 140, h: 30 }; });
      // The desktop shows the window, which takes the keyboard, and then says so.
      focusedNow = false;
      act(() => { window.dispatchEvent(new Event("blur")); vi.advanceTimersByTime(20); });
      expect(voicePill()).not.toBeNull();
      act(() => { menubarHasPerson.value = true; vi.advanceTimersByTime(BLUR_GRACE_MS * 10); });
      expect(tailShown.value).toBe(true);
      expect(voicePill()).not.toBeNull();
      // Closed, and back in Mini.
      focusedNow = true;
      act(() => { menubarHasPerson.value = false; window.dispatchEvent(new Event("focus")); vi.advanceTimersByTime(BLUR_GRACE_MS * 2); });
      expect(tailShown.value).toBe(true);
      // Opened again, then closed by going to another app.
      focusedNow = false;
      act(() => { window.dispatchEvent(new Event("blur")); menubarHasPerson.value = true; vi.advanceTimersByTime(BLUR_GRACE_MS * 2); });
      act(() => { menubarHasPerson.value = false; vi.advanceTimersByTime(BLUR_GRACE_MS * 2); });
      expect(tailShown.value).toBe(false);
      expect(voicePill()).toBeNull();
      // Opened from another app, it changes nothing in the window behind it either.
      act(() => { menubarHasPerson.value = true; vi.advanceTimersByTime(BLUR_GRACE_MS * 2); });
      expect(tailShown.value).toBe(false);
    });
  });

  it("is not drawn folded while nothing runs, but still unfurls to say so", () => {
    islands.value = {} as never; sidebarEntries.value = [];
    on();
    expect(tail()).toBeNull();
    shiftEsc();
    expect(menu()?.textContent).toContain("Nothing is running or waiting.");
  });

  describe("a hostile frame", () => {
    const frameBox = (f: { x: number; y: number; w: number; h: number } | null) => deps.frameAt?.mockReturnValue(f);

    it("cannot put the tail outside its own frame: a far position is kept inside the frame's rectangle", () => {
      on();
      frameBox({ x: 600, y: 40, w: 300, h: 200 });
      fromFrame({ x: 99_000, y: -99_000 });
      expect(at()).toEqual({ x: 900 + GAP, y: 40 + GAP });
      act(() => { vi.advanceTimersByTime(FRAME_MIN_MS); });
      fromFrame({ caret: { x: 5000, y: 5000, w: 9000, h: 9000 } });
      expect(at().x).toBeLessThanOrEqual(900);
      expect(at().y).toBeGreaterThanOrEqual(40);
    });

    it("cannot move the tail from under a page of the shell: a position where something lies over the frame is dropped", () => {
      on();
      frameBox({ x: 600, y: 40, w: 300, h: 200 });
      fromFrame({ x: 10, y: 10 });
      const first = { ...at() };
      deps.frameShows?.mockReturnValue(false);
      act(() => { vi.advanceTimersByTime(FRAME_MIN_MS); });
      fromFrame({ x: 200, y: 150 });
      fromFrame({ caret: { x: 100, y: 100, w: 1, h: 16 } });
      expect(at()).toEqual(first);
      // Asked about a point of the frame itself, even for a position clamped to its far edge.
      act(() => { vi.advanceTimersByTime(FRAME_MIN_MS); });
      fromFrame({ x: 99_000, y: 99_000 });
      expect(deps.frameShows).toHaveBeenLastCalledWith(expect.any(String), { x: 899, y: 239 });
      deps.frameShows?.mockReturnValue(true);
      act(() => { vi.advanceTimersByTime(FRAME_MIN_MS); });
      fromFrame({ x: 200, y: 150 });
      expect(at()).toEqual({ x: 800 + GAP, y: 190 + GAP });
    });

    it("is heard once per interval: a flood of positions is dropped, not one write each", () => {
      on();
      frameBox({ x: 600, y: 40, w: 300, h: 200 });
      fromFrame({ x: 10, y: 10 });
      const first = { ...at() };
      for (let i = 0; i < 50; i += 1) fromFrame({ x: 20 + i, y: 100 });
      expect(at()).toEqual(first);
      act(() => { vi.advanceTimersByTime(FRAME_MIN_MS); });
      fromFrame({ x: 200, y: 100 });
      expect(at()).toEqual({ x: 800 + GAP, y: 140 + GAP });
    });

    it("cannot unfurl the menu from a frame that is not on screen, or over and over", () => {
      on();
      frameBox(null);
      fromFrame({ unfurl: true });
      expect(tailOpen.value).toBe(false);
      frameBox({ x: 600, y: 40, w: 300, h: 200 });
      fromFrame({ unfurl: true });
      expect(tailOpen.value).toBe(true);
      fromFrame({ unfurl: true });
      expect(tailOpen.value).toBe(true);
      act(() => { vi.advanceTimersByTime(FRAME_UNFURL_MS); });
      fromFrame({ unfurl: true });
      expect(tailOpen.value).toBe(false);
    });

    it("cannot park or move the tail from a frame that is not on screen", () => {
      on();
      move(300, 300);
      frameBox(null);
      fromFrame({ x: 10, y: 10 });
      fromFrame({ out: true });
      act(() => { vi.advanceTimersByTime(OUT_GRACE_MS * 2); });
      expect(tailParked.value).toBe(false);
      expect(at()).toEqual({ x: 300 + GAP, y: 300 + GAP });
    });

    it("cannot make the tail's line long: an app's own line is clipped", () => {
      on();
      islands.value = { "dev.mini.browser": { appId: "dev.mini.browser", kind: "working", text: "x".repeat(5000), at: 1 } } as never;
      sidebarEntries.value = [];
      act(() => { vi.advanceTimersByTime(1); });
      const line = q(".ptail-line")?.textContent ?? "";
      expect(line.length).toBeGreaterThan(0);
      expect(line.length).toBeLessThanOrEqual(LINE_MAX);
    });
  });

  it("sits under a dialog's scrim, so an approval card is never covered or clicked through", () => {
    const css = readFileSync(resolve(__dirname, "pointerTail.css"), "utf8");
    const m = /:root:has\(\.mini-dialog\) \.ptail \{ z-index: (\d+)/.exec(css);
    expect(Number(m?.[1])).toBeLessThan(40);
  });
});
