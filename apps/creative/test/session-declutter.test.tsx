// @vitest-environment happy-dom
// The calm session: one More in the header, one More per card, quiet lanes, and every moved control still reachable.
import { CollabError, type CollabStatus, LIVE_KEY } from "@mini/sdk";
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
  type Listener = (e: { status: CollabStatus }) => void;
  const watch = new Set<Listener>();
  const arrangements = new Set<Listener>();
  const statuses = new Set<Listener>();
  const replacements = new Set<Listener>();
  let status: CollabStatus = "live";
  let arrangement: Record<string, unknown> = {};
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by },
    get status() { return status; },
    readOnly: false,
    get capabilities() { return { canArrange: true, canRead: status !== "access-removed" && status !== "closed" }; },
    entries: () => status === "access-removed" ? [] : [...entries], arrangement: () => arrangement, presence: () => [],
    setPresence: vi.fn(),
    arrange: async (change: Record<string, unknown>) => {
      arrangement = { ...arrangement, ...change };
      for (const listener of arrangements) listener({ status });
    },
    subscribe(event: string, cb: Listener) {
      const listeners = event === "change" ? watch : event === "arrange" ? arrangements : event === "status" ? statuses : event === "replaced" ? replacements : undefined;
      listeners?.add(cb);
      return () => { listeners?.delete(cb); };
    },
    change: () => { for (const cb of watch) cb({ status }); },
    replace: () => { for (const cb of replacements) cb({ status }); },
    setStatus(next: CollabStatus) {
      status = next;
      for (const cb of statuses) cb({ status });
      for (const cb of watch) cb({ status });
    },
    get: (id: string) => entries.find(entry => entry.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => { localStorage.clear(); root = document.body.appendChild(document.createElement("div")); fx.snap = idle(); fx.realLive = false; });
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
  expect(items().map((i) => i.textContent?.trim())).toEqual(["Bring in from other apps…B", "Copy summary", "Put on a board", "Make an app from this", "Add to a task…", "Show people", "Voting", "More for this session", "Oldest first", "Most votes first"]);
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
  expect(items().map((i) => i.textContent?.trim())).toEqual(["Edit", "DetailsD", "CopyCtrl+C", "SelectX", "Label", "Move to Shortlist", "Move to Decided", "Make an app from this", "Send to…", "Delete"]);
  await click(item("Move to Shortlist"));
  expect(room.patch).toHaveBeenCalledWith("c2", { lane: "shortlist" }, expect.objectContaining({ text: "Customer day" }));

  await click(more());
  await click(item("Delete"));
  expect(room.batch).toHaveBeenCalledTimes(1);

  await click(more());
  await click(item("Edit"));
  expect(card("Customer day")).toBeUndefined();
  expect(root.querySelector('textarea[aria-label="Card text"]')).not.toBeNull();
});

it("shows no list of one in a session on this device, and still has it in More", async () => {
  fx.snap = hosting();
  await open();
  expect(root.querySelector("main.creative-app.alone")).not.toBeNull();
  expect(root.querySelector('aside[aria-label="People"]')).toBeNull();
  await click(named(root, "More"));
  await click(item("Show people"));
  expect(root.querySelector('aside[aria-label="People"]')).not.toBeNull();
});

it("offers to put a card on screen to the host of a running session", async () => {
  fx.snap = hosting();
  await open();
  await click(named(cardOf("Hack week"), "More for Hack week"));
  expect(items().map((i) => i.textContent?.trim())).toEqual(["Voted by Amy", "Put on screen", "Edit", "DetailsD", "CopyCtrl+C", "Label", "Move to Shortlist", "Move to Decided", "More for this card", "Delete"]);
  // The ways on wait one step behind, and Back returns to the row that opened them.
  await click(item("More for this card"));
  expect(items().map((i) => i.textContent?.trim())).toEqual(["Back", "SelectX", "Make an app from this", "Send to…"]);
  await click(item("Back"));
  expect(document.activeElement?.textContent?.trim()).toBe("More for this card");
});

it("does not label a pending edit to the spotlighted card as what everyone sees", async () => {
  const live = hosting();
  fx.snap = { ...live, state: { ...(live.state as Record<string, unknown>), spotlight: "c2" } };
  const entries = twoCards();
  const room = await open(entries.map(row => row.id === "c2"
    ? { ...row, pending: true, value: { ...row.value, text: "Pending customer day edit" } } : row));
  expect(card("Pending customer day edit")).toBeTruthy();
  const stage = root.querySelector("section.stage");
  expect(stage?.getAttribute("aria-label")).toBe("On screen for everyone, edit waiting for confirmation");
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
  expect(root.querySelector('[aria-label="On screen for everyone, edit waiting for confirmation"]')).not.toBeNull();
  expect(room.patch).toHaveBeenCalledTimes(1);
  const settle = confirm;
  if (!settle) throw new Error("Expected exactly one pending move");
  await act(async () => { settle(); });
  await vi.waitFor(() => expect(root.querySelector('[aria-label="On screen for everyone"]')?.textContent)
    .toContain("On screen for everyoneCustomer dayShortlist · Rico"));
  expect(root.querySelector('[aria-label="On screen for everyone, edit waiting for confirmation"]')).toBeNull();
  expect(room.patch).toHaveBeenCalledTimes(1);
});

it("draws an empty lane as its title and its add field", async () => {
  await open();
  const shortlist = lane("Shortlist");
  expect(shortlist.querySelector(".count")).toBeNull();
  expect(shortlist.textContent).not.toContain("Nothing here yet.");
  expect(named(shortlist, "Add to the shortlist")).toBeUndefined();
  const field = shortlist.querySelector('textarea[aria-label="Add to the shortlist"]') as HTMLInputElement;
  await act(() => { field.value = "Pilot in March"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(named(shortlist, "Add to the shortlist")).toBeTruthy();
  expect(lane("Ideas").querySelector(".count")?.textContent).toBe("2");
});

it("draws an empty lane's space as a quiet picture that puts the pointer in its add field", async () => {
  await open();
  const shortlist = lane("Shortlist");
  const well = shortlist.querySelector(".lane-well") as HTMLElement;
  expect(well.getAttribute("aria-hidden")).toBe("true");
  expect(well.textContent?.trim()).toBe("");
  await act(() => { well.click(); });
  expect(document.activeElement).toBe(shortlist.querySelector('textarea[aria-label="Add to the shortlist"]'));
  expect(lane("Ideas").querySelector(".lane-well")).toBeNull();
});

it("keeps the add field focused after a card is added with its + button", async () => {
  const room = await open();
  const ideas = lane("Ideas");
  const field = ideas.querySelector('textarea[aria-label="Add an idea"]') as HTMLInputElement;
  await act(() => { field.value = "Team lunch"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  const plus = named(ideas, "Add an idea");
  plus?.focus();
  await click(plus);
  expect(room.update).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ t: "card", text: "Team lunch", lane: "ideas" }));
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe("");
});

async function pendingCard() {
  const room = await open();
  const field = lane("Ideas").querySelector<HTMLInputElement>(".lane-add textarea");
  if (!field?.form) throw new Error("Missing add form");
  const form = field.form;
  const type = (value: string) => act(() => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); });
  const submit = () => act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  let reject: (reason: unknown) => void = () => { throw new Error("Missing pending write"); };
  room.update.mockImplementationOnce(() => new Promise<void>((_, fail) => { reject = fail; }));
  await type("First idea");
  await submit();
  expect(room.update).toHaveBeenCalledTimes(1);
  expect(field.value).toBe("");
  return { room, field, type, submit, fail: (reason: unknown) => act(async () => { reject(reason); }) };
}

const draft = () => root.querySelector<HTMLInputElement>('input[aria-label="Card draft"]');

it.each([false, true])("keeps a rejected card for copying without disturbing a later draft or focus (moved: %s)", async moved => {
  const { room, field, type, fail } = await pendingCard();
  if (moved) {
    await type("Second idea");
    named(header(), "More")?.focus();
  }
  const focused = document.activeElement;
  await fail(new CollabError("collab_too_large", "Too large"));
  expect(draft()?.value).toBe("First idea");
  expect(draft()?.readOnly).toBe(true);
  expect(field.value).toBe(moved ? "Second idea" : "");
  expect(document.activeElement).toBe(focused);
  expect(room.update).toHaveBeenCalledTimes(1);
  await click(named(root, "Dismiss card draft"));
  expect(draft()).toBeNull();
  expect(field.value).toBe(moved ? "Second idea" : "");
});

it("keeps an uncertain add separate while the next card succeeds, without posting again", async () => {
  const { room, field, type, submit, fail } = await pendingCard();
  await type("Second idea");
  await submit();
  expect(room.update).toHaveBeenCalledTimes(2);
  await fail(new Error("No reply"));
  expect(root.textContent).toContain("Check the board before adding it again");
  expect(draft()?.value).toBe("First idea");
  expect(field.value).toBe("");
  expect(room.update).toHaveBeenCalledTimes(2);
});

it.each(["before", "after"])("retires a draft when room access is lost %s rejection", async when => {
  const { room, fail } = await pendingCard();
  const error = new CollabError("collab_too_large", "Too large");
  if (when === "after") {
    await fail(error);
    expect(draft()?.value).toBe("First idea");
  }
  await act(() => { room.setStatus("access-removed"); room.setStatus("live"); });
  if (when === "before") await fail(error);
  expect(draft()).toBeNull();
});

it("keeps both failed adds until dismissed, in settlement order", async () => {
  const { room, type, submit, fail } = await pendingCard();
  room.update.mockRejectedValueOnce(new Error("No reply"));
  await type("Second idea");
  await submit();
  await fail(new Error("No reply"));
  expect(draft()?.value).toBe("Second idea");
  await click(named(root, "Dismiss card draft"));
  expect(draft()?.value).toBe("First idea");
  await click(named(root, "Dismiss card draft"));
  expect(draft()).toBeNull();
  expect(room.update).toHaveBeenCalledTimes(2);
});

it("never shows the previous room's draft after an in-place replacement", async () => {
  const { room, fail } = await pendingCard();
  await act(() => room.replace());
  await fail(new Error("No reply"));
  expect(draft()).toBeNull();
});

it("does not display draft text on a permission refusal", async () => {
  const { fail } = await pendingCard();
  await fail(new CollabError("collab_forbidden", "Permission denied"));
  expect(draft()).toBeNull();
  expect(root.textContent).not.toContain("First idea");
  expect(root.textContent).toContain("Check your access");
});

it("has nothing to sort or copy on an empty board", async () => {
  await open([]);
  const readout = header().querySelector(".heading .muted")?.textContent;
  expect(readout).toBe("Brainstorm");
  await click(named(header(), "More"));
  expect(items().map((i) => i.textContent?.trim())).toEqual(["Bring in from other apps…B", "Add to a task…", "Show people", "Voting", "Keyboard shortcuts?"]);
});

it("keeps a draft but cannot silently undo another person's card edit", async () => {
  const entries = twoCards();
  const room = await open(entries);
  await click(named(cardOf("Customer day"), "More for Customer day"));
  await click(item("Edit"));
  const input = root.querySelector<HTMLInputElement>('textarea[aria-label="Card text"]');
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
  expect(root.querySelector<HTMLInputElement>(".card-edit textarea")?.value).toBe("Local draft");
  await click(named(root, "Cancel"));
  await click(named(cardOf("Peer revision"), "More for Peer revision"));
  await click(item("Edit"));
  const next = root.querySelector<HTMLInputElement>(".card-edit textarea");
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

it("does not replace a newer Creative summary when the earlier copy is refused late", async () => {
  const entries = twoCards();
  const room = await open(entries);
  let reject!: (error: unknown) => void;
  const first = new Promise<void>((_resolve, fail) => { reject = fail; });
  let harmlessClipboard = "";
  const writeText = vi.fn(async (text: string) => { harmlessClipboard = text; }).mockReturnValueOnce(first);
  const fallback = vi.fn(() => {
    harmlessClipboard = document.querySelector<HTMLTextAreaElement>("textarea[readonly]")?.value ?? "";
    return true;
  });
  const nav = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const doc = Object.getOwnPropertyDescriptor(document, "execCommand");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  Object.defineProperty(document, "execCommand", { configurable: true, value: fallback });
  const copySummary = async () => { await click(named(header(), "More")); await click(item("Copy summary")); };
  try {
    await copySummary();
    expect(writeText).toHaveBeenCalledOnce();
    expect(writeText.mock.calls[0]?.[0]).toContain("Customer day");
    const plan = entries[0];
    if (plan?.value.t !== "card") throw new Error("Expected a fixture card");
    await act(() => { plan.value.text = "Second visible summary"; room.change(); });
    await copySummary();
    expect(writeText).toHaveBeenCalledTimes(2);
    const latest = writeText.mock.calls[1]?.[0];
    expect(latest).toContain("Second visible summary");
    expect(harmlessClipboard).toBe(latest);
    await act(async () => { reject(new Error("Inert clipboard refused the earlier copy")); await first.catch(() => {}); });
    expect(fallback).not.toHaveBeenCalled();
    expect(harmlessClipboard).toBe(latest);

    await act(() => { room.setStatus("offline"); });
    expect(card("Second visible summary")).toBeTruthy();
    writeText.mockRejectedValueOnce(new Error("Inert clipboard refused the current offline copy"));
    await copySummary();
    expect(writeText).toHaveBeenCalledTimes(3);
    expect(fallback).toHaveBeenCalledExactlyOnceWith("copy");
    expect(harmlessClipboard).toBe(writeText.mock.calls[2]?.[0]);
    expect(harmlessClipboard).toBe(latest);
    expect(room.update).not.toHaveBeenCalled();
    expect(room.patch).not.toHaveBeenCalled();
    expect(room.batch).not.toHaveBeenCalled();
  } finally {
    reject(new Error("Fixture done"));
    if (nav) Object.defineProperty(navigator, "clipboard", nav); else Reflect.deleteProperty(navigator, "clipboard");
    if (doc) Object.defineProperty(document, "execCommand", doc); else Reflect.deleteProperty(document, "execCommand");
  }
});


it("does not replace newer Creative copy feedback when an already issued clipboard write succeeds late", async () => {
  const room = await open();
  let resolve!: () => void;
  const held = new Promise<void>(done => { resolve = done; });
  const writer = vi.fn().mockReturnValueOnce(held).mockRejectedValueOnce(new Error("Inert clipboard refused the current copy"));
  const fallback = vi.fn(() => false);
  const nav = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const doc = Object.getOwnPropertyDescriptor(document, "execCommand");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: writer } });
  Object.defineProperty(document, "execCommand", { configurable: true, value: fallback });
  const press = async () => { await click(named(header(), "More")); await click(item("Copy summary")); };
  try {
    await press();
    await press();
    expect(writer).toHaveBeenCalledTimes(2);
    expect(writer.mock.calls[0]).toEqual(writer.mock.calls[1]);
    expect(fallback).toHaveBeenCalledExactlyOnceWith("copy");
    await vi.waitFor(() => expect(root.textContent).toContain("The summary could not be copied"));
    // The error says what to do next.
    expect(root.textContent).toContain("Open Recap below and select the text instead.");
    await act(async () => { resolve(); await held; await new Promise<void>((done) => setTimeout(done, 0)); });
    expect(root.textContent).toContain("The summary could not be copied");
    expect(root.textContent).not.toContain("Summary copied.");
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(room.update).not.toHaveBeenCalled();
    expect(room.patch).not.toHaveBeenCalled();
    expect(room.batch).not.toHaveBeenCalled();
  } finally {
    resolve();
    if (nav) Object.defineProperty(navigator, "clipboard", nav); else Reflect.deleteProperty(navigator, "clipboard");
    if (doc) Object.defineProperty(document, "execCommand", doc); else Reflect.deleteProperty(document, "execCommand");
  }
});

it.each([
  { outcome: "refusal", restore: false },
  { outcome: "success", restore: false },
  { outcome: "refusal", restore: true },
])("retires a delayed Creative copy $outcome when room access is removed (returns: $restore)", async ({ outcome, restore }) => {
  const room = await open();
  let settle!: () => void;
  const held = new Promise<void>((done, fail) => {
    settle = outcome === "success" ? done : () => fail(new Error("Inert clipboard refused the old copy"));
  });
  const writer = vi.fn(async (_text: string) => {});
  writer.mockReturnValueOnce(held);
  const fallback = vi.fn(() => true);
  const nav = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const doc = Object.getOwnPropertyDescriptor(document, "execCommand");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: writer } });
  Object.defineProperty(document, "execCommand", { configurable: true, value: fallback });
  try {
    await click(named(header(), "More"));
    await click(item("Copy summary"));
    expect(writer).toHaveBeenCalledOnce();
    expect(writer.mock.calls[0]?.[0]).toContain("Customer day");
    await act(() => {
      room.setStatus("access-removed");
      // Both signals can reach the same Room before the UI paints either one.
      if (restore) room.setStatus("live");
    });
    expect(room.close).not.toHaveBeenCalled();
    if (restore) expect(card("Customer day")).toBeTruthy();
    else expect(card("Customer day")).toBeUndefined();
    await act(async () => { settle(); await held.catch(() => {}); await new Promise<void>((done) => setTimeout(done, 0)); });
    expect(fallback).not.toHaveBeenCalled();
    expect(root.querySelector(".creative-notice")).toBeNull();
    if (restore) {
      await click(named(header(), "More"));
      await click(item("Copy summary"));
      expect(writer).toHaveBeenCalledTimes(2);
      expect(writer.mock.calls[1]).toEqual(writer.mock.calls[0]);
      await vi.waitFor(() => expect(root.textContent).toContain("Summary copied."));
    } else {
      await click(named(header(), "More"));
      expect(item("Copy summary")).toBeUndefined();
      expect(writer).toHaveBeenCalledOnce();
    }
    expect(room.update).not.toHaveBeenCalled();
    expect(room.patch).not.toHaveBeenCalled();
    expect(room.batch).not.toHaveBeenCalled();
  } finally {
    settle();
    if (nav) Object.defineProperty(navigator, "clipboard", nav); else Reflect.deleteProperty(navigator, "clipboard");
    if (doc) Object.defineProperty(document, "execCommand", doc); else Reflect.deleteProperty(document, "execCommand");
  }
});

it("offers a few first cards on a new board, adds one as a real card, and stops offering once there is a card", async () => {
  const room = await open([]);
  const ideas = lane("Ideas");
  const chips = [...ideas.querySelectorAll<HTMLElement>('ul[aria-label="Suggested cards for Ideas"] button')];
  expect(chips.map((c) => c.textContent?.trim())).toEqual(["What if we…?", "What problem are we solving?"]);
  for (const c of chips) expect(c.textContent).not.toContain("!");
  // Lanes without suggestions keep their quiet picture; the header gains nothing.
  expect(lane("Shortlist").querySelector(".lane-starters")).toBeNull();
  expect(lane("Shortlist").querySelector(".lane-well")).not.toBeNull();
  expect(header().textContent).not.toContain("What if");

  await click(chips[1]);
  expect(room.update).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ t: "card", text: "What problem are we solving?", lane: "ideas" }));
  expect(document.activeElement).toBe(ideas.querySelector('textarea[aria-label="Add an idea"]'));
});

it("keeps the suggested first card when its save cannot be confirmed", async () => {
  const room = await open([]);
  let reject: (reason: unknown) => void = () => { throw new Error("Missing starter write"); };
  room.update.mockImplementationOnce(() => new Promise<void>((_, fail) => { reject = fail; }));
  const ideas = lane("Ideas");
  const starter = ideas.querySelector<HTMLButtonElement>(".starter");
  const field = ideas.querySelector<HTMLInputElement>(".lane-add textarea");
  const submitted = starter?.querySelector("span:not([aria-hidden])")?.textContent?.trim();
  expect(submitted).toBeTruthy();
  await click(starter);
  expect(room.update).toHaveBeenCalledTimes(1);
  expect(room.update).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ text: submitted }));
  await act(async () => { reject(new Error("No reply")); });
  expect(draft()?.value).toBe(submitted);
  expect(document.activeElement).toBe(field);
});

it("does not offer first cards once the board has any card", async () => {
  await open();
  expect(root.querySelector(".lane-starters")).toBeNull();
});

it("puts the pointer in the first lane's add field when / is pressed outside a field", async () => {
  await open();
  const first = lane("Ideas").querySelector('textarea[aria-label="Add an idea"]') as HTMLInputElement;
  expect(first.getAttribute("aria-keyshortcuts")).toBe("/");
  expect(lane("Ideas").querySelector(".key-hint")?.textContent).toBe("/");
  expect(lane("Shortlist").querySelector(".key-hint")).toBeNull();

  const slash = (target: EventTarget) => act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true })); });
  await slash(document.body);
  expect(document.activeElement).toBe(first);

  // Typing "/" into a field types it: the shortcut leaves fields alone.
  const other = lane("Shortlist").querySelector("textarea") as HTMLTextAreaElement;
  other.focus();
  await slash(other);
  expect(document.activeElement).toBe(other);
});

it("lets go of the field with Escape and keeps a typed card as a draft, saying so", async () => {
  await open();
  const field = lane("Ideas").querySelector('textarea[aria-label="Add an idea"]') as HTMLInputElement;
  field.focus();
  await act(() => { field.value = "Half a thought"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(lane("Ideas").querySelector(".key-hint")).toBeNull();
  const esc = () => act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await esc();
  expect(field.value).toBe("Half a thought");
  expect(document.activeElement).not.toBe(field);
  expect(lane("Ideas").querySelector(".card-field-foot")?.textContent).toBe("Kept as a draft");
  // Typing on puts the line away; an empty field has nothing to keep.
  field.focus();
  await act(() => { field.value = ""; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await esc();
  expect(document.activeElement).not.toBe(field);
  expect(lane("Ideas").textContent).not.toContain("Kept as a draft");
});
