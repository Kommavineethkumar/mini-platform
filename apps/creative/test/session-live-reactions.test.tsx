// @vitest-environment happy-dom
// The live bar on the board: within the Simple First budget, the five reactions wait behind one "React" button, a reaction
// sent from that menu reaches the session and the bar, a peer's still floats near the board, and every live control is a
// 44 px target on touch.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveBar, type LiveBurstLike, type LiveReactionLike, type LiveSessionLike, type LiveSnapshotLike } from "@mini/kit";
import { BURST_MS, FLOAT_MS, ReactionFloat } from "../src/liveSignals";

const fx = vi.hoisted(() => ({ level: "full" as "full" | "reduced" | "off" }));
vi.mock("@mini/kit", async (original) => ({ ...(await original<typeof import("@mini/kit")>()), motionLevel: () => fx.level }));

const T0 = 1_700_000_000_000;

/** A running session in memory: a reaction from me or a peer joins the bursts, as the SDK's does. */
function fakeLive(host = false) {
  const subs = new Set<() => void>();
  const me = { id: "rico", name: "Rico", hue: null, me: true, host, hand: null, reaction: null, focus: null };
  let bursts: LiveBurstLike[] = [];
  let n = 0;
  const snap = (): LiveSnapshotLike => ({
    state: { title: "Retro", kind: "retro", host: { id: host ? "rico" : "nova", name: host ? "Rico" : "Nova" }, startedAt: T0, endedAt: null, timer: null, spotlight: null },
    phase: "live", people: [me], hands: [], bursts,
    me: { id: "rico", name: "Rico", hand: false, host }, hostHere: true, canStart: false, canControl: host, canTakeOver: false,
  });
  let current = snap();
  const publish = () => { current = snap(); act(() => { for (const f of subs) f(); }); };
  const add = (kind: LiveReactionLike, who: { id: string; name: string; me: boolean }) => {
    bursts = [...bursts, { key: `k${++n}`, kind, id: who.id, name: who.name, hue: who.me ? null : 1, me: who.me }];
    publish();
  };
  const ok = async () => ({ ok: true as const });
  const session = {
    snapshot: () => current,
    subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
    end: ok, takeOver: ok, passHost: ok, setTimer: ok, clearTimer: ok,
    raiseHand: () => true,
    react: vi.fn((kind: LiveReactionLike) => { add(kind, { id: "rico", name: "Rico", me: true }); return true; }),
  } satisfies LiveSessionLike;
  return { session, peer: (kind: LiveReactionLike, name: string) => add(kind, { id: name.toLowerCase(), name, me: false }) };
}

let root: HTMLElement;
beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); fx.level = "full"; root = document.createElement("div"); root.className = "creative-app"; document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); document.getElementById("mini-overlay-root")?.remove(); vi.useRealTimers(); });

const buttons = () => [...root.querySelectorAll<HTMLButtonElement>(".live-bar button")];
const named = (name: string) => buttons().find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menu"][aria-label="Reactions"] [role="menuitem"]')];

function Board({ live }: { live: LiveSessionLike }) {
  return <><LiveBar session={live} now={T0} /><div class="lane" style={{ position: "relative" }}><ReactionFloat live={live} /></div></>;
}

describe("the live bar on the board", () => {
  it("shows a guest two controls and the host four, never the five reactions in a row", () => {
    const guest = fakeLive();
    act(() => render(<Board live={guest.session} />, root));
    expect(buttons().map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim())).toEqual(["Raise hand", "React"]);
    const host = fakeLive(true);
    act(() => render(<Board live={host.session} />, root));
    expect(buttons().map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim())).toEqual(["Raise hand", "React", "Timer", "End"]);
    expect(buttons().length).toBeLessThanOrEqual(6);
  });

  it("sends a reaction picked from the menu, shows it in the bar, and still floats a peer's", () => {
    const live = fakeLive();
    act(() => render(<Board live={live.session} />, root));
    act(() => { named("React")!.click(); });
    expect(items().map((i) => i.textContent?.replace(/^\S+ /u, ""))).toEqual(["Agree", "Applause", "Love", "Laugh", "Not sure"]);
    act(() => { items().find((i) => i.textContent?.endsWith("Applause"))!.click(); });
    expect(live.session.react).toHaveBeenCalledWith("applause");
    expect(items()).toEqual([]);
    expect(root.querySelector(".live-burst")!.textContent).toBe("👏You: Applause");
    // My own reaction is in the bar, not floated over the board (unchanged).
    expect(root.querySelector(".react-float")).toBeNull();

    live.peer("love", "Priya");
    expect(root.querySelectorAll(".react-float-mark")).toHaveLength(1);
    expect(root.querySelector(".react-float-mark")!.textContent).toBe("❤️");
    act(() => { vi.advanceTimersByTime(FLOAT_MS); });
    expect(root.querySelector(".react-float")).toBeNull();
  });
});

describe("touch targets", () => {
  const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
  it("makes every live bar control and reaction row at least 44 px on a coarse pointer", () => {
    const start = css.indexOf("\n@media (pointer: coarse) {");
    const coarse = css.slice(start, css.indexOf("\n}", start));
    expect(coarse).toMatch(/\.creative-app \.live-bar \.btn, \.mini-menu\[aria-label="Reactions"\] \.mi \{ min-height: 44px; \}/);
  });
});

it.each(["full", "reduced"] as const)("updates the reaction announcement for a separate identical burst with %s motion", level => {
  fx.level = level;
  const live = fakeLive();
  live.peer("love", "Already here");
  act(() => render(<ReactionFloat live={live.session} />, root));
  const region = root.querySelector('[aria-live="polite"]');
  if (!region) throw new Error("Missing announcement region");
  expect(region.textContent).toBe("");
  live.peer("applause", "Priya");
  act(() => { vi.advanceTimersByTime(BURST_MS / 2); });
  live.peer("love", "Priya");
  act(() => { vi.advanceTimersByTime(BURST_MS - 1); });
  expect(region.textContent).toBe("");
  act(() => { vi.advanceTimersByTime(1); });
  expect(region.textContent).toBe("Priya reacted");
  const first = region.firstChild;
  expect(first).not.toBeNull();

  live.peer("laugh", "Priya");
  act(() => { vi.advanceTimersByTime(BURST_MS - 1); });
  expect(region.firstChild).toBe(first);
  act(() => { vi.advanceTimersByTime(1); });
  expect(root.querySelector('[aria-live="polite"]')).toBe(region);
  expect(region.textContent).toBe("Priya reacted");
  expect(region.childNodes).toHaveLength(1);
  expect(region.firstChild).not.toBe(first);
  expect(root.querySelector(".react-float")?.getAttribute("aria-hidden")).toBe("true");
  expect(live.session.react).not.toHaveBeenCalled();
});
