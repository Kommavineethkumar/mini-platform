// @vitest-environment happy-dom
// The calm session: one More in the header, one More per card, quiet lanes, and every moved control still reachable.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CollabConflictError } from "@mini/sdk";
import { Session } from "../src/Session";

type Snap = Record<string, unknown>;
const fx = vi.hoisted(() => ({
  room: undefined as unknown,
  snap: undefined as unknown as Record<string, unknown>,
}));

vi.mock("@mini/sdk", async original => ({
  ...(await original<object>()),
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
}));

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

function fakeRoom(entries: unknown[]) {
  let rows = (entries as { id: string; value: Record<string, unknown>; pending?: true }[]).map(row => ({ ...row, seq: 1 }));
  const listeners = new Map<string, Set<() => void>>();
  const room = {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by, role: "member" },
    status: "live", readOnly: false as boolean, capabilities: { canRead: true },
    entries: () => rows, arrangement: () => ({}), presence: () => [], subscribe: (kind: string, fn: () => void) => {
      const set = listeners.get(kind) ?? new Set();
      listeners.set(kind, set); set.add(fn);
      return () => { set.delete(fn); };
    },
    get: (id: string) => rows.find(row => row.id === id), close: vi.fn(),
    accessListeners: () => listeners.get("access")?.size ?? 0,
    setRole(role: "viewer" | "member") {
      room.readOnly = role === "viewer"; room.scope.role = role;
      listeners.get("access")?.forEach(fn => fn());
    },
    revise(id: string, text: string, numbered = true) {
      rows = rows.map(row => row.id === id ? { ...row, seq: row.seq + Number(numbered), value: { ...row.value, text } } : row);
      listeners.get("change")?.forEach(fn => fn());
    },
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    update: vi.fn(async (_id: string, _value: unknown, _options?: { ifSeq: number }): Promise<{ pending?: true }> => ({})),
  };
  return room;
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); fx.snap = idle(); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu]")) n.remove();
});

async function open(entries: unknown[] = twoCards()) {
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

it("retires a card menu when edit access is lost and does not restore it when access returns", async () => {
  const room = await open();
  await click(named(cardOf("Customer day"), "More for Customer day"));
  expect(item("Move to Shortlist")).toBeDefined();
  await act(() => { room.setRole("viewer"); });
  expect(item("Move to Shortlist")).toBeUndefined();
  expect(item("Edit")).toBeUndefined();
  expect(item("Delete")).toBeUndefined();
  expect(card("Customer day")?.querySelector<HTMLButtonElement>("button.vote")?.disabled).toBe(true);
  expect(card("Customer day")).toBeDefined();
  expect(room.patch).not.toHaveBeenCalled();
  await act(() => { room.setRole("member"); });
  expect(items()).toEqual([]);
  await click(named(cardOf("Customer day"), "More for Customer day"));
  await click(item("Move to Shortlist"));
  expect(room.patch).toHaveBeenCalledTimes(1);
  expect(room.patch).toHaveBeenCalledWith("c2", { lane: "shortlist" }, expect.objectContaining({ text: "Customer day" }));
});

it("does not dispatch a retained Shortlist control after the exact role changed before repaint", async () => {
  const room = await open();
  await click(named(cardOf("Customer day"), "More for Customer day"));
  const stale = item("Move to Shortlist");
  expect(stale).toBeDefined();
  await act(() => { room.setRole("viewer"); stale?.click(); });
  expect(room.patch).not.toHaveBeenCalled();
  expect(items()).toEqual([]);
});

it("does not reopen the menu when access is lost and restored in one update", async () => {
  const room = await open();
  const more = () => named(cardOf("Customer day"), "More for Customer day");
  await click(more());
  expect(item("Move to Shortlist")).toBeDefined();
  await act(() => { room.setRole("viewer"); room.setRole("member"); });
  expect(card("Customer day")).toBeDefined();
  expect(more()?.getAttribute("aria-expanded")).toBe("false");
  expect(items()).toEqual([]);
  expect(room.patch).not.toHaveBeenCalled();
});

it("never dispatches a retained Shortlist option across an access loss and immediate regrant", async () => {
  const room = await open();
  const more = () => named(cardOf("Customer day"), "More for Customer day");
  const listeners = room.accessListeners();
  await click(more());
  const stale = item("Move to Shortlist")!;
  expect(stale).toBeDefined();
  await act(() => { room.setRole("viewer"); room.setRole("member"); stale.click(); });
  expect(room.patch).not.toHaveBeenCalled();
  expect(items()).toEqual([]);
  expect(room.accessListeners()).toBe(listeners);

  await click(more());
  await click(item("Move to Shortlist"));
  expect(room.patch).toHaveBeenCalledTimes(1);
  expect(room.patch).toHaveBeenCalledWith("c2", { lane: "shortlist" }, expect.objectContaining({ text: "Customer day" }));
  expect(room.accessListeners()).toBe(listeners);
});

it("stops watching card menu access on ordinary close and session unmount", async () => {
  const room = await open();
  const more = () => named(cardOf("Customer day"), "More for Customer day");
  const listeners = room.accessListeners();
  await click(more());
  expect(room.accessListeners()).toBe(listeners + 1);
  await act(() => { item("Move to Shortlist")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(items()).toEqual([]);
  expect(room.accessListeners()).toBe(listeners);
  await click(more());
  expect(room.accessListeners()).toBe(listeners + 1);
  await act(() => render(null, root));
  expect(room.accessListeners()).toBe(0);
});

it("retires the old review choice when a teammate changes the exact card; fresh More works for the revision", async () => {
  const room = await open();
  await click(named(cardOf("Customer day"), "More for Customer day"));
  const stale = item("Move to Shortlist");
  expect(stale).toBeDefined();
  await act(() => { room.revise("c2", "Customer day with written notes"); stale?.click(); });
  expect(room.patch).not.toHaveBeenCalled();
  expect(items()).toEqual([]);
  await click(named(cardOf("Customer day with written notes"), "More for Customer day with written notes"));
  await act(() => { room.revise("c2", "Customer day with new logistics", false); });
  expect(item("Move to Shortlist")).toBeUndefined();
  await click(named(cardOf("Customer day with new logistics"), "More for Customer day with new logistics"));
  await click(item("Move to Shortlist"));
  expect(room.patch).toHaveBeenCalledTimes(1);
  expect(room.patch).toHaveBeenCalledWith("c2", { lane: "shortlist" }, expect.objectContaining({ text: "Customer day with new logistics" }));
});

it("never takes focus from an unrelated current control while permission changes", async () => {
  const room = await open();
  const outside = named(header(), "All sessions")!;
  await click(named(cardOf("Customer day"), "More for Customer day"));
  outside.focus();
  expect(document.activeElement).toBe(outside);
  await act(() => { room.setRole("viewer"); });
  expect(document.activeElement).toBe(outside);
});

const shortlisted = () => twoCards().map(row => row.id === "c2" ? { ...row, value: { ...row.value, lane: "shortlist" } } : row);

it("records a Shortlist decision only against the exact current revision, without a merge base", async () => {
  const room = await open(shortlisted());
  await click(named(cardOf("Customer day"), "More for Customer day"));
  await click(item("Move to Decided"));
  expect(room.update).toHaveBeenCalledExactlyOnceWith("c2", expect.objectContaining({ text: "Customer day", lane: "decided" }), { ifSeq: 1 });
  expect(room.patch).not.toHaveBeenCalled();
  expect(root.querySelector(".creative-notice")).toBeNull();
});

it("leaves a changed idea in the Shortlist and never repeats the declined decision", async () => {
  const room = await open(shortlisted());
  room.update.mockImplementationOnce(async () => {
    room.revise("c2", "Customer day for product teams only");
    const latest = room.get("c2")!;
    throw new CollabConflictError({ ...latest, by: me.id, at: 2 });
  });
  await click(named(cardOf("Customer day"), "More for Customer day"));
  await click(item("Move to Decided"));
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(root.querySelector('.creative-notice [aria-live="assertive"]')?.textContent ?? "").toContain("This idea changed");
  expect(lane("Shortlist").textContent).toContain("Customer day for product teams only");
  expect(lane("Decided").textContent).not.toContain("Customer day");
  expect(room.update).toHaveBeenCalledTimes(1);
  expect(room.patch).not.toHaveBeenCalled();

  await click(named(cardOf("Customer day for product teams only"), "More for Customer day for product teams only"));
  await click(item("Move to Decided"));
  expect(room.update).toHaveBeenCalledTimes(2);
  expect(room.update).toHaveBeenLastCalledWith("c2", expect.objectContaining({ text: "Customer day for product teams only", lane: "decided" }), { ifSeq: 2 });
  await act(async () => { await Promise.resolve(); });
  expect(root.querySelector(".creative-notice")).toBeNull();
});

it("does not attempt a Shortlist decision offline or on a pending idea, but keeps ordinary moves available", async () => {
  const room = await open(shortlisted());
  room.status = "offline";
  await click(named(cardOf("Customer day"), "More for Customer day"));
  await click(item("Move to Decided"));
  expect(root.querySelector('.creative-notice [aria-live="assertive"]')?.textContent ?? "").toContain("Reconnect and review this idea");
  expect(room.update).not.toHaveBeenCalled();
  expect(room.patch).not.toHaveBeenCalled();
  await click(named(cardOf("Customer day"), "More for Customer day"));
  await click(item("Move to Ideas"));
  expect(room.patch).toHaveBeenCalledTimes(1);

  await act(() => render(null, root));
  const unsettled = await open(shortlisted().map(row => row.id === "c2" ? { ...row, pending: true as const } : row));
  await click(named(cardOf("Customer day"), "More for Customer day"));
  await click(item("Move to Decided"));
  expect(root.querySelector('.creative-notice [aria-live="assertive"]')?.textContent ?? "").toContain("This version isn’t confirmed");
  expect(unsettled.update).not.toHaveBeenCalled();
  expect(unsettled.patch).not.toHaveBeenCalled();
});

it("does not report an unacknowledged Shortlist decision as confirmed", async () => {
  const room = await open(shortlisted());
  room.update.mockResolvedValueOnce({ pending: true });
  await click(named(cardOf("Customer day"), "More for Customer day"));
  await click(item("Move to Decided"));
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(root.querySelector('.creative-notice [aria-live="assertive"]')?.textContent ?? "").toContain("couldn’t confirm this decision");
  expect(room.update).toHaveBeenCalledTimes(1);
  expect(room.patch).not.toHaveBeenCalled();
});

it("does not clear another card’s newer decision notice when an earlier choice is confirmed", async () => {
  const entries = shortlisted().map(row => row.id === "c1" ? { ...row, value: { ...row.value, lane: "shortlist" } } : row);
  const room = await open(entries);
  let settle!: (receipt: { pending?: true }) => void;
  room.update.mockImplementationOnce(() => new Promise(resolve => { settle = resolve; }));
  await click(named(cardOf("Customer day"), "More for Customer day"));
  await click(item("Move to Decided"));
  room.update.mockResolvedValueOnce({ pending: true });
  await click(named(cardOf("Hack week"), "More for Hack week"));
  await click(item("Move to Decided"));
  await act(async () => { await Promise.resolve(); });
  expect(root.querySelector('.creative-notice [aria-live="assertive"]')?.textContent ?? "").toContain("couldn’t confirm this decision");
  await act(async () => { settle({}); });
  expect(root.querySelector('.creative-notice [aria-live="assertive"]')?.textContent ?? "").toContain("couldn’t confirm this decision");
});

it("does not replace another card’s newer decision notice with an older conflict response", async () => {
  const entries = shortlisted().map(row => row.id === "c1" ? { ...row, value: { ...row.value, lane: "shortlist" } } : row);
  const room = await open(entries);
  let reject!: (error: Error) => void;
  room.update.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  await click(named(cardOf("Customer day"), "More for Customer day"));
  await click(item("Move to Decided"));
  room.update.mockResolvedValueOnce({ pending: true });
  await click(named(cardOf("Hack week"), "More for Hack week"));
  await click(item("Move to Decided"));
  await act(async () => { await Promise.resolve(); });
  expect(root.querySelector('.creative-notice [aria-live="assertive"]')?.textContent ?? "").toContain("couldn’t confirm this decision");

  await act(async () => {
    const current = room.get("c2")!;
    reject(new CollabConflictError({ ...current, by: me.id, at: 2 }));
  });
  const notice = root.querySelector('.creative-notice [aria-live="assertive"]')?.textContent ?? "";
  expect(notice).toContain("couldn’t confirm this decision");
  expect(notice).not.toContain("This idea changed");
});

it("shows the first card’s genuine conflict after a second card starts and succeeds silently", async () => {
  const entries = shortlisted().map(row => row.id === "c1" ? { ...row, value: { ...row.value, lane: "shortlist" } } : row);
  const room = await open(entries);
  let rejectFirst!: (error: Error) => void;
  let confirmSecond!: (receipt: { pending?: true }) => void;
  room.update.mockImplementationOnce(() => new Promise((_, reject) => { rejectFirst = reject; }));
  room.update.mockImplementationOnce(() => new Promise(resolve => { confirmSecond = resolve; }));

  await click(named(cardOf("Customer day"), "More for Customer day"));
  await click(item("Move to Decided"));
  await click(named(cardOf("Hack week"), "More for Hack week"));
  await click(item("Move to Decided"));
  expect(room.update).toHaveBeenCalledTimes(2);
  expect(room.patch).not.toHaveBeenCalled();

  await act(async () => {
    room.revise("c2", "Customer day for the design team");
    rejectFirst(new CollabConflictError({ ...room.get("c2")!, by: me.id, at: 2 }));
  });
  const conflict = () => root.querySelector('.creative-notice [aria-live="assertive"]')?.textContent ?? "";
  expect(conflict()).toContain("This idea changed");
  expect(lane("Shortlist").textContent).toContain("Customer day for the design team");

  await act(async () => { confirmSecond({}); });
  expect(conflict()).toContain("This idea changed");
  expect(room.update).toHaveBeenCalledTimes(2);
});
