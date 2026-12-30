// @vitest-environment happy-dom
// Everyone heard (Labs, HeardRing.tsx): the host's private ring, shown only to whoever runs a live session, and its panel's
// gentle actions (the live timer for everyone, a wave to one quieter person, a writing round, hiding it for the session).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EVERYONE_MINUTES, EVERYONE_TIMER } from "../src/heard";
import { HeardChip } from "../src/HeardRing";

const fx = vi.hoisted(() => ({ waves: [] as Array<[string | null, string | null]> }));
vi.mock("../src/PlayLayer", () => ({ sendWave: (_l: unknown, to: string | null, name: string | null) => { fx.waves.push([to, name]); return ""; } }));

const T0 = Date.UTC(2026, 11, 18, 5);
function fakeLive(over: { canControl?: boolean; phase?: "idle" | "live" | "ended"; timer?: boolean } = {}) {
  const setTimer = vi.fn(async () => ({ ok: true as const }));
  const snap = {
    state: { title: "Retro", kind: "retro", host: { id: "me", name: "Asha" }, startedAt: T0, endedAt: null, spotlight: null,
      timer: over.timer ? { label: "Break", startedAt: T0, endsAt: T0 + 60_000 } : null },
    phase: over.phase ?? "live", people: [], hands: [], bursts: [], me: { id: "me", name: "Asha", hand: false, host: true },
    hostHere: true, canStart: false, canControl: over.canControl ?? true, canTakeOver: false,
  };
  return { snapshot: () => snap, subscribe: () => () => {}, setTimer, end: vi.fn(), takeOver: vi.fn(), passHost: vi.fn(), clearTimer: vi.fn(), raiseHand: () => true, react: () => true };
}
const peers = [
  { id: "ben", name: "Ben", role: "editor", hue: 2 },
  { id: "ravi", name: "Ravi", role: "editor", hue: 3 },
  { id: "mei", name: "Mei", role: "editor", hue: 4 },
] as never[];
const me = { id: "me", name: "Asha" };
const card = (who: string, extra: Record<string, unknown> = {}) => ({ t: "card", text: "x", lane: "a", by: { id: who, name: who }, at: T0 + 30_000, ...extra });

let root: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(T0 + 10 * 60_000);
  fx.waves = [];
  localStorage.clear();
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); for (const n of document.querySelectorAll(".mini-portal")) n.remove(); vi.useRealTimers(); });

const chip = () => root.querySelector<HTMLButtonElement>(".heard-chip");
const panel = () => document.querySelector<HTMLElement>(".heard-panel");
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>(".heard-panel button")].find((b) => b.textContent?.trim() === text);

describe("the ring", () => {
  it("shows the host a dot per person, in their colours, with how many have added a card", () => {
    act(() => render(<HeardChip live={fakeLive()} session="s1" entries={[card("me"), card("ben")]} peers={peers} me={me} />, root));
    expect(chip()?.textContent).toBe("2 of 4");
    expect(chip()?.getAttribute("aria-label")).toBe("Everyone heard: 2 of 4 people have added a card. Only you see this.");
    const dots = [...root.querySelectorAll<SVGGElement>(".heard-dot")];
    expect(dots.map((d) => d.dataset.voice)).toEqual(["added", "added", "quiet", "quiet"]);
    expect(dots.filter((d) => d.dataset.peerHue === "2")).toHaveLength(1);
    expect(chip()?.dataset.look).toBe("");
  });

  it("shows nothing to someone who does not run the session, before it starts, or alone", () => {
    act(() => render(<HeardChip live={fakeLive({ canControl: false })} session="s1" entries={[]} peers={peers} me={me} />, root));
    expect(chip()).toBeNull();
    act(() => render(<HeardChip live={fakeLive({ phase: "idle" })} session="s1" entries={[]} peers={peers} me={me} />, root));
    expect(chip()).toBeNull();
    act(() => render(<HeardChip live={fakeLive()} session="s1" entries={[]} peers={[]} me={me} />, root));
    expect(chip()).toBeNull();
  });

  it("stays hidden while names are off", () => {
    act(() => render(<HeardChip live={fakeLive()} session="s1" entries={[card("ben", { anon: true })]} peers={peers} me={me} />, root));
    expect(chip()).toBeNull();
  });

  it("blooms a dot when its person adds their first card", () => {
    const live = fakeLive();
    act(() => render(<HeardChip live={live} session="s1" entries={[]} peers={peers} me={me} />, root));
    act(() => render(<HeardChip live={live} session="s1" entries={[card("ravi")]} peers={peers} me={me} />, root));
    const ravi = [...root.querySelectorAll<SVGGElement>(".heard-dot")].find((d) => d.dataset.peerHue === "3");
    expect(ravi?.dataset.bloom).toBe("");
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(ravi?.dataset.bloom).toBeUndefined();
  });
});

describe("the panel", () => {
  it("says who is quiet, privately, and gives everyone two minutes on the live timer", async () => {
    const live = fakeLive();
    act(() => render(<HeardChip live={live} session="s1" entries={[card("me"), card("ben")]} peers={peers} me={me} wave />, root));
    act(() => { chip()?.click(); });
    expect(panel()?.textContent).toContain("Only you see this");
    expect(panel()?.textContent).toContain("Mei and Ravi have not added anything yet.");
    await act(async () => { button(`Give everyone ${EVERYONE_MINUTES} minutes`)?.click(); });
    expect(live.setTimer).toHaveBeenCalledWith(EVERYONE_MINUTES, EVERYONE_TIMER);
    expect(panel()).toBeNull();
  });

  it.each(["host", "names", "alone", "session", "live", "run", "actor"] as const)("requires a new press after the private panel's %s changes", (change) => {
    const live = fakeLive(), replacement = fakeLive();
    const show = (next = live, session = "s1", entries: readonly unknown[] = [], here = peers, actor = me) => {
      act(() => render(<HeardChip live={next} session={session} entries={entries} peers={here} me={actor} />, root));
    };
    show();
    act(() => { chip()?.click(); });
    expect(panel()).not.toBeNull();
    expect(chip()?.getAttribute("aria-expanded")).toBe("true");
    if (change === "host") {
      live.snapshot().canControl = false;
      show();
      expect(chip()).toBeNull();
      live.snapshot().canControl = true;
      show();
    } else if (change === "names") {
      show(live, "s1", [card("ben", { anon: true })]);
      expect(chip()).toBeNull();
      show();
    } else if (change === "alone") {
      show(live, "s1", [], []);
      expect(chip()).toBeNull();
      show();
    } else if (change === "session") show(live, "s2");
    else if (change === "live") show(replacement);
    else if (change === "run") { live.snapshot().state.startedAt += 60_000; show(); }
    else {
      const actor = { id: "another", name: "Another host" };
      Object.assign(live.snapshot().me, actor);
      live.snapshot().state.host = actor;
      show(live, "s1", [], peers, actor);
    }
    expect(chip()?.getAttribute("aria-expanded")).toBe("false");
    expect(panel()).toBeNull();
    act(() => { chip()?.click(); });
    expect(panel()).not.toBeNull();
    expect(chip()?.getAttribute("aria-expanded")).toBe("true");
    expect(live.setTimer).not.toHaveBeenCalled();
    expect(replacement.setTimer).not.toHaveBeenCalled();
    expect(fx.waves).toEqual([]);
  });

  it("does not offer a second timer while one runs", () => {
    act(() => render(<HeardChip live={fakeLive({ timer: true })} session="s1" entries={[]} peers={peers} me={me} />, root));
    act(() => { chip()?.click(); });
    expect(button(`Give everyone ${EVERYONE_MINUTES} minutes`)).toBeUndefined();
  });

  it("waves at one quieter person, and only them", () => {
    act(() => render(<HeardChip live={fakeLive()} session="s1" entries={[card("ben")]} peers={peers} me={me} wave />, root));
    act(() => { chip()?.click(); });
    act(() => { button("Wave at Ravi")?.click(); });
    expect(fx.waves).toEqual([["ravi", "Ravi"]]);
    expect(button("Waved at Ravi")?.disabled).toBe(true);
    expect(panel()?.textContent).toContain("Only they see it.");
  });

  it("offers a writing round when someone else writes most of the cards", () => {
    const onRound = vi.fn();
    const entries = [card("ben"), card("ben"), card("ben"), card("ben"), card("me"), card("ravi")];
    act(() => render(<HeardChip live={fakeLive()} session="s1" entries={entries} peers={peers} me={me} onRound={onRound} />, root));
    act(() => { chip()?.click(); });
    expect(panel()?.textContent).toContain("Ben has written most of the cards so far.");
    expect(root.querySelector(".heard-dot[data-heavy]")).not.toBeNull();
    act(() => { button("Start a writing round")?.click(); });
    expect(onRound).toHaveBeenCalledOnce();
  });

  it("hides for the rest of the session on this device", () => {
    act(() => render(<HeardChip live={fakeLive()} session="s1" entries={[]} peers={peers} me={me} />, root));
    act(() => { chip()?.click(); });
    act(() => { button("Hide for this session")?.click(); });
    expect(chip()).toBeNull();
    act(() => render(null, root));
    act(() => render(<HeardChip live={fakeLive()} session="s1" entries={[]} peers={peers} me={me} />, root));
    expect(chip()).toBeNull();
    act(() => render(<HeardChip live={fakeLive()} session="s2" entries={[]} peers={peers} me={me} />, root));
    expect(chip()).not.toBeNull();
  });
});
