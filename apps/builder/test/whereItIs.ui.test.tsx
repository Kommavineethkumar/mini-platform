// @vitest-environment happy-dom
// Where this app is (Trail, Labs; ui/WhereItIs.tsx): the app's own chip at the end of the Trail path opens one small panel with a
// row per place (the board, the review session, the sketch), each with exactly one action. It opens from the chip, the focus
// moves in and comes back to the chip, Escape and a press outside close it, Update brings up to date only its own place, and
// with the lab off or no place known the chip stays plain words.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyFrameHidden, setOverlayHold, setOverlayReady, Trail } from "@mini/kit";
import { AroundThisApp } from "../src/ui/AroundThisApp";
import { useWhereItIs, type UseWhereItIs } from "../src/ui/WhereItIs";
import type { WherePlace } from "../src/core/whereItIs";

const PLACES: WherePlace[] = [
  { kind: "board", app: "canvas", name: "Launch board", state: "Shows an older version · 3 notes", action: "update", back: { app: "canvas", params: { go: "f1:3" } }, notes: 3, waiting: 0 },
  { kind: "session", app: "creative", name: "Spring launch review", state: "Shows this version · 1 question waiting", action: "open", back: { app: "creative", params: { session: "s1", title: "Spring launch review", kind: "review" } }, notes: 0, waiting: 1 },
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
const rows = () => [...document.querySelectorAll<HTMLElement>(".bd-where-row")];
const flush = async () => { await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); }); };
const open = async () => { const c = chip(); c?.focus(); await act(async () => { c?.click(); }); await flush(); };
const key = (k: string, target: EventTarget = document.activeElement ?? document.body) =>
  act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

describe("Where this app is: the chip", () => {
  it("with the lab off, the app's chip stays plain words and nothing opens", () => {
    draw({ on: false });
    expect(chip()).toBeNull();
    expect(root.querySelector("li:last-child .mini-trail-chip")?.tagName).toBe("SPAN");
  });

  it("with no place known, the chip stays plain words: no button, no panel", () => {
    draw({ places: [] });
    expect(chip()).toBeNull();
    expect(panel()).toBeNull();
  });

  it("with a place, the chip is a button named for where the app is, and says whether its panel is open", async () => {
    draw();
    expect(chip()?.getAttribute("aria-label")).toBe("Where Tally is");
    expect(chip()?.getAttribute("aria-haspopup")).toBe("dialog");
    expect(chip()?.getAttribute("aria-expanded")).toBe("false");
    expect(chip()?.textContent).toBe("BuilderTally");
    await open();
    expect(chip()?.getAttribute("aria-expanded")).toBe("true");
  });
});

describe("Where this app is: the panel", () => {
  it("opens from the chip as a dialog named for the app, with the focus on the first row's action", async () => {
    draw();
    await open();
    expect(panel()?.getAttribute("aria-label")).toBe("Where Tally is");
    expect(panel()?.querySelector(".bd-where-head")?.textContent).toBe("Where this app is");
    expect(panel()?.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Update the board");
  });

  it("lists one row per place in order, each its name, its state and exactly one action", async () => {
    draw();
    await open();
    expect(rows().map((r) => r.getAttribute("data-place"))).toEqual(["board", "session", "sketch"]);
    expect(rows().map((r) => r.querySelector(".bd-where-name")?.textContent)).toEqual(["Launch board", "Spring launch review", "Tally sketch"]);
    expect(rows().map((r) => r.querySelector(".bd-where-state")?.textContent)).toEqual(["Shows an older version · 3 notes", "Shows this version · 1 question waiting", "Sketched here"]);
    for (const r of rows()) expect(r.querySelectorAll("button")).toHaveLength(1);
    expect(rows().map((r) => r.querySelector("button")?.textContent)).toEqual(["Update", "Open", "Open"]);
    expect(rows().map((r) => r.querySelector("button")?.getAttribute("aria-label"))).toEqual([
      "Update the board", "Open Spring launch review in Creative", "Open Tally sketch in Canvas",
    ]);
    // The app marks are pictures: the words say where.
    for (const r of rows()) expect(r.querySelector(".bd-where-mark")?.getAttribute("aria-hidden")).toBe("true");
    // The panel adds no second primary action anywhere.
    expect(panel()?.querySelectorAll(".btn.primary")).toHaveLength(0);
  });

  it("a row with no way back and nothing to update shows no button at all", async () => {
    draw({ places: [{ kind: "board", app: "canvas", name: "The board", state: "Shows this version", action: null, notes: 0, waiting: 0 }] });
    await open();
    expect(rows()[0]?.querySelectorAll("button")).toHaveLength(0);
    // The focus still moves into the panel.
    expect(panel()?.contains(document.activeElement)).toBe(true);
  });

  it("Update brings up to date only that row's place, and the panel stays with the focus on the row", async () => {
    const [board, session0] = PLACES;
    if (!board || !session0) throw new Error("expected the places");
    const p = draw({ places: [board, { ...session0, action: "update" }] });
    await open();
    const session = rows()[1]?.querySelector<HTMLButtonElement>("button");
    session?.focus();
    await act(async () => { session?.click(); });
    expect(p.onUpdate).toHaveBeenCalledTimes(1);
    expect(p.onUpdate).toHaveBeenCalledWith("creative");
    expect(p.onOpen).not.toHaveBeenCalled();
    expect(panel()).not.toBeNull();
    expect(document.activeElement).toBe(session);
  });

  it("while an Update is on its way, the button says so and a second press does nothing", async () => {
    const p = draw({ busy: true });
    await open();
    const update = rows()[0]?.querySelector<HTMLButtonElement>("button");
    expect(update?.getAttribute("aria-disabled")).toBe("true");
    await act(async () => { update?.click(); });
    expect(p.onUpdate).not.toHaveBeenCalled();
  });

  it("Open opens the place by its way back, closes the panel and gives the chip the focus back", async () => {
    const p = draw();
    await open();
    await act(async () => { rows()[2]?.querySelector<HTMLButtonElement>("button")?.click(); });
    await flush();
    expect(p.onOpen).toHaveBeenCalledWith({ app: "canvas", params: { go: "f9:1" } });
    expect(p.onUpdate).not.toHaveBeenCalled();
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(chip());
    expect(chip()?.getAttribute("aria-expanded")).toBe("false");
  });

  it("Escape closes it and the focus goes back to the chip", async () => {
    draw();
    await open();
    expect(panel()).not.toBeNull();
    key("Escape");
    await flush();
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(chip());
  });

  it("a press outside closes it", async () => {
    draw();
    await open();
    const outside = document.querySelector<HTMLElement>(".mini-menu-backdrop") ?? document.body;
    act(() => { outside.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true })); });
    await flush();
    expect(panel()).toBeNull();
  });

  it("closes by itself when the places go (the lab turned off)", async () => {
    draw();
    await open();
    draw({ on: false });
    await flush();
    expect(panel()).toBeNull();
    expect(chip()).toBeNull();
  });
});

describe("Where this app is: motion", () => {
  it("the rows arrive a beat apart", async () => {
    draw();
    await open();
    expect(document.querySelector(".bd-where")?.hasAttribute("data-still")).toBe(false);
    expect(rows().map((r) => r.style.getPropertyValue("--where-i"))).toEqual(["0", "1", "2"]);
  });

  it("with reduced motion, nothing moves", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    draw();
    await open();
    expect(document.querySelector(".bd-where")?.hasAttribute("data-still")).toBe(true);
  });

  it("in a hidden frame, nothing moves", async () => {
    applyFrameHidden(true);
    draw();
    await open();
    expect(document.querySelector(".bd-where")?.hasAttribute("data-still")).toBe(true);
  });
});

describe("Where this app is: one place updated while another is still behind", () => {
  it("the strip still says what the update did", () => {
    act(() => {
      render(h(AroundThisApp, {
        notes: [], onChange: vi.fn(), onDone: vi.fn(), onLater: vi.fn(),
        inStep: { behind: true, to: ["creative"], said: { text: "Board updated: 1 new.", ok: true, at: 1 }, busy: false, onUpdate: vi.fn() },
      }), root);
    });
    expect(root.querySelector(".bd-around-said")?.textContent).toBe("Board updated: 1 new.");
    // The other place still offers its Update.
    expect(root.querySelector(".bd-around-act")?.getAttribute("aria-label")).toBe("Update the review session");
  });
});
