// @vitest-environment happy-dom
// Welcome home (Labs) on the screen: the greeting and its one sentence, the sessions on now as tiles, and a template that
// starts a session with its cards in their lanes. Off by default: Home is as it was.
import type { CollabStatus } from "@mini/sdk";
import type { CollabRoomState } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Home } from "../src/Home";
import { takeHop } from "../src/hop";
import { TEMPLATES } from "../src/welcome";
import type { Entry, SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown>, heard: [] as ((s: Record<string, unknown>) => void)[] }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; },
      on: (event: string, cb: (s: Record<string, unknown>) => void) => { if (event === "settings") fx.heard.push(cb); return () => {}; },
      ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => ({
        state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false },
        hostHere: false, canStart: true, canControl: false, canTakeOver: false,
      }),
      subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
    }),
  };
});

const NOW = Date.UTC(2026, 11, 18, 9);
const by = { id: "me", name: "Rico" };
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

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
  fx.heard = [];
  localStorage.clear();
  vi.restoreAllMocks();
});

const listRoom = (update = vi.fn(async () => {})) => ({ scope: { kind: "personal", key: "k", label: { workspace: "k" } }, status: "ready", update, remove: vi.fn(async () => {}) }) as unknown as Room<SessionInfo>;
const entry = (id: string, title: string, extra: Partial<SessionInfo> = {}): Entry<SessionInfo> => ({ id, value: { title, kind: "brainstorm", by, at: NOW - 86_400_000, ...extra } });
const state = (entries: Entry<SessionInfo>[]) => ({ entries, peers: [], status: "ready", readOnly: false }) as unknown as CollabRoomState<SessionInfo, unknown>;
function home(entries: Entry<SessionInfo>[], room = listRoom()) {
  const onOpen = vi.fn();
  return act(() => render(<Home room={room} state={state(entries)} error={null} now={NOW} onOpen={onOpen} />, root)).then(() => onOpen);
}

describe("welcome home on Home", () => {
  it("leaves Home as it was while the switch is off", async () => {
    await home([entry("a", "Standup", { starts: NOW - 60_000, ends: NOW + 600_000 })]);
    expect(root.querySelector(".welcome-hero")).toBeNull();
    expect(root.querySelector(".live-tiles")).toBeNull();
    expect(root.querySelector(".templates")).toBeNull();
  });

  it("greets, says what is on, and shows it as a tile in place of the On now list", async () => {
    fx.settings = { labsWelcome: true };
    const onOpen = await home([entry("a", "Standup", { starts: NOW - 60_000, ends: NOW + 600_000 }), entry("b", "Old ideas")]);
    expect(root.querySelector(".welcome-hello")?.textContent).toMatch(/^(Morning|Afternoon|Evening|Good|Still up)/);
    expect(root.querySelector(".welcome-line")?.textContent).toMatch(/^“Standup” is on now/);
    const tile = root.querySelector<HTMLButtonElement>('.live-tile[data-session="a"] button');
    expect(tile?.getAttribute("aria-label")).toBe("Hop into Standup");
    // The tile takes the place of the list's On now row; earlier sessions stay in the list.
    expect(root.querySelectorAll('[data-session="a"]').length).toBe(1);
    expect(root.querySelector('.session-row[data-session="b"], [data-session="b"]')).not.toBeNull();
    await act(() => { tile?.click(); });
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ session: "a", title: "Standup" }));
  });

  it("starts a session from a template and hands its cards to the session", async () => {
    fx.settings = { labsWelcome: true };
    const update = vi.fn(async () => {});
    const onOpen = await home([], listRoom(update));
    // The deck is the first-visit start: no empty-list message over it.
    const retro = root.querySelector<HTMLButtonElement>('.tpl[data-template="retro"] button');
    expect(retro?.getAttribute("aria-label")).toBe("Start Quick retro");
    expect(root.querySelectorAll('.tpl[data-template="retro"] .tpl-card').length).toBe(3);
    await act(async () => { retro?.click(); });
    expect(update).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ kind: "review", title: expect.stringMatching(/^Quick retro · /) }));
    const t = TEMPLATES.find((x) => x.id === "retro");
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "review" }), undefined, { name: "Quick retro", cards: t?.cards });
  });

  it("shows a session made a few minutes ago as just started, and one starting soon as a tile", async () => {
    fx.settings = { labsWelcome: true };
    fx.room = fakeRoom([]);
    await home([
      entry("fresh", "Quick retro", { at: NOW - 3 * 60_000 }),
      entry("soon", "Planning", { starts: NOW + 25 * 60_000, ends: NOW + 85 * 60_000 }),
      entry("old", "Old ideas"),
    ]);
    const fresh = root.querySelector('.live-tile.fresh[data-session="fresh"]');
    expect(fresh?.textContent).toContain("Just started");
    expect(fresh?.textContent).toContain("3 min ago");
    const soon = root.querySelector('.soon-tile[data-session="soon"]');
    expect(soon?.textContent).toContain("Starts in 25 min");
    expect(soon?.querySelector("button")?.getAttribute("aria-label")).toBe("Open Planning early, starts in 25 min");
    // Each shows once: the tiles take their places in the list.
    expect(root.querySelectorAll('[data-session="fresh"]').length).toBe(1);
    expect(root.querySelectorAll('[data-session="soon"]').length).toBe(1);
    expect(root.querySelectorAll('[data-session="old"]').length).toBe(1);
  });

  it("does not call a session just started once it has ended, and never offers it to hop into", async () => {
    fx.settings = { labsWelcome: true };
    fx.room = { ...fakeRoom([]), arrangement: () => ({ "mini.live": { v: 1, title: "Quick retro", kind: "brainstorm", host: by, startedAt: NOW - 120_000, endedAt: NOW - 60_000, timer: null, spotlight: null } }) };
    await home([entry("over", "Quick retro", { at: NOW - 3 * 60_000 })]);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(root.querySelector('.live-tile[data-session="over"]')).toBeNull();
    expect(root.querySelector(".welcome-line")?.textContent).not.toContain("just started");
    expect(root.querySelectorAll('[data-session="over"]').length).toBe(1);
  });

  it("adds a session people are inside as a tile, with what the live work puts in its here slot", async () => {
    fx.settings = { labsWelcome: true };
    await act(() => render(<Home room={listRoom()} state={state([entry("old", "Old ideas")])} error={null} now={NOW} onOpen={() => {}}
      inside={new Map([["old", 2]])} tileHere={(r) => <span class="here-test">{r.title} here</span>} />, root));
    const tile = root.querySelector('.live-tile.inside[data-session="old"]');
    expect(tile?.textContent).toContain("People inside");
    expect(tile?.textContent).toContain("2 people inside");
    expect(tile?.querySelector(".here-test")?.textContent).toBe("Old ideas here");
    expect(root.querySelectorAll('[data-session="old"]').length).toBe(1);
  });

  it("opens a tile's session out of the tile itself (Hop in), and keeps nothing under reduced motion", async () => {
    fx.settings = { labsWelcome: true };
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 80, left: 12, width: 240, height: 120, right: 252, bottom: 200, x: 12, y: 80, toJSON: () => ({}) } as DOMRect);
    try {
      document.documentElement.setAttribute("data-motion", "full");
      const onOpen = await home([entry("a", "Standup", { starts: NOW - 60_000, ends: NOW + 600_000 }), entry("soon", "Planning", { starts: NOW + 25 * 60_000, ends: NOW + 85 * 60_000 })]);
      await act(() => { root.querySelector<HTMLButtonElement>('.live-tile[data-session="a"] button')?.click(); });
      expect(onOpen).toHaveBeenCalledTimes(1);
      expect(takeHop()).toMatchObject({ top: 80, left: 12, width: 240, height: 120 });
      await act(() => { root.querySelector<HTMLButtonElement>('.soon-tile[data-session="soon"] button')?.click(); });
      expect(takeHop()).toMatchObject({ width: 240 });
      document.documentElement.setAttribute("data-motion", "reduced");
      await act(() => { root.querySelector<HTMLButtonElement>('.live-tile[data-session="a"] button')?.click(); });
      expect(onOpen).toHaveBeenCalledTimes(3);
      expect(takeHop()).toBeNull();
    } finally {
      takeHop();
      document.documentElement.removeAttribute("data-motion");
    }
  });

  it("follows the switch live", async () => {
    await home([]);
    expect(root.querySelector(".templates")).toBeNull();
    await act(() => { for (const cb of fx.heard) cb({ labsWelcome: true }); });
    expect(root.querySelector(".templates")).not.toBeNull();
  });
});

describe("a session opened from a template", () => {
  it("puts the template's cards in their lanes once, and says so", async () => {
    fx.settings = { labsWelcome: true };
    fx.room = fakeRoom([]);
    const onTemplated = vi.fn();
    const seed = { name: "Quick retro", cards: [{ lane: "good", text: "What went well" }, { lane: "nowhere", text: "Lost" }, { lane: "change", text: "Next time" }] };
    await act(async () => { render(<Session opening={{ session: "x1", title: "Quick retro · Dec 18", kind: "review" }} onBack={() => {}} template={seed} onTemplated={onTemplated} />, root); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const room = fx.room as ReturnType<typeof fakeRoom>;
    const written = [...room.update.mock.calls, ...room.patch.mock.calls, ...room.batch.mock.calls].map((c) => JSON.stringify(c));
    expect(written.some((c) => c.includes("What went well") && c.includes("\"good\""))).toBe(true);
    expect(written.some((c) => c.includes("Next time") && c.includes("\"change\""))).toBe(true);
    expect(written.some((c) => c.includes("Lost"))).toBe(false);
    expect(onTemplated).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain("Quick retro: 2 cards to get you going.");
  });
});
