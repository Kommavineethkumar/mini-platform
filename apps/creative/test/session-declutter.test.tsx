// @vitest-environment happy-dom
// The calm session: one More in the header, one More per card, quiet lanes, and every moved control still reachable.
import { LIVE_KEY } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Session } from "../src/Session";

type Snap = Record<string, unknown>;
const fx = vi.hoisted(() => ({
  realLive: false,
  room: undefined as unknown,
  snap: undefined as unknown as Record<string, unknown>,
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
  liveSession: (room: Parameters<typeof sdk.liveSession>[0]) => fx.realLive ? sdk.liveSession(room) : ({
    snapshot: () => fx.snap,
    subscribe: () => () => {},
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
}; });

const me = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
const idle = (): Snap => ({
  state: null, phase: "idle", people: [me], hands: [], bursts: [],
  me: { id: "me", name: "Rico", hand: false, host: false },
  hostHere: false, canStart: true, canControl: false, canTakeOver: false,
});
const hosting = (): Snap => ({
  ...idle(), phase: "live", canStart: false, canControl: true,
  state: { title: "Offsite ideas", kind: "brainstorm", host: { id: "me", name: "Rico" }, startedAt: 1, endedAt: null, timer: null, spotlight: null },
  me: { id: "me", name: "Rico", hand: false, host: true },
});

const by = { id: "me", name: "Rico" };
const twoCards = () => [
  { id: "c2", value: { t: "card", text: "Customer day", lane: "ideas", by, at: 1 } },
  { id: "c1", value: { t: "card", text: "Hack week", lane: "ideas", by, at: 2 } },
  { id: "v:c1:amy", value: { t: "vote", card: "c1", by: { id: "amy", name: "Amy" }, at: 3 } },
];

type FixtureEntry = { id: string; value: unknown; pending?: boolean };
function fakeRoom(entries: FixtureEntry[]) {
  const watch = new Set<() => void>();
  const arrangements = new Set<() => void>();
  let arrangement: Record<string, unknown> = {};
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by },
    status: "ready", readOnly: false,
    capabilities: { canArrange: true },
    entries: () => [...entries], arrangement: () => arrangement, presence: () => [],
    setPresence: vi.fn(),
    arrange: async (change: Record<string, unknown>) => {
      arrangement = { ...arrangement, ...change };
      for (const listener of arrangements) listener();
    },
    subscribe(event: string, cb: () => void) {
      if (event === "change") watch.add(cb);
      if (event === "arrange") arrangements.add(cb);
      return () => { watch.delete(cb); arrangements.delete(cb); };
    },
    change: () => { for (const cb of watch) cb(); },
    get: (id: string) => entries.find(entry => entry.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); fx.snap = idle(); fx.realLive = false; });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu]")) n.remove();
});

async function open(entries: FixtureEntry[] = twoCards()) {
  const room = fakeRoom(entries);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}

const named = (scope: ParentNode, name: string) => [...scope.querySelectorAll<HTMLElement>("button")]
  .find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const header = () => root.querySelector("header.bar") as HTMLElement;
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const item = (name: string) => items().find((i) => i.textContent?.trim() === name);
const click = (el: Element | null | undefined) => act(() => { expect(el, "element to click").toBeTruthy(); (el as HTMLElement).click(); });
const card = (text: string) => [...root.querySelectorAll<HTMLElement>(".card")].find((c) => c.querySelector(".card-text")?.textContent === text);
const cardOf = (text: string) => card(text) ?? root;
const lane = (title: string) => root.querySelector(`section.lane[aria-label="${title}"]`) as HTMLElement;

it("keeps one More in the header and folds the order, the summary and the people toggle into it", async () => {
  await open();
  const buttons = [...header().querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
  expect(buttons.filter((n) => n === "More")).toHaveLength(1);
  expect(root.querySelector("[role=tab]")).toBeNull();
  for (const gone of ["Copy summary", "Hide people", "Show people"]) expect(named(root, gone)).toBeUndefined();
  expect(header().textContent).toContain("Brainstorm · 2 cards");

  await click(named(header(), "More"));
  expect(items().map((i) => i.textContent?.trim())).toEqual(["Oldest first", "Most votes first", "Copy summary", "Show people"]);
  expect(item("Oldest first")?.getAttribute("aria-current")).toBe("true");
  expect(root.querySelector(".lane .card .card-text")?.textContent).toBe("Customer day");
  await click(item("Most votes first"));
  expect(items()).toHaveLength(0);
  expect(root.querySelector(".lane .card .card-text")?.textContent).toBe("Hack week");
});

it("shows people only when asked while alone and idle", async () => {
  await open();
  expect(root.querySelector('aside[aria-label="People"]')).toBeNull();
  await click(named(header(), "More"));
  await click(item("Show people"));
  expect(root.querySelector('aside[aria-label="People"]')).not.toBeNull();
  await click(named(header(), "More"));
  expect(item("Hide people")).toBeTruthy();
});

it("keeps move, edit and delete behind each card's More", async () => {
  const room = await open();
  expect(root.querySelector("select")).toBeNull();
  expect(named(root, "Edit Hack week")).toBeUndefined();
  expect(named(root, "Delete Hack week")).toBeUndefined();

  const more = () => named(cardOf("Customer day"), "More for Customer day");
  await click(more());
  expect(more()?.getAttribute("aria-expanded")).toBe("true");
  expect(items().map((i) => i.textContent?.trim())).toEqual(["Edit", "Move to Shortlist", "Move to Decided", "Delete"]);
  await click(item("Move to Shortlist"));
  expect(room.patch).toHaveBeenCalledWith("c2", { lane: "shortlist" }, expect.objectContaining({ text: "Customer day" }));

  await click(more());
  await click(item("Delete"));
  expect(room.batch).toHaveBeenCalledTimes(1);

  await click(more());
  await click(item("Edit"));
  expect(card("Customer day")).toBeUndefined();
  expect(root.querySelector('input[aria-label="Card text"]')).not.toBeNull();
});

it("offers to put a card on screen to the host of a running session", async () => {
  fx.snap = hosting();
  await open();
  expect(root.querySelector('aside[aria-label="People"]')).not.toBeNull();
  await click(named(cardOf("Hack week"), "More for Hack week"));
  expect(items().map((i) => i.textContent?.trim())).toEqual(["Show to everyone", "Edit", "Move to Shortlist", "Move to Decided", "Delete"]);
});

it("does not label a pending edit to the spotlighted card as what everyone sees", async () => {
  const live = hosting();
  fx.snap = { ...live, state: { ...(live.state as Record<string, unknown>), spotlight: "c2" } };
  const entries = twoCards();
  const room = await open(entries.map(row => row.id === "c2"
    ? { ...row, pending: true, value: { ...row.value, text: "Pending customer day edit" } } : row));
  expect(card("Pending customer day edit")).toBeTruthy();
  const stage = root.querySelector("section.stage");
  expect(stage?.getAttribute("aria-label")).toBe("Spotlight update pending");
  expect(stage?.textContent).toContain("This edit is waiting for confirmation.");
  expect(stage?.textContent).not.toContain("Pending customer day edit");
  expect(named(stage ?? root, "Take off screen")).toBeTruthy();
  expect(room.patch).not.toHaveBeenCalled();
});

it("shows the confirmed spotlight lane after a move settles without a new entry event", async () => {
  const live = hosting();
  fx.snap = { ...live, state: { ...(live.state as Record<string, unknown>), spotlight: "c2" } };
  const [first] = twoCards();
  if (!first) throw new Error("Expected the confirmed spotlight card");
  const entries: FixtureEntry[] = twoCards();
  const room = await open(entries);
  let confirm: (() => void) | undefined;
  room.patch.mockImplementationOnce(() => new Promise<void>(resolve => {
    const moved = { ...first, pending: true, value: { ...first.value, lane: "shortlist" } };
    entries[0] = moved;
    room.change();
    confirm = () => {
      entries[0] = { ...moved, pending: false };
      resolve(); // normal merged acknowledgement: it does not emit another entry event
    };
  }));
  await click(named(cardOf("Customer day"), "More for Customer day"));
  await click(item("Move to Shortlist"));
  expect(root.querySelector('[aria-label="Spotlight update pending"]')).not.toBeNull();
  expect(room.patch).toHaveBeenCalledTimes(1);
  const settle = confirm;
  if (!settle) throw new Error("Expected exactly one pending move");
  await act(async () => { settle(); });
  await vi.waitFor(() => expect(root.querySelector('[aria-label="On screen for everyone"]')?.textContent)
    .toContain("On screen · Shortlist · Rico"));
  expect(root.querySelector('[aria-label="Spotlight update pending"]')).toBeNull();
  expect(room.patch).toHaveBeenCalledTimes(1);
});

it("draws an empty lane as its title and its add field", async () => {
  await open();
  const shortlist = lane("Shortlist");
  expect(shortlist.querySelector(".count")).toBeNull();
  expect(shortlist.textContent).not.toContain("Nothing here yet.");
  expect(named(shortlist, "Add to the shortlist")).toBeUndefined();
  const field = shortlist.querySelector('input[aria-label="Add to the shortlist"]') as HTMLInputElement;
  await act(() => { field.value = "Pilot in March"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(named(shortlist, "Add to the shortlist")).toBeTruthy();
  expect(lane("Ideas").querySelector(".count")?.textContent).toBe("2");
});

it("has nothing to sort or copy on an empty board", async () => {
  await open([]);
  const readout = header().querySelector(".heading .muted")?.textContent;
  expect(readout).toBe("Brainstorm");
  await click(named(header(), "More"));
  expect(items().map((i) => i.textContent?.trim())).toEqual(["Show people"]);
});

it("keeps a draft but cannot silently undo another person's card edit", async () => {
  const entries = twoCards();
  const room = await open(entries);
  await click(named(cardOf("Customer day"), "More for Customer day"));
  await click(item("Edit"));
  const input = root.querySelector<HTMLInputElement>('input[aria-label="Card text"]');
  if (!input?.form) throw new Error("Missing edit form");
  const form = input.form;
  await act(() => { input.value = "Local draft"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  const incoming = twoCards();
  incoming[0].value.text = "Peer revision";
  entries[0] = incoming[0];
  await act(() => room.change());
  await act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(room.patch).not.toHaveBeenCalled();
  expect(named(root, "Save")?.hasAttribute("disabled")).toBe(true);
  expect(root.querySelector(".card-edit [role=alert]")?.textContent).toContain("Peer revision");
  expect(root.querySelector<HTMLInputElement>(".card-edit input")?.value).toBe("Local draft");
  await click(named(root, "Cancel"));
  await click(named(cardOf("Peer revision"), "More for Peer revision"));
  await click(item("Edit"));
  const next = root.querySelector<HTMLInputElement>(".card-edit input");
  if (!next) throw new Error("Missing reopened editor");
  expect(next.value).toBe("Peer revision");
  await act(() => { next.value = "Agreed revision"; next.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(named(root, "Save"));
  expect(room.patch).toHaveBeenCalledTimes(1);
  expect(room.patch).toHaveBeenCalledWith("c2", { text: "Agreed revision" }, incoming[0].value);
});

it.each(["first start", "restart"] as const)("updates Creative presence on the same card after %s", async (phase) => {
  fx.realLive = true;
  const room = await open();
  const target = card("Customer day");
  if (!target) throw new Error("Missing fixture card");
  const point = () => act(() => { target.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
  const state = { v: 1, title: "Offsite ideas", kind: "brainstorm", host: by, startedAt: 1, endedAt: null, timer: null, spotlight: null };
  const publish = (value: object) => act(async () => { await room.arrange({ [LIVE_KEY]: value }); });
  const focuses = () => room.setPresence.mock.calls.filter(([next]) => next?.live?.[LIVE_KEY]?.focus === "c2").length;
  if (phase === "restart") await publish(state);
  await point();
  expect(focuses()).toBe(phase === "restart" ? 1 : 0);
  if (phase === "restart") {
    await publish({ ...state, endedAt: 2 });
    expect(room.setPresence).toHaveBeenLastCalledWith({ live: null });
  }
  await publish({ ...state, startedAt: 3 });
  room.setPresence.mockClear();
  await point();
  await act(() => { target.dispatchEvent(new Event("focusin", { bubbles: true })); });
  expect(focuses()).toBe(1);
});
