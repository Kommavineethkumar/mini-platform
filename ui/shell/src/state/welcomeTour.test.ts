// @vitest-environment happy-dom
// Replay tour (flow ONB-15): the same steps as a first run, read-only, and a tour that ends where it started.
import { afterEach, describe, expect, it } from "vitest";
import { FLOWS } from "../pages/onboarding/logic";
import { PROGRESS_KEY } from "../pages/onboarding/logic";
import { TOUR_STEPS, endTour, moveTour, startTour, stepTour, tourAt, tourCount } from "./welcomeTour";
import { onboarded } from "./store";

afterEach(() => { endTour(); localStorage.clear(); document.body.innerHTML = ""; });

describe("the tour's steps", () => {
  it("are the steps of a first run on the personal path, in order, each with a card", () => {
    expect(TOUR_STEPS.map((s) => s.id)).toEqual(FLOWS.me);
    for (const s of TOUR_STEPS) {
      expect(s.title.length).toBeGreaterThan(0);
      expect(s.line.length).toBeGreaterThan(0);
    }
  });

  it("ask no question and offer nothing to fill in", () => {
    for (const s of TOUR_STEPS) expect(s.line).not.toMatch(/\?/);
  });

  it("name settings by the path the Settings page has today", () => {
    const line = (id: string) => TOUR_STEPS.find((s) => s.id === id)?.line.replaceAll("\u00a0", " ");
    expect(line("workspace")).toContain("Settings › Accounts › Workspaces");
    expect(line("engine")).toContain("Settings › Advanced › Browser engine");
    expect(line("model")).toContain("Settings › Agent › Models");
  });

  it("count as the mock's eyebrow", () => {
    expect(tourCount(0)).toBe(`Tour · 1 of ${FLOWS.me.length}`);
    expect(tourCount(2, 3)).toBe("Tour · 3 of 3");
  });
});

describe("moveTour", () => {
  it("walks forward, back, and ends after the last card or on close", () => {
    expect(moveTour(0, "next", 3)).toBe(1);
    expect(moveTour(1, "back", 3)).toBe(0);
    expect(moveTour(0, "back", 3)).toBe(0);
    expect(moveTour(2, "next", 3)).toBeNull();
    expect(moveTour(1, "close", 3)).toBeNull();
    expect(moveTour(null, "next", 3)).toBeNull();
  });
});

describe("startTour and stepTour", () => {
  it("runs the tour without touching first-run progress, the onboarded flag or anything stored", () => {
    localStorage.setItem("kept", "1");
    const before = onboarded.value;
    startTour();
    expect(tourAt.value).toBe(0);
    for (let i = 0; i < TOUR_STEPS.length; i++) stepTour("next");
    expect(tourAt.value).toBeNull();
    expect(onboarded.value).toBe(before);
    expect(localStorage.getItem(PROGRESS_KEY)).toBeNull();
    expect(Object.keys(localStorage)).toEqual(["kept"]);
  });

  it("gives focus back to what had it when the tour ends", () => {
    const btn = document.createElement("button");
    document.body.appendChild(btn);
    btn.focus();
    startTour();
    (document.activeElement as HTMLElement | null)?.blur();
    stepTour("close");
    expect(document.activeElement).toBe(btn);
  });

  it("starting again while it runs goes back to the first card", () => {
    startTour();
    stepTour("next");
    startTour();
    expect(tourAt.value).toBe(0);
  });
});
