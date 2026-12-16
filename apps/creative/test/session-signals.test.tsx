// @vitest-environment happy-dom
// The board's own live signals: a reaction rising near the board, and raised hands said in words.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BURST_MS, FLOAT_MAX, FLOAT_MS, HandsUp, handsUpText, ReactionFloat, reactedText, STILL_MS } from "../src/liveSignals";
import { requireFixture } from "./requireFixture";

const fx = vi.hoisted(() => ({ level: "full" as "full" | "reduced" | "off" }));
vi.mock("@mini/kit", async original => ({ ...(await original<typeof import("@mini/kit")>()), motionLevel: () => fx.level }));

type Burst = { key: string; kind: "agree" | "love"; id: string; name: string; hue: number | null; me: boolean };
type Hand = { id: string; name: string; me: boolean };

function fakeLive() {
  const subs = new Set<() => void>();
  let snap: Record<string, unknown> = { phase: "live", bursts: [], hands: [] };
  return {
    session: { snapshot: () => snap, subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; } },
    set(patch: { bursts?: Burst[]; hands?: Hand[]; phase?: string }) { snap = { ...snap, ...patch }; act(() => { for (const f of subs) f(); }); },
  };
}

const burst = (key: string, name: string, me = false): Burst => ({ key, kind: "agree", id: name.toLowerCase(), name, hue: 0, me });

let host: HTMLElement;
beforeEach(() => { vi.useFakeTimers(); fx.level = "full"; host = document.createElement("div"); document.body.append(host); });
afterEach(() => { act(() => render(null, host)); host.remove(); vi.useRealTimers(); });

describe("words", () => {
  it("says who reacted in one short line", () => {
    expect(reactedText([])).toBe("");
    expect(reactedText(["Priya"])).toBe("Priya reacted");
    expect(reactedText(["Priya", "Priya", "Sam"])).toBe("Priya and Sam reacted");
    expect(reactedText(["Priya", "Sam", "Lee"])).toBe("3 people reacted");
  });
  it("says the raised hands in words", () => {
    expect(handsUpText(0)).toBe("");
    expect(handsUpText(1)).toBe("1 hand up");
    expect(handsUpText(4)).toBe("4 hands up");
  });
});

describe("ReactionFloat", () => {
  it("floats someone else's reaction, hidden from assistive technology and out of the way of presses", () => {
    const live = fakeLive();
    act(() => render(<ReactionFloat live={live.session as never} />, host));
    expect(host.querySelector(".react-float")).toBeNull();
    live.set({ bursts: [burst("a1", "Priya")] });
    const layer = requireFixture(host.querySelector(".react-float"), "reaction layer");
    expect(layer.getAttribute("aria-hidden")).toBe("true");
    expect(layer.querySelectorAll(".react-float-mark")).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(FLOAT_MS); });
    expect(host.querySelector(".react-float")).toBeNull();
  });

  it("does not float my own reactions or ones already on screen when the board opened", () => {
    const live = fakeLive();
    live.set({ bursts: [burst("old", "Sam")] });
    act(() => render(<ReactionFloat live={live.session as never} />, host));
    live.set({ bursts: [burst("old", "Sam"), burst("m1", "Rico", true)] });
    expect(host.querySelector(".react-float")).toBeNull();
    act(() => { vi.advanceTimersByTime(BURST_MS); });
    expect(host.querySelector('[aria-live="polite"]')?.textContent).toBe("");
  });

  it("keeps at most three on screen and says the burst once, politely", () => {
    const live = fakeLive();
    act(() => render(<ReactionFloat live={live.session as never} />, host));
    live.set({ bursts: [burst("a", "Priya"), burst("b", "Sam")] });
    live.set({ bursts: [burst("a", "Priya"), burst("b", "Sam"), burst("c", "Lee"), burst("d", "Priya")] });
    expect(host.querySelectorAll(".react-float-mark")).toHaveLength(FLOAT_MAX);
    const status = requireFixture(host.querySelector('[aria-live="polite"]'), "polite status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toBe("");
    act(() => { vi.advanceTimersByTime(BURST_MS); });
    expect(status.textContent).toBe("3 people reacted");
  });

  it("under reduced motion shows one still line for two seconds instead of moving marks", () => {
    fx.level = "reduced";
    const live = fakeLive();
    act(() => render(<ReactionFloat live={live.session as never} />, host));
    live.set({ bursts: [burst("a", "Priya")] });
    expect(host.querySelector(".react-float-mark")).toBeNull();
    act(() => { vi.advanceTimersByTime(BURST_MS); });
    expect(host.querySelector(".react-float-line")?.textContent).toBe("Priya reacted");
    expect(host.querySelector('[aria-live="polite"]')?.textContent).toBe("Priya reacted");
    act(() => { vi.advanceTimersByTime(STILL_MS); });
    expect(host.querySelector(".react-float")).toBeNull();
  });
});

describe("HandsUp", () => {
  it("shows 'N hands up' in words while hands are up and goes when they come down", () => {
    const live = fakeLive();
    act(() => render(<HandsUp live={live.session as never} />, host));
    expect(host.querySelector(".hands-up")).toBeNull();
    live.set({ hands: [{ id: "p", name: "Priya", me: false }] });
    expect(host.querySelector(".hands-up")?.textContent).toBe("1 hand up");
    live.set({ hands: [{ id: "p", name: "Priya", me: false }, { id: "s", name: "Sam", me: false }] });
    expect(host.querySelector(".hands-up")?.textContent).toBe("2 hands up");
    live.set({ hands: [] });
    expect(host.querySelector(".hands-up")).toBeNull();
  });

  it("stays away outside a running session", () => {
    const live = fakeLive();
    live.set({ phase: "ended", hands: [{ id: "p", name: "Priya", me: false }] });
    act(() => render(<HandsUp live={live.session as never} />, host));
    expect(host.querySelector(".hands-up")).toBeNull();
  });
});
