// @vitest-environment happy-dom
// Flow ONB-15, Replay tour: Settings › General › Welcome tour reads "Replay tour" and starts the tour in place (no
// navigation to first-run setup, nothing saved); the palette lists "Replay tour"; the card walks first run's steps with
// Next and Back, points at the part of the shell it is about, and Escape or Close at any step ends it where it began.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, bootstrap } from "../api/client";
import { apps, layout } from "../state/store";
import { emptyLayout } from "../state/layout";
import { FLOWS } from "../pages/onboarding/logic";
import { TOUR_STEPS, endTour, tourAt, tourCount } from "../state/welcomeTour";
import { General } from "../pages/settings/General";
import { WelcomeTourMount, anchorBox } from "./WelcomeTour";
import { PALETTE_COMMANDS, runCommand } from "./commands";
import { TOUR_REPLAY } from "./tourCommands";

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});

function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`missing: ${what}`);
  return v;
}
let root: HTMLDivElement;
let saves: unknown[];
const props = { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() };
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const card = () => document.querySelector<HTMLElement>(".welcome-tour");
const button = (name: string) => must([...(card()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name), `the ${name} button`);
const press = async (b: HTMLElement) => { await act(async () => { b.click(); }); await settle(); };
const key = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };

beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  saves = [];
  vi.spyOn(api, "coreSettings").mockImplementation(async () => ({}));
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (s: Record<string, unknown>) => { saves.push(s); return {} as never; });
  vi.spyOn(api, "catalog").mockResolvedValue([]);
  apps.value = [];
  layout.value = emptyLayout();
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { endTour(); render(null, root); });
  root.remove();
  for (const el of document.querySelectorAll("[data-test-anchor]")) el.remove();
  vi.restoreAllMocks(); vi.unstubAllGlobals(); props.navigate.mockReset();
});

/** General and the tour's mount, as the frame has them side by side. */
const mount = async () => { await act(async () => { render(h("div", null, h(General, props as never), h(WelcomeTourMount, null)), root); }); await settle(); };

describe("Settings › General › Welcome tour (ONB-15)", () => {
  it("reads Replay tour and starts the tour in place: no navigation, nothing saved", async () => {
    await mount();
    const row = must(root.querySelector<HTMLElement>('[data-setting="welcome-tour"]'), "the Welcome tour row");
    expect(row.querySelector(".su")?.textContent).toMatch(/Nothing is changed or reinstalled/);
    const replay = must([...row.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Replay tour"), "the Replay tour button");
    await press(replay);
    expect(tourAt.value).toBe(0);
    expect(card()?.tagName).toBe("DIALOG");
    expect(card()?.hasAttribute("open")).toBe(true);
    expect(card()?.textContent).toContain(`Tour · 1 of ${FLOWS.me.length}`);
    expect(card()?.textContent).toContain(TOUR_STEPS[0].title);
    expect(props.navigate).not.toHaveBeenCalled();
    expect(saves).toEqual([]);
    // Settings is still there, under the card.
    expect(root.querySelector('[data-setting="welcome-tour"]')).not.toBeNull();
  });

  it("walks every first-run step with Next and Back, then Done ends it and focus goes back to the button", async () => {
    await mount();
    const replay = must([...root.querySelectorAll<HTMLButtonElement>('[data-setting="welcome-tour"] button')].find((b) => b.textContent?.trim() === "Replay tour"), "Replay tour");
    replay.focus();
    await press(replay);
    expect(document.activeElement?.textContent).toBe("Next"); // each step's primary button takes focus
    // Focus stays on Next, so a status line says each new step; the first card is named by the dialog and says nothing more.
    const status = () => card()?.querySelector('[role="status"]')?.textContent ?? "";
    expect(status()).toBe("");
    await press(button("Next"));
    expect(card()?.dataset.step).toBe(TOUR_STEPS[1].id);
    expect(status()).toBe(`${tourCount(1)}. ${TOUR_STEPS[1].title}. ${TOUR_STEPS[1].line}`);
    await press(button("Back"));
    expect(card()?.dataset.step).toBe(TOUR_STEPS[0].id);
    expect(status()).toBe(`${tourCount(0)}. ${TOUR_STEPS[0].title}. ${TOUR_STEPS[0].line}`);
    expect([...(card()?.querySelectorAll("button") ?? [])].some((b) => b.textContent === "Back")).toBe(false); // none on the first card
    const seen: (string | undefined)[] = [];
    for (let i = 0; i < TOUR_STEPS.length - 1; i++) { seen.push(card()?.dataset.step); await press(button("Next")); }
    seen.push(card()?.dataset.step);
    expect(seen).toEqual(FLOWS.me);
    // The last card has no question and no field: only Close, Back and Done.
    expect(card()?.querySelector("input, select, textarea")).toBeNull();
    await press(button("Done"));
    expect(card()).toBeNull();
    expect(tourAt.value).toBeNull();
    expect(document.activeElement).toBe(replay);
    expect(saves).toEqual([]);
  });

  it("does not skip or finish cards when the focused Next or Done receives a held Enter", async () => {
    await mount();
    const replay = must([...root.querySelectorAll<HTMLButtonElement>('[data-setting="welcome-tour"] button')].find((b) => b.textContent?.trim() === "Replay tour"), "Replay tour");
    replay.focus();
    await press(replay);
    const down = (target: HTMLElement, key: string, repeat: boolean) => {
      const event = new KeyboardEvent("keydown", { key, repeat, bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(document.activeElement).toBe(button("Next"));
    expect(down(button("Next"), "Enter", true)).toBe(true);
    expect(down(button("Next"), "Enter", false)).toBe(false);
    expect(down(button("Next"), " ", true)).toBe(false);
    expect(tourAt.value).toBe(0);
    await press(button("Next"));
    expect(tourAt.value).toBe(1);
    expect(down(button("Back"), "Enter", true)).toBe(false);
    for (let i = 1; i < TOUR_STEPS.length - 1; i++) await press(button("Next"));
    expect(document.activeElement).toBe(button("Done"));
    expect(down(button("Done"), "Enter", true)).toBe(true);
    expect(down(button("Done"), "Enter", false)).toBe(false);
    expect(tourAt.value).toBe(TOUR_STEPS.length - 1);
    await press(button("Done"));
    expect(document.activeElement).toBe(replay);
    expect(saves).toEqual([]);
  });

  it("Escape at any step closes it", async () => {
    await mount();
    await press(must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Replay tour"), "Replay tour"));
    await press(button("Next"));
    await press(button("Next"));
    await key("Escape");
    expect(card()).toBeNull();
    expect(tourAt.value).toBeNull();
  });

  it("Close (and the card's close button) at any step closes it", async () => {
    await mount();
    const replay = must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Replay tour"), "Replay tour");
    await press(replay);
    await press(button("Next"));
    await press(button("Close"));
    expect(card()).toBeNull();
    await press(replay);
    await press(button("Close tour"));
    expect(card()).toBeNull();
  });
});

describe("the ring", () => {
  it("rings the part of the shell a card is about when it is on screen, and none when it is not", async () => {
    const apps = document.createElement("div");
    apps.dataset.miniRegion = "shell.sidebar.apps";
    apps.dataset.testAnchor = "";
    apps.getBoundingClientRect = () => ({ left: 10, top: 80, width: 200, height: 300, right: 210, bottom: 380, x: 10, y: 80, toJSON: () => ({}) }) as DOMRect;
    document.body.appendChild(apps);
    expect(anchorBox(['[data-mini-region="shell.sidebar.apps"]'])).toEqual({ left: 10, top: 80, width: 200, height: 300 });
    expect(anchorBox(['[data-mini-region="nowhere"]'])).toBeNull();
    await mount();
    await act(async () => { tourAt.value = TOUR_STEPS.findIndex((s) => s.id === "apps"); }); await settle();
    const ring = must(document.querySelector<HTMLElement>('[data-testid="welcome-tour-ring"]'), "the ring");
    expect(ring.getAttribute("aria-hidden")).toBe("true");
    expect([ring.style.left, ring.style.top, ring.style.width, ring.style.height]).toEqual(["10px", "80px", "200px", "300px"]);
    await act(async () => { tourAt.value = TOUR_STEPS.findIndex((s) => s.id === "team"); }); await settle();
    expect(document.querySelector('[data-testid="welcome-tour-ring"]')).toBeNull();
  });
});

describe("palette: Replay tour", () => {
  it("is listed as Replay tour and starts the tour", async () => {
    const entry = must(PALETTE_COMMANDS.find((c) => c.name === TOUR_REPLAY), "the palette command");
    expect(entry.title).toBe("Replay tour");
    expect(entry.available()).toBe(true);
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => { f(0); return 0; });
    expect(runCommand(TOUR_REPLAY)).toBe(true);
    expect(tourAt.value).toBe(0);
  });
});
