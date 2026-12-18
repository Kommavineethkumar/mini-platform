// @vitest-environment happy-dom
// Full view: the card on screen drawn big over the window, following the host.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { voteId } from "../src/model";
import { focusSize, OFF_SCREEN_MS, OFF_SCREEN_TEXT, Session, STAGE_SWAP_MS } from "../src/Session";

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
      collab: {
        scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }),
        onScope: () => () => {},
        room: async () => fx.room,
      },
      settings: {},
      on: () => () => {},
      ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => fx.snap,
      subscribe: (f: () => void) => { fx.listeners.add(f); return () => { fx.listeners.delete(f); }; },
      close() {},
      start: vi.fn(async () => ({ ok: true })),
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
const amy = { id: "amy", name: "Amy" };
const nova = { id: "nova", name: "Nova" };
const me = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
const idle = (): Record<string, unknown> => ({
  state: null, phase: "idle", people: [me], hands: [], bursts: [],
  me: { id: "me", name: "Rico", hand: false, host: false },
  hostHere: false, canStart: true, canControl: false, canTakeOver: false,
});
const hosting = (spotlight: string | null): Record<string, unknown> => ({
  ...idle(), phase: "live", canStart: false, canControl: true,
  state: { title: "Offsite ideas", kind: "brainstorm", host: { id: "me", name: "Rico" }, startedAt: 1, endedAt: null, timer: null, spotlight },
  me: { id: "me", name: "Rico", hand: false, host: true },
});

type Row = { id: string; value: unknown; pending?: boolean };
const cardRow = (id: string, text: string, lane = "ideas", at = 1): Row => ({ id, value: { t: "card", text, lane, by, at } });
const voteRow = (card: string, who = amy, at = 10): Row => ({ id: voteId(card, who.id), value: { t: "vote", card, by: who, at } });

function fakeRoom(entries: Row[], readOnly = false) {
  type Listener = (e: { status: CollabStatus }) => void;
  const watch = new Set<Listener>();
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by },
    status, readOnly,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [],
    setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: Listener) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb({ status }); },
    get: (id: string) => entries.find(e => e.id === id), close: vi.fn(),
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
  document.documentElement.removeAttribute("data-motion");
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu], .mini-dialog, .mini-scrim")) n.remove();
});

async function open(entries: Row[], readOnly = false) {
  const room = fakeRoom(entries, readOnly);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}

const live = (snap: Record<string, unknown>) => act(() => { fx.snap = snap; for (const f of fx.listeners) f(); });
const card = (text: string) => [...root.querySelectorAll<HTMLElement>(".card")].find(c => c.querySelector(".card-text")?.textContent === text);
const lane = (title: string) => root.querySelector(`section.lane[aria-label="${title}"]`) as HTMLElement;
const named = (scope: ParentNode, name: string) => [...scope.querySelectorAll<HTMLElement>("button")]
  .find(b => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const item = (name: string) => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(i => i.textContent?.trim() === name);
const click = (el: Element | null | undefined) => act(() => { expect(el, "element to click").toBeTruthy(); (el as HTMLElement).click(); });


const viewer = (spotlight: string | null): Record<string, unknown> => ({ ...hosting(spotlight), canControl: false, me: { id: "me", name: "Rico", hand: false, host: false } });
const dialog = () => document.querySelector<HTMLElement>(".mini-dialog.creative-focus");
const fullButton = () => named(root, "Full view");
const press = (key: string, init: KeyboardEventInit = {}, target: EventTarget = document.body) =>
  act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })); });

describe("Full view of the card on screen", () => {
  it("draws shorter text larger", () => {
    expect(focusSize("Hack week")).toBe("short");
    expect(focusSize("x".repeat(120))).toBe("medium");
    expect(focusSize("x".repeat(400))).toBe("long");
  });

  it("is offered only while a card is on screen, and opens and closes", async () => {
    await open([cardRow("a", "Hack week")]);
    await live(hosting(null));
    expect(fullButton()).toBeUndefined();
    await live(hosting("a"));
    const btn = fullButton();
    expect(btn?.getAttribute("title")).toContain("(F)");
    await click(btn);
    const d = dialog();
    expect(d?.getAttribute("role")).toBe("dialog");
    expect(d?.querySelector(".focus-text")?.textContent).toBe("Hack week");
    expect(d?.querySelector(".focus-text")?.classList.contains("short")).toBe(true);
    expect(d?.querySelector(".stage-label")?.textContent).toBe("On screen for everyone");
    expect(d?.querySelector(".focus-meta")?.textContent).toBe("Ideas · Rico");
    await click(named(d as HTMLElement, "Close"));
    expect(dialog()).toBeNull();
  });

  it("swaps to the card the host puts on screen next", async () => {
    await open([cardRow("a", "Hack week"), cardRow("b", "Customer day")]);
    await live(hosting("a"));
    await click(fullButton());
    const d = dialog();
    await live(hosting("b"));
    expect(dialog()).toBe(d);
    expect(dialog()?.querySelector(".focus-text")?.textContent).toBe("Customer day");
    expect(dialog()?.querySelector(".focus-swap")).toBeTruthy();
  });

  it("fades the next card in over a picture of the last one, so the text never blinks out", async () => {
    await open([cardRow("a", "Hack week"), cardRow("b", "Customer day")]);
    await live(hosting("a"));
    await click(fullButton());
    expect(dialog()?.querySelector(".focus-swap.in, .focus-swap.from")).toBeNull();
    vi.useFakeTimers();
    await live(hosting("b"));
    const from = dialog()?.querySelector(".focus-swap.from");
    expect(from?.getAttribute("aria-hidden")).toBe("true");
    expect(from?.querySelector(".focus-text")?.textContent).toBe("Hack week");
    expect(dialog()?.querySelector(".focus-swap.in .focus-text")?.textContent).toBe("Customer day");
    await act(() => { vi.advanceTimersByTime(STAGE_SWAP_MS); });
    expect(dialog()?.querySelector(".focus-swap.from")).toBeNull();
    expect(dialog()?.querySelectorAll(".focus-text")).toHaveLength(1);
  });

  it("closes itself with one plain line when the host takes the card off screen", async () => {
    await open([cardRow("a", "Hack week")]);
    await live(viewer("a"));
    await click(fullButton());
    expect(dialog()).toBeTruthy();
    vi.useFakeTimers();
    await live(viewer(null));
    expect(dialog()).toBeNull();
    const lines = [...root.querySelectorAll(".creative-notice")].filter((n) => n.textContent?.includes(OFF_SCREEN_TEXT));
    expect(lines).toHaveLength(1);
    await act(() => { vi.advanceTimersByTime(OFF_SCREEN_MS + 10); });
    expect(root.textContent).not.toContain(OFF_SCREEN_TEXT);
  });

  it("does not attribute a removed card to the host while the session is still live", async () => {
    const cards = [cardRow("a", "Hack week"), cardRow("b", "Customer day")];
    const room = await open(cards);
    await live(hosting("a"));
    await click(fullButton());
    expect(dialog()).toBeTruthy();

    // A teammate removes the card. The host's spotlight and running session were not changed.
    cards.splice(0, 1);
    await act(() => { room.change(); });
    expect(dialog()).toBeNull();
    expect(root.querySelector(".creative-notice")?.textContent).toContain("This card is no longer on screen.");
    expect(root.textContent).not.toContain("The host took");
    expect(room.update).not.toHaveBeenCalled();
  });

  it("votes through the same path as the card, with the same count", async () => {
    const room = await open([cardRow("a", "Hack week"), voteRow("a")]);
    await live(viewer("a"));
    await click(fullButton());
    const vote = dialog()?.querySelector<HTMLButtonElement>(".focus-vote");
    expect(vote?.getAttribute("aria-label")).toBe("Vote for Hack week, 1 vote");
    expect(vote?.getAttribute("aria-pressed")).toBe("false");
    await click(vote);
    expect(room.update).toHaveBeenCalledWith(voteId("a", "me"), expect.objectContaining({ t: "vote", card: "a" }));
  });

  it("can be read on a read-only board, where the vote is off", async () => {
    await open([cardRow("a", "Hack week")], true);
    await live(viewer("a"));
    await click(fullButton());
    expect(dialog()?.querySelector(".focus-text")?.textContent).toBe("Hack week");
    expect(dialog()?.querySelector<HTMLButtonElement>(".focus-vote")?.disabled).toBe(true);
    expect(dialog()?.querySelector(".focus-vote")?.getAttribute("title")).toBe("No votes yet");
  });

  it("asks for a vote in the vote's hint, as the card does, where the board can be written to", async () => {
    await open([cardRow("a", "Hack week")]);
    await live(viewer("a"));
    await click(fullButton());
    expect(dialog()?.querySelector(".focus-vote")?.getAttribute("title")).toBe("Vote for this card");
    expect(root.querySelector(".card .vote")?.getAttribute("title")).toBe("Vote for this card");
  });

  it("F toggles it, but not while typing, with a modifier, or with another dialog or menu open", async () => {
    await open([cardRow("a", "Hack week")]);
    await live(hosting("a"));
    await press("f", { ctrlKey: true });
    await press("f", { metaKey: true });
    await press("F", { shiftKey: true });
    expect(dialog()).toBeNull();
    const field = root.querySelector<HTMLTextAreaElement>(".lane-add textarea");
    expect(field).toBeTruthy();
    await press("f", {}, field as HTMLTextAreaElement);
    expect(dialog()).toBeNull();
    const other = document.body.appendChild(document.createElement("div"));
    other.setAttribute("role", "dialog");
    await press("f");
    expect(dialog()).toBeNull();
    other.remove();
    await press("f");
    expect(dialog()).toBeTruthy();
    await press("f");
    expect(dialog()).toBeNull();
  });

  it("F does nothing when no card is on screen", async () => {
    await open([cardRow("a", "Hack week")]);
    await live(hosting(null));
    await press("f");
    expect(dialog()).toBeNull();
  });
});

it("replaces its vote control when the host shows a different card, leaving a neutral key target", async () => {
  const room = await open([cardRow("a", "Same outline"), cardRow("b", "Same outline")]);
  await live(viewer("a"));
  await click(fullButton());
  const screen = dialog();
  const held = screen?.querySelector<HTMLButtonElement>(".focus-vote");
  expect(held).toBeTruthy();
  await act(() => held?.focus());
  expect(document.activeElement).toBe(held);
  await live(viewer("b"));
  expect(dialog()).toBe(screen);
  const next = screen?.querySelector<HTMLButtonElement>(".focus-vote");
  expect(next).toBeTruthy();
  expect(held?.isConnected).toBe(false);
  expect(document.activeElement).toBe(screen);
  expect(room.update).not.toHaveBeenCalled();
  await click(next);
  expect(room.update).toHaveBeenCalledOnce();
  expect(room.update).toHaveBeenCalledWith(voteId("b", "me"), expect.objectContaining({ t: "vote", card: "b" }));
});

it("keeps focus for the same presented card and never takes it from Close on replacement", async () => {
  const list = [cardRow("a", "Hack week"), cardRow("b", "Customer day")];
  const room = await open(list);
  await live(viewer("a"));
  await click(fullButton());
  const screen = dialog() as HTMLElement;
  const held = screen.querySelector<HTMLButtonElement>(".focus-vote");
  expect(held).toBeTruthy();
  await act(() => held?.focus());
  list.push(voteRow("a"));
  await act(() => room.change());
  expect(screen.querySelector(".focus-vote")).toBe(held);
  expect(document.activeElement).toBe(held);
  expect(held?.getAttribute("aria-label")).toBe("Vote for Hack week, 1 vote");
  const close = named(screen, "Close");
  expect(close).toBeTruthy();
  await act(() => close?.focus());
  await live(viewer("b"));
  expect(document.activeElement).toBe(close);
  expect(dialog()).toBe(screen);
  expect(room.update).not.toHaveBeenCalled();
  expect(room.patch).not.toHaveBeenCalled();
  expect(room.batch).not.toHaveBeenCalled();
});
