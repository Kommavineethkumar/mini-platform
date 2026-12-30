// @vitest-environment happy-dom
// Follow the host (Labs) on the screen: whoever runs a live session can have everyone's board follow the card they are on
// and bring everyone to a card; someone following sees whose lead they are on, a ring in the host's colour round the
// host's card, and is let go the moment they reach for the board themselves. Off by default.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { calling, LEAD_ID, leading, type Lead } from "../src/lead";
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

type Row = { id: string; value: unknown; at?: number };
let team = false;
function fakeRoom(list: Row[]) {
  const status: CollabStatus = "live";
  const watch = new Set<() => void>();
  return {
    scope: team ? { kind: "workspace", key: "k", label: { workspace: "k" }, self: by, role: "member", capabilities: { canWrite: true, canArrange: true, canRead: true, isPersonal: false } }
      : { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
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
const ben = { id: "ben", name: "Ben Ade" };
const cardRow = (id: string, text: string): Row => ({ id, value: { t: "card", text, lane: "ideas", by, at: 1 } });
const leadRow = (l: Lead): Row => ({ id: LEAD_ID, value: l });
/** A running session hosted by Ben (on `focus`), seen by me; or hosted by me (on `mine`). */
const hostedByBen = (focus: string | null): Record<string, unknown> => ({
  ...running(false),
  people: [person, { id: "ben", name: "Ben Ade", hue: 1, me: false, host: true, hand: null, reaction: null, focus }],
  state: { title: "Offsite ideas", kind: "brainstorm", host: ben, startedAt: 1, endedAt: null, timer: null, spotlight: null },
});
const hostedByMe = (mine: string | null): Record<string, unknown> => ({ ...running(true), people: [{ ...person, host: true, focus: mine }] });

let root: HTMLDivElement;
let scrolled: string[];
beforeEach(() => {
  vi.useFakeTimers({ now: T0, toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  root = document.body.appendChild(document.createElement("div"));
  fx.snap = idle();
  fx.settings = {};
  fx.listeners.clear();
  scrolled = [];
  Element.prototype.scrollIntoView = function (this: Element) { const id = (this as HTMLElement).dataset?.card; if (id) scrolled.push(id); };
  // Cards have a size here, so the host's ring has somewhere to be.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const card = this.dataset?.card ? Number(this.dataset.card.slice(1)) : 0;
    const y = card * 60;
    return { x: 0, y, left: 0, top: y, right: 200, bottom: y + (this.tagName === "UL" || this.classList.contains("lanes") ? 600 : 48), width: 200, height: this.tagName === "UL" || this.classList.contains("lanes") ? 600 : 48, toJSON() {} } as DOMRect;
  });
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
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const row = () => root.querySelector<HTMLElement>(".lead-row");
const heard = () => [...root.querySelectorAll<HTMLElement>(".lead-row [role=\"status\"], [role=\"status\"].sr-only")].map((s) => s.textContent).join("|");
const cards = [cardRow("c1", "First idea"), cardRow("c2", "Second idea"), cardRow("c3", "Third idea")];

describe("follow the host", () => {
  it("shows nothing while the switch is off, even with a lead in the room", async () => {
    await open({}, [...cards, leadRow(leading(null, true, ben, T0))], hostedByBen("c2"));
    expect(row()).toBeNull();
    expect(root.querySelector(".lead-mark")).toBeNull();
    expect(scrolled).toEqual([]);
  });

  it("gives whoever runs the session a switch to be followed", async () => {
    const room = await open({ labsFollowHost: true }, cards, hostedByMe(null));
    const follow = button("Follow me");
    expect(follow?.getAttribute("aria-pressed")).toBe("false");
    await act(() => { follow?.click(); });
    expect(room.update).toHaveBeenCalledWith(LEAD_ID, expect.objectContaining({ t: "lead", on: true, by, call: 0 }));
  });

  it("brings everyone to the card the host is on, and only once the host is on one", async () => {
    await open({ labsFollowHost: true }, cards, hostedByMe(null));
    expect(button("Bring everyone here")?.disabled).toBe(true);
    await liveIs(hostedByMe("c1"));
    const room = fx.room as ReturnType<typeof fakeRoom>;
    await act(() => { button("Bring everyone here")?.click(); });
    expect(room.update).toHaveBeenCalledWith(LEAD_ID, expect.objectContaining({ call: 1, card: "c1", on: false }));
  });

  it("says when it was by the session's own clock, so a host whose computer is behind still brings everyone", async () => {
    team = true;
    // Ben's card was taken by the portal 45 seconds after what this computer calls now.
    await open({ labsFollowHost: true }, [...cards.slice(1), { ...cardRow("c1", "First idea"), at: T0 + 45_000 }], hostedByMe("c1"));
    team = false;
    const room = fx.room as ReturnType<typeof fakeRoom>;
    await act(() => { button("Bring everyone here")?.click(); });
    const sent = (room.update.mock.calls.at(-1) as unknown as [string, Lead])[1];
    expect(sent.at).toBeGreaterThanOrEqual(T0 + 45_000);
  });

  it("has a follower's board go where the host is, with a ring in the host's colour and name", async () => {
    await open({ labsFollowHost: true }, [...cards, leadRow(leading(null, true, ben, T0))], hostedByBen("c2"));
    expect(row()?.textContent).toContain("Following Ben");
    expect(scrolled).toContain("c2");
    const mark = root.querySelector<HTMLElement>(".lead-mark");
    expect(mark?.textContent).toBe("Ben");
    expect(mark?.dataset.peerHue).toBeDefined();
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    await liveIs(hostedByBen("c3"));
    expect(scrolled.at(-1)).toBe("c3");
  });

  it("lets a follower go the moment they reach for the board, and follow again with one press", async () => {
    await open({ labsFollowHost: true }, [...cards, leadRow(leading(null, true, ben, T0))], hostedByBen("c2"));
    await act(() => { root.querySelector(".lanes")?.dispatchEvent(new Event("pointerdown")); });
    expect(row()?.textContent).toContain("Ben is leading");
    scrolled = [];
    await liveIs(hostedByBen("c3"));
    expect(scrolled).toEqual([]);
    await act(() => { button("Follow again")?.click(); });
    await act(() => { vi.advanceTimersByTime(1); });
    expect(scrolled).toContain("c3");
    expect(row()?.textContent).toContain("Following Ben");
  });

  it("reaches people looking around when the host brings everyone to a card, and says it once", async () => {
    const list = [...cards, leadRow(leading(null, false, ben, T0))];
    const room = await open({ labsFollowHost: true }, list, hostedByBen("c2"));
    expect(row()).toBeNull();
    list[list.length - 1] = leadRow(calling(leading(null, false, ben, T0), "c1", ben, T0));
    await act(() => { room.change(); });
    await act(async () => { await Promise.resolve(); });
    await act(() => { vi.advanceTimersByTime(1); });
    expect(scrolled).toContain("c1");
    expect(heard()).toContain("Ben brought everyone to a card: First idea");
    expect(root.querySelector(".lead-ripple")).not.toBeNull();
  });

  it("never replays an old call, nor follows a lead left by someone who no longer hosts", async () => {
    await open({ labsFollowHost: true }, [...cards, leadRow(calling(leading(null, true, { id: "ana", name: "Ana" }, T0), "c1", { id: "ana", name: "Ana" }, T0 - 60_000))], hostedByBen("c2"));
    expect(row()).toBeNull();
    expect(root.querySelector(".lead-mark")).toBeNull();
    expect(scrolled).toEqual([]);
  });
});
