// @vitest-environment happy-dom
// Give the floor (Labs) on the screen: whoever runs a live session hands the floor to one person, raised hands first;
// everyone sees whose turn it is and for how long; a quiet room rests its reactions and lets them go together for the
// speaker when they pass the floor back. Off by default.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FLOOR_ID, giving, handedBack, type Floor } from "../src/floor";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({
  room: undefined as unknown,
  snap: undefined as unknown as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  listeners: new Set<() => void>(),
  live: undefined as unknown as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; },
      on: () => () => {},
      ui: { setTitle: () => {} },
    },
    liveSession: () => {
      fx.live = {
        start: vi.fn(async () => ({ ok: true })), spotlight: vi.fn(async () => ({ ok: true })), end: vi.fn(async () => ({ ok: true })),
        takeOver: vi.fn(async () => ({ ok: true })), passHost: vi.fn(async () => ({ ok: true })),
        setTimer: vi.fn(async () => ({ ok: true })), clearTimer: vi.fn(async () => ({ ok: true })),
        raiseHand: vi.fn(() => true), react: vi.fn(() => true), lookAt: vi.fn(),
      };
      return {
        ...fx.live,
        snapshot: () => fx.snap,
        subscribe: (f: () => void) => { fx.listeners.add(f); return () => { fx.listeners.delete(f); }; },
        close() {},
      };
    },
  };
});

const by = { id: "me", name: "Rico" };
const person = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
const idle = (): Record<string, unknown> => ({
  state: null, phase: "idle", people: [person], hands: [], bursts: [],
  me: { id: "me", name: "Rico", hand: false, host: false },
  hostHere: false, canStart: true, canControl: false, canTakeOver: false,
});
const running = (host: boolean): Record<string, unknown> => ({
  ...idle(), phase: "live", canStart: false, canControl: host,
  state: { title: "Offsite ideas", kind: "brainstorm", host: host ? by : { id: "ben", name: "Ben" }, startedAt: 1, endedAt: null, timer: null, spotlight: null },
  me: { id: "me", name: "Rico", hand: false, host },
});

type Row = { id: string; value: unknown };
function fakeRoom(list: Row[]) {
  const status: CollabStatus = "live";
  const watch = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb(); },
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

const T0 = Date.UTC(2026, 11, 18, 10, 0);
const hana = { id: "hana", name: "Hana Ito" };
const ben = { id: "ben", name: "Ben Ade" };
const benLive = { id: "ben", name: "Ben Ade", hue: 1, me: false, host: false, hand: null as number | null, reaction: null, focus: null };
const floorRow = (f: Floor): Row => ({ id: FLOOR_ID, value: f });
/** A running session hosted by me, with Ben (hand up or not) and Ana here. */
const hostedByMe = (benHand: number | null = null): Record<string, unknown> => ({
  ...running(true),
  people: [{ ...person, host: true }, { ...benLive, hand: benHand }, { ...benLive, id: "ana", name: "Ana", hue: 2 }],
});
/** A running session hosted by Hana, seen by me. */
const hostedByHana = (bursts: unknown[] = []): Record<string, unknown> => ({
  ...running(false),
  people: [{ ...benLive, id: "hana", name: "Hana Ito", host: true }, person, benLive],
  state: { title: "Offsite ideas", kind: "brainstorm", host: hana, startedAt: 1, endedAt: null, timer: null, spotlight: null },
  bursts,
});
const burst = (key: string, kind: string, id = "ana") => ({ key, kind, id, name: "Ana", hue: 2, me: false });

let root: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers({ now: T0, toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  root = document.body.appendChild(document.createElement("div"));
  fx.snap = idle();
  fx.settings = {};
  fx.listeners.clear();
  Element.prototype.scrollIntoView = () => {};
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await act(() => render(null, root));
  root.remove();
});

async function open(settings: Record<string, unknown>, list: Row[], snap: Record<string, unknown>) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  fx.snap = snap;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  await act(() => { vi.advanceTimersByTime(1); });
  return fx.room as ReturnType<typeof fakeRoom>;
}
async function liveIs(snap: Record<string, unknown>) {
  fx.snap = snap;
  await act(() => { for (const f of [...fx.listeners]) f(); });
  await act(() => { vi.advanceTimersByTime(1); });
}
async function roomIs(room: ReturnType<typeof fakeRoom>, list: Row[], f: Floor) {
  list[list.length - 1] = floorRow(f);
  await act(() => { room.change(); });
  await act(async () => { await Promise.resolve(); });
  await act(() => { vi.advanceTimersByTime(1); });
}
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const menuItem = (text: string) => [...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemcheckbox]")].find((b) => b.textContent?.includes(text));
const bar = () => root.querySelector<HTMLElement>(".floor-bar");
const heard = () => [...root.querySelectorAll<HTMLElement>(".floor-row [role=\"status\"]")].map((s) => s.textContent).join("|");
const app = () => root.querySelector<HTMLElement>(".creative-app");

describe("give the floor", () => {
  it("shows nothing while the switch is off, even with someone holding the floor", async () => {
    await open({}, [floorRow(giving(person, true, hana, T0))], hostedByHana());
    expect(root.querySelector(".floor-row")).toBeNull();
    expect(app()?.hasAttribute("data-floor-quiet")).toBe(false);
  });

  it("lets whoever hosts give the floor, raised hands first, with the room quiet by default", async () => {
    const room = await open({ labsGiveFloor: true }, [], hostedByMe(T0 - 5000));
    await act(() => { button("Give the floor")?.click(); });
    expect(menuItem("Ben Ade (hand up)")).toBeDefined();
    await act(() => { menuItem("Ben Ade")?.click(); });
    expect(room.update).toHaveBeenCalledWith(FLOOR_ID, expect.objectContaining({ t: "floor", who: ben, quiet: true }));
  });

  it("shows everyone whose turn it is and for how long, and lets the speaker pass it back", async () => {
    const list: Row[] = [floorRow(giving(person, true, hana, T0))];
    const room = await open({ labsGiveFloor: true }, list, hostedByHana());
    expect(bar()?.textContent).toContain("You have the floor");
    expect(bar()?.textContent).toContain("0:00");
    expect(bar()?.textContent).toContain("The room is quiet");
    await act(() => { vi.advanceTimersByTime(65_000); });
    expect(bar()?.textContent).toContain("1:05");
    expect(app()?.hasAttribute("data-floor-quiet")).toBe(true);
    await act(() => { button("Pass it back")?.click(); });
    expect(room.update).toHaveBeenCalledWith(FLOOR_ID, expect.objectContaining({ who: null }));
  });

  it("puts your raised hand down when the floor comes to you, and leaves it up while it goes to someone else", async () => {
    const up = () => ({ ...hostedByHana(), me: { id: "me", name: "Rico", hand: true, host: false } });
    const list: Row[] = [floorRow(giving(ben, true, hana, T0))];
    const room = await open({ labsGiveFloor: true }, list, up());
    expect(fx.live.raiseHand).not.toHaveBeenCalled();
    await roomIs(room, list, giving(person, true, hana, T0 + 1000));
    expect(bar()?.textContent).toContain("You have the floor");
    expect(fx.live.raiseHand).toHaveBeenCalledTimes(1);
    expect(fx.live.raiseHand).toHaveBeenCalledWith(false);
  });

  it("saves the room's reactions while it is quiet, and lets them go together for the speaker", async () => {
    const list: Row[] = [floorRow(giving(ben, true, hana, T0))];
    const room = await open({ labsGiveFloor: true }, list, hostedByHana());
    expect(bar()?.textContent).toContain("Ben has the floor");
    expect(button("Pass it back")).toBeUndefined();
    await liveIs(hostedByHana([burst("a", "applause"), burst("b", "applause"), burst("c", "agree"), burst("d", "agree", "ben")]));
    await roomIs(room, list, handedBack(giving(ben, true, hana, T0), ben, T0 + 1000));
    expect(bar()).toBeNull();
    expect(app()?.hasAttribute("data-floor-quiet")).toBe(false);
    const wave = root.querySelector<HTMLElement>(".floor-wave");
    expect(wave?.textContent).toContain("3 reactions for Ben");
    expect(heard()).toContain("Ben handed the floor back.");
    await act(() => { vi.advanceTimersByTime(5000); });
    expect(root.querySelector(".floor-wave")).toBeNull();
  });

  it("ignores a floor left by someone who no longer hosts", async () => {
    await open({ labsGiveFloor: true }, [floorRow(giving(ben, true, { id: "old", name: "Old Host" }, T0))], hostedByHana());
    expect(bar()).toBeNull();
    expect(app()?.hasAttribute("data-floor-quiet")).toBe(false);
  });
});
