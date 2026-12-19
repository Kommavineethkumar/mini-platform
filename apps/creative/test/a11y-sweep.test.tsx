// @vitest-environment happy-dom
// Keyboard and screen-reader sweep of the newer session moments: the keyboard never falls onto nothing when what had
// it goes away, one event is said once, nothing is said for what was already there, and names match what a control does.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireFixture } from "./requireFixture";
import type { CollabPeerLike, CollabRoomState } from "@mini/kit";
import { Home } from "../src/Home";
import { PeopleHere } from "../src/PeopleHere";
import { ON_SCREEN_SAID, Session } from "../src/Session";
import { SAVING_AFTER_MS } from "../src/SessionTitle";
import type { SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

const fx = vi.hoisted(() => ({
  room: undefined as unknown,
  snap: undefined as unknown as Record<string, unknown>,
  listeners: new Set<() => void>(),
}));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => fx.snap,
      subscribe: (f: () => void) => { fx.listeners.add(f); return () => { fx.listeners.delete(f); }; },
      close() {}, start: vi.fn(async () => ({ ok: true })), spotlight: vi.fn(async () => ({ ok: true })), lookAt: vi.fn(),
    }),
  };
});

const by = { id: "me", name: "Rico" };
const me = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
const idle = (): Record<string, unknown> => ({
  state: null, phase: "idle", people: [me], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false },
  hostHere: false, canStart: true, canControl: false, canTakeOver: false,
});
const hosting = (spotlight: string | null): Record<string, unknown> => ({
  ...idle(), phase: "live", canStart: false, canControl: true,
  state: { title: "Offsite ideas", kind: "brainstorm", host: by, startedAt: 1, endedAt: null, timer: null, spotlight },
  me: { id: "me", name: "Rico", hand: false, host: true },
});
const viewer = (spotlight: string | null): Record<string, unknown> => ({ ...hosting(spotlight), canControl: false, me: { id: "me", name: "Rico", hand: false, host: false } });

type Row = { id: string; value: unknown };
const cardRow = (id: string, text: string, lane = "ideas", at = 1): Row => ({ id, value: { t: "card", text, lane, by, at } });

function fakeRoom(entries: Row[]) {
  type Listener = (e: { status: CollabStatus }) => void;
  const watch = new Set<Listener>();
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: Listener) { if (event !== "change") return () => {}; watch.add(cb); return () => { watch.delete(cb); }; },
    get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.snap = idle();
  fx.listeners.clear();
});
afterEach(async () => {
  vi.useRealTimers();
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu], .mini-dialog, .mini-scrim")) n.remove();
});

async function open(entries: Row[], opening: Record<string, unknown> = {}) {
  const room = fakeRoom(entries);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm", ...opening }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}
const live = (snap: Record<string, unknown>) => act(() => { fx.snap = snap; for (const f of fx.listeners) f(); });
const flush = () => act(async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); });
const card = (id: string) => requireFixture(root.querySelector<HTMLElement>(`[data-card="${id}"]`), `card ${id}`);
const named = (scope: ParentNode, name: string) => requireFixture([...scope.querySelectorAll<HTMLElement>("button")]
  .find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name), name);
const said = () => root.querySelector('main > [role="status"].sr-only')?.textContent ?? "";
const click = (el: Element | null | undefined) => act(() => { expect(el, "element to click").toBeTruthy(); (el as HTMLElement).click(); });

describe("focus when what had it goes away", () => {
  it("Full view closing because the card went off screen hands the keyboard to that card", async () => {
    await open([cardRow("a", "Hack week"), cardRow("b", "Customer day")]);
    await live(viewer("b"));
    await click(named(root, "Full view"));
    const close = named(requireFixture(document.body.querySelector(".creative-focus"), "full view"), "Close");
    await act(() => { close.focus(); });
    await live(viewer(null));
    await flush();
    expect(document.querySelector(".creative-focus")).toBeNull();
    expect(document.activeElement).toBe(card("b"));
  });

  it("taking the card off screen from the stage hands the keyboard to that card", async () => {
    await open([cardRow("a", "Hack week"), cardRow("b", "Customer day")]);
    await live(hosting("b"));
    const off = named(requireFixture(root.querySelector(".stage"), "stage"), "Take off screen");
    await act(() => { off.focus(); });
    await live(hosting(null));
    await flush();
    expect(document.activeElement).toBe(card("b"));
  });

  it("leaves a person typing where they are", async () => {
    await open([cardRow("a", "Hack week")]);
    await live(viewer("a"));
    const field = requireFixture(root.querySelector<HTMLTextAreaElement>(".lane-add textarea"), "add card field");
    await act(() => { field.focus(); });
    await live(viewer(null));
    await flush();
    expect(document.activeElement).toBe(field);
  });

  it("an Undo that cannot put the card back still leaves the keyboard on the board", async () => {
    await open([cardRow("a", "Hack week"), cardRow("b", "Customer day")]);
    await click(named(card("b"), "More for Customer day"));
    const del = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.trim() === "Delete");
    await click(del);
    // The light room keeps the card, so Undo finds it there already and has nothing to put back.
    const undo = named(requireFixture(root.querySelector(".creative-undo"), "undo notice"), "Undo");
    await act(() => { undo.focus(); });
    await click(undo);
    await flush();
    expect(root.querySelector(".creative-undo")).toBeNull();
    expect(document.activeElement).toBe(card("a"));
  });

  it("on Home, removing a row hands the keyboard to the next row", async () => {
    const now = Date.UTC(2026, 11, 16, 12);
    const room = { scope: { kind: "personal", key: "k", label: { workspace: "k" } }, status: "ready", update: vi.fn(async () => {}), remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
    const state = (ids: number[]) => ({ entries: ids.map((i) => ({ id: `s${i}`, value: { title: `Session ${i}`, kind: "meeting", by, at: now - i * 1000 } })), peers: [], status: "ready", readOnly: false }) as unknown as CollabRoomState<SessionInfo, unknown>;
    await act(() => render(<Home room={room} state={state([1, 2, 3])} error={null} now={now} onOpen={() => {}} />, root));
    const remove = named(root, "Remove Session 2 from this list");
    await act(() => { remove.focus(); });
    await click(remove);
    await act(() => render(<Home room={room} state={state([1, 3])} error={null} now={now} onOpen={() => {}} />, root));
    await flush();
    expect(document.activeElement).toBe(root.querySelector('[data-session="s3"] .session-open'));
  });
});

describe("one event, said once", () => {
  it("the stage has no live region of its own; a new card on screen is said once, with its words", async () => {
    await open([cardRow("a", "Hack week"), cardRow("b", "Customer day")]);
    await live(viewer("a"));
    expect(root.querySelector(".stage")?.hasAttribute("aria-live")).toBe(false);
    await live(viewer("b"));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(said()).toBe(`${ON_SCREEN_SAID} Customer day`);
  });

  it("with Full view open, only Full view says the new card", async () => {
    await open([cardRow("a", "Hack week"), cardRow("b", "Customer day")]);
    await live(viewer("a"));
    await click(named(root, "Full view"));
    await live(viewer("b"));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(said()).toBe("");
    expect(document.querySelector(".creative-focus [aria-live=polite]")?.textContent).toContain("Customer day");
  });

  it("a slow card save is said by the title's Saved alone", async () => {
    const room = await open([cardRow("a", "Hack week")]);
    let done!: () => void;
    room.patch.mockImplementation(() => new Promise<void>((r) => { done = r; }));
    await act(() => { card("a").focus(); });
    await act(() => { card("a").dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true, cancelable: true })); });
    const field = requireFixture(root.querySelector<HTMLTextAreaElement>(".card-edit textarea"), "edit card field");
    await act(() => { field.value = "Hack week, in March"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    vi.useFakeTimers();
    await act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await act(() => { vi.advanceTimersByTime(SAVING_AFTER_MS + 10); });
    expect(root.querySelector(".save-word")?.textContent).toBe("Saving…");
    await act(async () => { done(); for (let i = 0; i < 6; i++) await Promise.resolve(); });
    expect(root.querySelector(".save-word")?.textContent).toBe("Saved");
    expect(said()).toBe("");
    expect(card("a").querySelector(".saved-mark")).not.toBeNull();
  });

  it("time left already short when the session is joined is shown, not said", async () => {
    const now = Date.now();
    await open([cardRow("a", "Hack week")], { starts: now - 29 * 60_000, ends: now + 60_000 });
    await live(hosting(null));
    const line = root.querySelector<HTMLElement>(".session-time");
    expect(line?.dataset.tone).toBe("low");
    expect(line?.querySelector("[role=status]")?.textContent).toBe("");
  });
});

describe("names", () => {
  it("the +N in the people row says what it does and promises no dialog", async () => {
    const peers = ["Asha", "Ben", "Cleo", "Dev", "Eli", "Fay"].map((name, i) => ({ id: `p${i}`, name, hue: i })) as unknown as CollabPeerLike[];
    await act(() => render(<PeopleHere peers={peers} onOverflow={() => {}} />, root));
    const more = requireFixture(root.querySelector(".presence-more"), "more people button");
    expect(more.getAttribute("aria-label")).toBe("2 more people, show everyone here");
    expect(more.hasAttribute("aria-haspopup")).toBe(false);
  });
});
