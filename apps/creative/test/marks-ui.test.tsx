// @vitest-environment happy-dom
// Session marks (Labs) on the screen: the list leads each row with the session's mark, as full as it was when this
// person last looked, and the session's header lights a glyph as each card lands. Off by default: nothing shows and
// nothing is kept.
import type { CollabStatus } from "@mini/sdk";
import type { CollabRoomState } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Home } from "../src/Home";
import { MARK_CELLS, MARKS_KEY, rememberCards } from "../src/marks";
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

const NOW = 1_800_000_000_000;
const by = { id: "me", name: "Rico" };
type Row = { id: string; value: unknown };
const cardRow = (id: string, text: string, at: number): Row => ({ id, value: { t: "card", text, lane: "ideas", by, at } });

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
const frames = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const lit = (el: Element | null | undefined) => el?.querySelectorAll(".mark-g.on").length;

describe("session marks on the list", () => {
  const listRoom = { scope: { kind: "personal", key: "k", label: { workspace: "k" } }, status: "ready", update: vi.fn(async () => {}), remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
  const entry = (id: string, title: string, extra: Partial<SessionInfo> = {}): Entry<SessionInfo> => ({ id, value: { title, kind: "brainstorm", by, at: NOW - 86_400_000, ...extra } });
  const state = (entries: Entry<SessionInfo>[]) => ({ entries, peers: [], status: "ready", readOnly: false }) as unknown as CollabRoomState<SessionInfo, unknown>;
  const home = (entries: Entry<SessionInfo>[]) => act(() => render(<Home room={listRoom} state={state(entries)} error={null} now={NOW} onOpen={() => {}} />, root));

  it("shows no marks while the switch is off", async () => {
    await home([entry("a", "Offsite ideas")]);
    expect(root.querySelector(".session-mark")).toBeNull();
    expect(root.querySelector(".session-row.marked")).toBeNull();
  });

  it("leads each row with its mark, as full as it was when this person last looked", async () => {
    fx.settings = { labsMarks: true };
    rememberCards("a", 3, NOW);
    await home([entry("a", "Offsite ideas"), entry("b", "Roadmap")]);
    const a = root.querySelector('[data-session="a"] .session-mark');
    const b = root.querySelector('[data-session="b"] .session-mark');
    expect(a?.getAttribute("aria-hidden")).toBe("true");
    expect(a?.getAttribute("data-lit")).toBe("3");
    // Three cells, each a glyph and its mirror, or one glyph on the middle column.
    expect(lit(a)).toBeGreaterThanOrEqual(3);
    expect(lit(a)).toBeLessThanOrEqual(6);
    expect(b?.getAttribute("data-lit")).toBe(String(MARK_CELLS));
    expect(root.querySelector('[data-session="a"]')?.classList.contains("marked")).toBe(true);
    // The words stay: the row still names its kind.
    expect(root.querySelector('[data-session="a"] .kind-chip')?.textContent).toBe("Brainstorm");
  });

  it("says where each session is in time", async () => {
    fx.settings = { labsMarks: true };
    await home([
      entry("now", "Standup", { starts: NOW - 60_000, ends: NOW + 600_000 }),
      entry("next", "Planning", { starts: NOW + 3_600_000, ends: NOW + 7_200_000 }),
      entry("done", "Retro", { starts: NOW - 7_200_000, ends: NOW - 3_600_000 }),
      entry("any", "Ideas"),
    ]);
    const when = (id: string) => root.querySelector(`[data-session="${id}"] .session-mark`)?.getAttribute("data-when");
    expect(when("now")).toBe("live");
    expect(when("next")).toBe("soon");
    expect(when("done")).toBe("over");
    expect(when("any")).toBe("still");
  });

  it("follows the switch live", async () => {
    await home([entry("a", "Offsite ideas")]);
    expect(root.querySelector(".session-mark")).toBeNull();
    await act(() => { for (const cb of fx.heard) cb({ labsMarks: true }); });
    expect(root.querySelector(".session-mark")).not.toBeNull();
  });
});

describe("session marks in a session", () => {
  async function open(settings: Record<string, unknown>, list: Row[]) {
    fx.settings = settings;
    fx.room = fakeRoom(list);
    await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    return fx.room as ReturnType<typeof fakeRoom>;
  }

  it("shows no mark and keeps nothing while the switch is off", async () => {
    await open({}, [cardRow("c1", "Hack week", 10)]);
    expect(root.querySelector(".bar .session-mark")).toBeNull();
    expect(localStorage.getItem(MARKS_KEY)).toBeNull();
  });

  it("lights a glyph for each card, a new one as a card lands, and keeps the count for the list", async () => {
    const list = [cardRow("c1", "Hack week", 10), cardRow("c2", "Book club", 20)];
    const room = await open({ labsMarks: true }, list);
    const mark = root.querySelector(".bar .session-mark");
    expect(mark?.classList.contains("head")).toBe(true);
    expect(mark?.getAttribute("data-lit")).toBe("2");
    expect(mark?.querySelector(".mark-g.new")).toBeNull();
    expect(JSON.parse(localStorage.getItem(MARKS_KEY) ?? "{}").x1?.[0]).toBe(2);

    await frames();
    list.push(cardRow("c3", "Ship log", 30));
    await act(() => { room.change(); });
    await act(async () => { await Promise.resolve(); });
    const after = root.querySelector(".bar .session-mark");
    expect(after?.getAttribute("data-lit")).toBe("3");
    // Only the glyph that just lit comes up: one cell, so one or two glyphs (a cell and its mirror).
    const fresh = after?.querySelectorAll(".mark-g.new").length ?? 0;
    expect(fresh === 1 || fresh === 2).toBe(true);
    expect(JSON.parse(localStorage.getItem(MARKS_KEY) ?? "{}").x1?.[0]).toBe(3);
  });

  it("is an unlit outline for an empty session", async () => {
    await open({ labsMarks: true }, []);
    expect(root.querySelector(".bar .session-mark")?.getAttribute("data-lit")).toBe("0");
    expect(root.querySelector(".bar .session-mark .mark-g.on")).toBeNull();
  });
});
