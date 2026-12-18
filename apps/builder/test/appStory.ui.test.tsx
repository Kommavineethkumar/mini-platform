// @vitest-environment happy-dom
// The story so far in Where this app is (Trail, Labs; ui/WhereItIs.tsx, core/whereItIs.ts `appStory`): under the rows, "How it got
// here" tells how the app got here: the trail it came with (dated by its stops), the board and the review session it went to, and
// on top who is in the talk now when Creative counted someone. Collapsed by default, remembered on this device; each step opens its
// place through Builder's re-checked way back and closes the panel, as the rows do.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyFrameHidden, keepTrailStoryOpen, setOverlayHold, setOverlayReady, Trail, type TrailStop } from "@mini/kit";
import { useWhereItIs, type UseWhereItIs } from "../src/ui/WhereItIs";
import type { WherePlace } from "../src/core/whereItIs";

const PLACES: WherePlace[] = [
  { kind: "board", app: "canvas", name: "Launch board", state: "Sent an older version · 3 notes", action: "update", back: { app: "canvas", params: { go: "f1:3" } }, notes: 3, waiting: 0 },
  { kind: "session", app: "creative", name: "Spring launch review", state: "Sent this version · 1 question waiting", action: "open", back: { app: "creative", params: { session: "s1", title: "Spring launch review", kind: "review" } }, notes: 0, waiting: 1 },
  { kind: "sketch", app: "canvas", name: "Tally sketch", state: "Sketched here", action: "open", back: { app: "canvas", params: { go: "f9:1" } }, notes: 0, waiting: 0 },
];

let root: HTMLElement;
let tick = 0;
// The window's popup manager is shared: a press that closed a panel swallows a click for a moment, so each test gets its own time.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_800_000_000_000 + ++tick * 5000);
  root = document.createElement("div");
  document.body.appendChild(root);
  document.documentElement.setAttribute("data-motion", "full");
  document.documentElement.lang = "en";
  keepTrailStoryOpen("app", false);
});
afterEach(() => {
  vi.useRealTimers();
  act(() => { render(null, root); });
  root.remove();
  document.getElementById("mini-overlay-root")?.remove();
  document.documentElement.removeAttribute("data-motion");
  applyFrameHidden(false);
  setOverlayHold(null);
  setOverlayReady(null);
});

type Over = Partial<UseWhereItIs>;
function Harness(o: UseWhereItIs) {
  const where = useWhereItIs(o);
  return h("div", null,
    h(Trail, { stops: [{ app: "Canvas", title: "Launch board", onOpen: () => {} }], here: { app: "Builder", title: "Tally", ...(where.chip ? { open: where.chip } : {}) } }),
    where.sheet);
}
function draw(o: Over = {}) {
  const p: UseWhereItIs = { on: true, name: "Tally", places: PLACES, onUpdate: vi.fn(), onOpen: vi.fn(), ...o };
  act(() => { render(h(Harness, p), root); });
  return p;
}
const chip = () => root.querySelector<HTMLButtonElement>("li:last-child button.mini-trail-chip");
const panel = () => document.querySelector<HTMLElement>('[role="dialog"]');
const flush = async () => { await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); }); };
const open = async () => { const c = chip(); c?.focus(); await act(async () => { c?.click(); }); await flush(); };
const key = (k: string, target: EventTarget = document.activeElement ?? document.body) =>
  act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });


const TRAIL: TrailStop[] = [{ from: "canvas", title: "Launch board", at: 0, back: { go: "f9:1" } }];

describe("Where this app is: the story so far", () => {
  it("is collapsed under the rows; open, it tells the trail and the places, newest first, with a time only where one was kept", async () => {
    const at = Date.now() - 2 * 3_600_000;
    draw({ trail: [{ ...TRAIL[0], at } as TrailStop] });
    await open();
    const toggle = panel()?.querySelector<HTMLButtonElement>(".mini-trail-story-toggle");
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => { toggle?.click(); });
    const steps = [...document.querySelectorAll<HTMLElement>(".mini-trail-story-step")];
    expect(steps.map((s) => [s.dataset.app, s.querySelector(".mini-trail-story-text")?.textContent, s.querySelector("time")?.textContent ?? null])).toEqual([
      ["creative", "Sent to Spring launch review in Creative", null],
      ["canvas", "Put on Launch board", null],
      ["canvas", "Sent from Launch board to Builder", "2 hours ago"],
    ]);
    expect(steps.map((s) => s.hasAttribute("data-handoff"))).toEqual([true, false, false]);
    expect(document.querySelector(".mini-trail-story-list")?.getAttribute("aria-label")).toBe("How it got here, newest first");
  });

  it("a step's Open goes through the row's way back and closes the panel", async () => {
    const p = draw({ trail: TRAIL });
    await open();
    await act(async () => { panel()?.querySelector<HTMLButtonElement>(".mini-trail-story-toggle")?.click(); });
    const opens = [...document.querySelectorAll<HTMLButtonElement>(".mini-trail-story-act")];
    expect(opens.map((b) => b.getAttribute("aria-label"))).toEqual(["Open Spring launch review in Creative", "Open Launch board in Canvas", "Open Launch board in Canvas"]);
    await act(async () => { opens[2]?.click(); });
    await flush();
    expect(p.onOpen).toHaveBeenCalledWith({ app: "canvas", params: { go: "f9:1" } });
    expect(panel()).toBeNull();
  });

  it("remembers that it was left open on this device", async () => {
    draw({ trail: TRAIL });
    await open();
    await act(async () => { panel()?.querySelector<HTMLButtonElement>(".mini-trail-story-toggle")?.click(); });
    key("Escape");
    await flush();
    await open();
    expect(panel()?.querySelector(".mini-trail-story-toggle")?.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelectorAll(".mini-trail-story-step")).toHaveLength(3);
  });

  it("every step has its moment: the board and the session dated by when they were sent, each confirmed Update a step with its Open", async () => {
    const t = Date.now();
    const p = draw({ trail: [{ ...TRAIL[0], at: t - 3 * 3_600_000 } as TrailStop], sent: { canvas: { sentAt: t - 2 * 3_600_000, updatedAt: [t - 5 * 60_000] }, creative: { sentAt: t - 3_600_000 } } });
    await open();
    await act(async () => { panel()?.querySelector<HTMLButtonElement>(".mini-trail-story-toggle")?.click(); });
    const steps = [...document.querySelectorAll<HTMLElement>(".mini-trail-story-step")];
    expect(steps.map((s) => [s.querySelector(".mini-trail-story-text")?.textContent, s.querySelector("time")?.textContent ?? null])).toEqual([
      ["Updated Launch board in Canvas", "5 minutes ago"],
      ["Sent to Spring launch review in Creative", "1 hour ago"],
      ["Put on Launch board", "2 hours ago"],
      ["Sent from Launch board to Builder", "3 hours ago"],
    ]);
    // The newest step is the Update, from Canvas, after a hand-off from Creative's step below it.
    expect(steps[0]?.getAttribute("aria-current")).toBe("step");
    expect(steps[0]?.dataset.app).toBe("canvas");
    expect(steps[0]?.hasAttribute("data-handoff")).toBe(true);
    expect(steps[0]?.querySelector("time")?.getAttribute("dateTime")).toBe(new Date(t - 5 * 60_000).toISOString());
    const update = steps[0]?.querySelector<HTMLButtonElement>(".mini-trail-story-act");
    expect(update?.getAttribute("aria-label")).toBe("Open Launch board in Canvas");
    await act(async () => { update?.click(); });
    await flush();
    expect(p.onOpen).toHaveBeenCalledWith({ app: "canvas", params: { go: "f1:3" } });
    expect(panel()).toBeNull();
  });

  it("puts who is in the talk now on top, as Creative counted it", async () => {
    const talk: WherePlace = { kind: "talk", app: "creative", name: "Talk about the differences", state: "Review started in Creative", action: "open",
      back: { app: "creative", params: { session: "t1", title: "Talk", kind: "review" } }, notes: 0, waiting: 0 };
    draw({ places: [...PLACES, talk], live: { key: "abcdefgh12345678", ask: async () => 3 } });
    await open();
    await flush();
    await act(async () => { panel()?.querySelector<HTMLButtonElement>(".mini-trail-story-toggle")?.click(); });
    const first = document.querySelector<HTMLElement>(".mini-trail-story-step");
    expect(first?.querySelector(".mini-trail-story-text")?.textContent).toBe("Live in Creative · 3 here");
    expect(first?.hasAttribute("data-live")).toBe(true);
    expect(first?.getAttribute("aria-current")).toBe("step");
  });
});
