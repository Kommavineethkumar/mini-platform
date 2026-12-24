// @vitest-environment happy-dom
// Catch me up (Labs) on the screen: walking into a live session late, or coming back after looking away, opens a short
// story with a ribbon of the missed minutes, Take me there and Got it. Off by default: nothing shows.
import type { LiveSession } from "@mini/sdk";
import { createRef, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CatchMeUp, type CatchMeUpProps } from "../src/CatchMeUpPanel";
import { boardOf, type Entry, type Item } from "../src/model";

const fx = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return { ...sdk, mini: { get settings() { return fx.settings; }, on: () => () => {} } };
});

const MIN = 60_000;
const asha = { id: "asha", name: "Asha" };
const T0 = Date.UTC(2026, 11, 18, 9, 0);
const card = (id: string, at: number, lane = "ideas", text = `Card ${id}`): Entry<Item> => ({ id, value: { t: "card", text, lane, by: asha, at } });

function liveAt(startedAt: number | null, spotlight: string | null = null): LiveSession {
  const snap = startedAt === null
    ? { state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }
    : { state: { v: 1, title: "Ideas", kind: "brainstorm", host: asha, startedAt, endedAt: null, timer: null, spotlight }, phase: "live", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false }, hostHere: true, canStart: false, canControl: false, canTakeOver: false };
  return { snapshot: () => snap, subscribe: () => () => {} } as unknown as LiveSession;
}

let host: HTMLElement;
function show(over: Partial<CatchMeUpProps> = {}) {
  const entries = over.entries ?? [];
  const lanes = createRef<HTMLDivElement>();
  const props: CatchMeUpProps = {
    live: null, scope: "k", session: "s1", ready: true, entries, board: boardOf(entries, "brainstorm", "me"), me: "me", veiled: false, round: null,
    peers: [], hues: new Map(), lanesRef: lanes, narrow: false, showLane: vi.fn(), ...over,
  };
  act(() => { render(<div><div ref={lanes}>{props.board.lanes.map((l) => <section class="lane" key={l.lane.id}>{l.cards.map((c) => <button type="button" key={c.id} data-card={c.id}>{c.card.text}</button>)}</section>)}</div><CatchMeUp {...props} /></div>, host); });
  return props;
}
const panel = () => host.querySelector<HTMLElement>(".catchme");
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(T0);
  localStorage.clear();
  fx.settings = { labsCatchMeUp: true };
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  act(() => render(null, host));
  host.remove();
  vi.useRealTimers();
});

describe("catch me up on the screen", () => {
  it("tells someone who walks into a live session late the story so far, once", () => {
    const entries = [card("a", T0 - 9 * MIN), card("b", T0 - 2 * MIN, "shortlist", "Bikes for all")];
    show({ live: liveAt(T0 - 14 * MIN, "b"), entries });
    expect(panel()).toBeNull();
    act(() => { vi.advanceTimersByTime(800); });
    expect(panel()?.querySelector(".catchme-lead")?.textContent).toBe("You're joining 14 minutes in. Here's the story so far.");
    expect(panel()?.textContent).toContain("Asha started it 14 minutes ago and is hosting.");
    expect(panel()?.querySelector(".catchme-now")?.textContent).toContain("Asha is showing “Bikes for all” to everyone.");
    expect(panel()?.querySelectorAll(".catchme-dot")).toHaveLength(2);
    // Got it lets it go; the next visit on this device is not a late arrival.
    act(() => { button("Got it")?.click(); });
    expect(panel()).toBeNull();
    act(() => render(null, host));
    show({ live: liveAt(T0 - 14 * MIN, "b"), entries });
    act(() => { vi.advanceTimersByTime(800); });
    expect(panel()).toBeNull();
  });

  it("brings the card being shown into view and gives it the keyboard", () => {
    const entries = [card("a", T0 - 9 * MIN), card("b", T0 - 2 * MIN, "shortlist", "Bikes for all")];
    const props = show({ live: liveAt(T0 - 14 * MIN, "b"), entries, narrow: true });
    act(() => { vi.advanceTimersByTime(800); });
    act(() => { button("Take me there")?.click(); });
    expect(props.showLane).toHaveBeenCalledWith(1);
    act(() => { vi.advanceTimersByTime(300); });
    expect(document.activeElement?.getAttribute("data-card")).toBe("b");
    expect(panel()).toBeNull();
  });

  it("closed from inside, gives the keyboard back to where it was, else to the board", () => {
    const entries = [card("a", T0 - 9 * MIN), card("b", T0 - 2 * MIN, "shortlist", "Bikes for all")];
    const lanes = createRef<HTMLDivElement>();
    const stand = document.body.appendChild(document.createElement("div"));
    stand.innerHTML = '<section class="lane"><article class="card" tabindex="0"></article></section>';
    lanes.current = stand;
    show({ live: liveAt(T0 - 14 * MIN, "b"), entries, lanesRef: lanes });
    act(() => { vi.advanceTimersByTime(800); });
    const from = host.querySelector<HTMLElement>('[data-card="a"]');
    act(() => { from?.focus(); button("Got it")?.focus(); });
    act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(from);
    // Come in from nowhere (a press on the panel itself): the board's own stop.
    act(() => render(null, host));
    localStorage.clear();
    (document.activeElement as HTMLElement | null)?.blur();
    show({ live: liveAt(T0 - 14 * MIN, "b"), entries, lanesRef: lanes });
    act(() => { vi.advanceTimersByTime(800); });
    act(() => button("Got it")?.focus());
    act(() => button("Got it")?.click());
    expect(panel()).toBeNull();
    expect(document.activeElement?.matches(".card")).toBe(true);
    stand.remove();
  });

  it("catches someone up after the page was hidden for a few minutes, and not after a glance away", () => {
    const entries: Entry<Item>[] = [];
    show({ entries });
    act(() => { vi.advanceTimersByTime(800); });
    const flip = (state: "hidden" | "visible") => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    };
    flip("hidden");
    act(() => { vi.advanceTimersByTime(30_000); });
    flip("visible");
    expect(panel()).toBeNull();
    flip("hidden");
    const away = Date.now();
    act(() => { vi.advanceTimersByTime(6 * MIN); });
    const more = [card("x", away + MIN), card("y", away + 2 * MIN, "decided", "Ship on Friday")];
    show({ entries: more });
    flip("visible");
    expect(panel()?.querySelector(".catchme-lead")?.textContent).toBe("You were away for 6 minutes. Here's what happened.");
    expect(panel()?.textContent).toContain("Decided: “Ship on Friday”.");
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  });

  it("shows nothing while its switch is off", () => {
    fx.settings = {};
    show({ live: liveAt(T0 - 14 * MIN), entries: [card("a", T0 - 9 * MIN)] });
    act(() => { vi.advanceTimersByTime(800); });
    expect(panel()).toBeNull();
    expect(host.querySelector("[role=status]")).toBeNull();
  });
});
