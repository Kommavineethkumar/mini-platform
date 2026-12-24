// @vitest-environment happy-dom
// Waiting room (Labs) in a session: with the switch on, a live session from the Schedule opens on a round table of who is
// here and who is on the way, with the time in the middle; waves and "ready" go out as presence; when the host starts, the
// room plays its opening and gives way to the board. Someone who opens a running session gets one line saying what is
// happening. With the switch off, nothing changes.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Opening } from "../src/model";
import { Session } from "../src/Session";

function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("missing element");
  return v;
}

const fx = vi.hoisted(() => ({
  room: undefined as unknown,
  settings: {} as Record<string, unknown>,
  setLive: vi.fn(),
  start: vi.fn(async () => ({ ok: true })),
  snap: undefined as unknown as Record<string, unknown>,
  listeners: new Set<() => void>(),
  peers: [] as unknown[],
  presenceWatch: new Set<() => void>(),
}));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: {
        scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }),
        onScope: () => () => {},
        room: async () => fx.room,
      },
      get settings() { return fx.settings; },
      on: () => () => {},
      ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => fx.snap,
      subscribe: (f: () => void) => { fx.listeners.add(f); return () => { fx.listeners.delete(f); }; },
      close() {},
      start: fx.start,
      setLive: fx.setLive,
      spotlight: vi.fn(async () => ({ ok: true })),
      lookAt: vi.fn(),
      end: vi.fn(async () => ({ ok: true })),
      takeOver: vi.fn(async () => ({ ok: true })),
      passHost: vi.fn(async () => ({ ok: true })),
      setTimer: vi.fn(async () => ({ ok: true })),
      clearTimer: vi.fn(async () => ({ ok: true })),
      raiseHand: vi.fn(() => true),
      react: vi.fn(() => true),
    }),
  };
});

const by = { id: "me", name: "Rico" };
const me = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
const idle = (): Record<string, unknown> => ({
  state: null, phase: "idle", people: [me], hands: [], bursts: [],
  me: { id: "me", name: "Rico", hand: false, host: false },
  hostHere: false, canStart: true, canControl: false, canTakeOver: false,
});
const hosting = (spotlight: string | null = null): Record<string, unknown> => ({
  ...idle(), phase: "live", canStart: false, canControl: true,
  state: { title: "Offsite ideas", kind: "brainstorm", host: { id: "me", name: "Rico" }, startedAt: 1, endedAt: null, timer: null, spotlight },
  me: { id: "me", name: "Rico", hand: false, host: true },
});

type Row = { id: string; value: unknown; pending?: boolean };

function fakeRoom(entries: Row[]) {
  type Listener = (e: { status: CollabStatus }) => void;
  const watch = new Set<Listener>();
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by },
    status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => fx.peers,
    setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: Listener) {
      if (event === "presence") { fx.presenceWatch.add(cb as () => void); return () => { fx.presenceWatch.delete(cb as () => void); }; }
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb({ status }); },
    get: (id: string) => entries.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 16, 15, 0);
const tom = { id: "tom", name: "Tom Vega" };
const ana = { id: "ana", name: "Ana" };
const fromSchedule: Opening = { session: "x1", title: "Offsite ideas", kind: "brainstorm", starts: T0, ends: T0 + 30 * MIN, host: tom, invited: [by, ana] };

let root: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers({ now: T0 - 12 * MIN, toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  root = document.body.appendChild(document.createElement("div"));
  fx.snap = idle();
  fx.listeners.clear();
  fx.peers = [];
  fx.settings = { labsLobby: true };
  fx.setLive.mockClear();
  fx.start.mockClear();
});
afterEach(async () => {
  vi.useRealTimers();
  await act(() => render(null, root));
  root.remove();
});

async function open(opening: Opening) {
  fx.room = fakeRoom([]);
  await act(async () => { render(<Session opening={opening} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}
const live = (snap: Record<string, unknown>) => act(() => { fx.snap = snap; for (const f of fx.listeners) f(); });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const lobby = () => root.querySelector<HTMLElement>("section.lobby");
const seat = (id: string) => [...root.querySelectorAll<HTMLElement>(".lobby-seat")].find((s) => s.textContent?.includes(id));
const anaHere = { id: "ana", name: "Ana", hue: 2, me: false, host: false, hand: null, reaction: null, focus: null };
const tomHere = { id: "tom", name: "Tom Vega", hue: 3, me: false, host: false, hand: null, reaction: null, focus: null };

describe("with the switch on", () => {
  it("opens on the table: me here, the host and Ana on the way, the minutes in the middle", async () => {
    await open(fromSchedule);
    expect(root.querySelector("section.start")).toBeNull();
    expect(lobby()).not.toBeNull();
    expect(lobby()?.dataset.clock).toBe("early");
    expect(root.querySelector(".lobby-figure")?.textContent).toBe("12");
    expect(root.querySelector(".lobby-when")?.textContent).toBe("Starts in 12 min");
    expect(seat("Tom")?.dataset.state).toBe("coming");
    expect(seat("Tom")?.dataset.host).toBe("");
    expect(seat("Ana")?.dataset.ring).toBe("out");
    expect(root.querySelector(".lobby-line")?.textContent).toBe("Tom hosts this session and isn't here yet.");
    expect(root.querySelector(".lobby-count")?.textContent).toContain("1 here · 2 on the way");
    // Not the host, and the host is named: I can say I'm ready, not start it before the time.
    const buttons = [...root.querySelectorAll<HTMLButtonElement>(".lobby-actions button")].map((b) => b.textContent);
    expect(buttons).toEqual(["I'm ready"]);
  });

  it("moves a seat in when the person comes in, says so once, and lets me wave at them", async () => {
    await open(fromSchedule);
    await live({ ...idle(), people: [me, anaHere] });
    expect(seat("Ana")?.dataset.state).toBe("here");
    expect(seat("Ana")?.dataset.ring).toBe("in");
    expect(root.querySelector(".lobby [role=status]")?.textContent).toBe("Ana is here.");
    const wave = must(seat("Ana")?.querySelector<HTMLButtonElement>("button.lobby-seat-btn"));
    await act(() => { wave.click(); });
    expect(fx.setLive).toHaveBeenLastCalledWith({ "creative.lobby": { wave: { to: "ana", at: T0 - 12 * MIN } } });
    expect(seat("Ana")?.querySelector(".lobby-wave")).not.toBeNull();
    expect(root.querySelector(".lobby [role=status]")?.textContent).toBe("You waved at Ana.");
    // A second press straight away is not a second wave.
    await act(() => { wave.click(); });
    expect(fx.setLive).toHaveBeenCalledTimes(1);
  });

  it("puts a check on my seat when I'm ready, and takes it off again", async () => {
    await open(fromSchedule);
    const ready = () => must(root.querySelector<HTMLButtonElement>(".lobby-readyBtn"));
    await act(() => { ready().click(); });
    expect(fx.setLive).toHaveBeenLastCalledWith({ "creative.lobby": { ready: true } });
    expect(ready().getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector(".lobby-seat[data-me] .lobby-ready")).not.toBeNull();
    await act(() => { ready().click(); });
    expect(fx.setLive).toHaveBeenLastCalledWith(null);
    await act(() => { ready().click(); });
    // When the session starts, the room goes and what I said there is withdrawn.
    await live({ ...hosting(), me: { id: "me", name: "Rico", hand: false, host: false }, state: { ...(hosting().state as object), host: { id: "tom", name: "Tom Vega" } } });
    await wait(1000);
    expect(lobby()).toBeNull();
    expect(fx.setLive).toHaveBeenLastCalledWith(null);
  });

  it("shows a wave at me on the waver's seat and reads it out, once; an old wave on arrival is not news", async () => {
    const anaPeer = (at: number) => ({ id: "ana", name: "Ana", role: "editor", session: "s-ana", hue: 2, at: 1, live: { "creative.lobby": { wave: { to: "me", at } } } });
    fx.peers = [anaPeer(1)];
    await open(fromSchedule);
    await live({ ...idle(), people: [me, anaHere] });
    expect(seat("Ana")?.querySelector(".lobby-wave")).toBeNull();
    const presence = (peers: unknown[]) => act(() => { fx.peers = peers; for (const f of fx.presenceWatch) f(); });
    await presence([anaPeer(2)]);
    expect(seat("Ana")?.querySelector(".lobby-wave")).not.toBeNull();
    expect(root.querySelector(".lobby [role=status]")?.textContent).toBe("Ana waved at you.");
    await wait(3000);
    expect(seat("Ana")?.querySelector(".lobby-wave")).toBeNull();
    await presence([anaPeer(2)]);
    expect(seat("Ana")?.querySelector(".lobby-wave")).toBeNull();
  });

  it("gives someone else a way to start once it's time and the host has not come", async () => {
    await open(fromSchedule);
    expect(root.querySelector(".lobby-instead")).toBeNull();
    await wait(12 * MIN);
    expect(lobby()?.dataset.clock).toBe("now");
    expect(root.querySelector(".lobby-line")?.textContent).toBe("Waiting for Tom, who hosts this session.");
    expect(root.querySelector(".lobby-instead")?.textContent).toBe("Start without Tom");
    await act(() => { must(root.querySelector<HTMLButtonElement>(".lobby-instead")).click(); });
    expect(fx.start).toHaveBeenCalledTimes(1);
  });

  it("plays the opening when the host starts, then gives way to the board, and withdraws what I said", async () => {
    await open({ ...fromSchedule, host: by });
    expect(root.querySelector(".lobby-start")?.textContent).toContain("Start session");
    await act(() => { must(root.querySelector<HTMLButtonElement>(".lobby-start")).click(); });
    expect(fx.start).toHaveBeenCalledTimes(1);
    await live({ ...hosting(), people: [{ ...me }] });
    expect(lobby()?.hasAttribute("data-opening")).toBe(true);
    expect(root.querySelector(".lobby-kicker")?.textContent).toBe("Starting");
    expect(root.querySelector(".lobby-when")?.textContent).toBe("Rico started the session");
    await wait(1000);
    expect(lobby()).toBeNull();
    // Nothing was said in the room, so my live extras were never touched.
    expect(fx.setLive).not.toHaveBeenCalled();
  });

  it("tells someone who walks into a running session what is happening, once, until they close it", async () => {
    vi.setSystemTime(T0 + 9 * MIN);
    fx.snap = { ...hosting(), me: { id: "me", name: "Rico", hand: false, host: false }, canControl: false,
      state: { ...(hosting().state as object), host: { id: "tom", name: "Tom Vega" }, startedAt: T0 }, people: [me, tomHere, anaHere], hands: [{ id: "ana" }] };
    await open(fromSchedule);
    expect(lobby()).toBeNull();
    const late = root.querySelector<HTMLElement>(".late-in");
    expect(late?.textContent).toContain("Tom started this session 9 min ago.");
    expect(late?.textContent).toContain("3 people are here.");
    expect(late?.textContent).toContain("One hand is up.");
    await act(() => { must(late?.querySelector<HTMLButtonElement>("button")).click(); });
    expect(root.querySelector(".late-in")).toBeNull();
  });
});

describe("with the switch off", () => {
  it("keeps the start section and shows no table", async () => {
    fx.settings = {};
    await open(fromSchedule);
    expect(root.querySelector("section.start")).not.toBeNull();
    expect(lobby()).toBeNull();
    expect(fx.setLive).not.toHaveBeenCalled();
  });
});
