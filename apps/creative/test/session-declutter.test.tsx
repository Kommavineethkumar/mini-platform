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
  lookAt: vi.fn(), clipboard: vi.fn(), external: vi.fn(), roomOptions: vi.fn(),
}));

vi.mock("@mini/sdk", async original => ({
  ...(await original<object>()),
  mini: {
    collab: {
      scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }),
      onScope: () => () => {},
      room: async (name: string, options: unknown) => { fx.roomOptions(name, options); return fx.room; },
    },
    settings: {},
    on: () => () => {},
    ui: { setTitle: () => {} },
    request: fx.external, cap: fx.external, portal: { request: fx.external }, kv: { set: fx.external },
  },
  liveSession: () => ({
    snapshot: () => fx.snap,
    subscribe: () => () => {},
    close() {},
    start: vi.fn(async () => ({ ok: true })),
    spotlight: vi.fn(async () => ({ ok: true })),
    lookAt: fx.lookAt,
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

function fakeRoom(entries: unknown[], project = false, workspaceId = "platform", name = "s.x1") {
  let rows = (entries as { id: string; value: Record<string, unknown>; pending?: true }[]).map(row => ({ ...row, seq: 1 }));
  const listeners = new Map<string, Set<() => void>>();
  const emit = (kind: string) => [...(listeners.get(kind) ?? [])].forEach(fn => fn());
  const room = {
    name,
    scope: { kind: project ? "project" : "personal", key: project ? "j/a/o/" + workspaceId + "/atlas" : "k",
      account: project ? "a" : undefined, orgId: project ? "o" : undefined, projectId: project ? "atlas" : undefined,
      workspaceId, label: { workspace: "Platform", project: "Atlas" }, self: by, role: "member",
      capabilities: { isPersonal: !project, canRead: true, canWrite: true, canArrange: true } },
    status: "live", readOnly: false as boolean, capabilities: { canRead: true },
    entries: () => rows, arrangement: () => ({}), presence: () => [], subscribe: (kind: string, fn: () => void) => {
      const set = listeners.get(kind) ?? new Set();
      listeners.set(kind, set); set.add(fn);
      return () => { set.delete(fn); };
    },
    get: (id: string) => rows.find(row => row.id === id), close: vi.fn(),
    accessListeners: () => listeners.get("access")?.size ?? 0,
    emit,
    statusAs(status: string) { room.status = status; emit("status"); },
    canRead(allowed: boolean) { room.capabilities.canRead = allowed; emit("access"); },
    remove(id: string) { rows = rows.filter(row => row.id !== id); emit("change"); },
    setRole(role: "viewer" | "member") {
      room.readOnly = role === "viewer"; room.scope.role = role;
      listeners.get("access")?.forEach(fn => fn());
    },
    stageDecision(id: string) {
      rows = rows.map(row => row.id === id ? { ...row, seq: row.seq + .5, pending: true, value: { ...row.value, lane: "decided" } } : row);
      emit("change");
    },
    confirmDecision(id: string) {
      rows = rows.map(row => { const { pending, ...rest } = row; return row.id === id && pending ? { ...rest, seq: Math.ceil(row.seq) } : row; });
      emit("change");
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

async function open(entries: unknown[] = twoCards(), project = false, workspace?: string, name?: string) {
  const room = fakeRoom(entries, project, workspace, name);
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

const decisions = () => [
  ...twoCards().map(row => row.value.t !== "card" ? row : { ...row, value: { ...row.value, lane: "decided" } }),
  { id: "waiting", value: { t: "card", text: "A private pending decision", lane: "decided", by, at: 4 }, pending: true },
  { id: "shortlisted", value: { t: "card", text: "An unconfirmed candidate", lane: "shortlist", by, at: 5 } },
];
const briefButton = (text: string) => { const chosen = card(text); return chosen && named(chosen, "Preview decision brief"); };
const briefPane = () => root.querySelector<HTMLElement>('section[aria-label="Private decision brief"]');
const briefText = () => briefPane()?.querySelector(".card-text")?.textContent;
const noEffects = (room: Awaited<ReturnType<typeof open>>) => {
  expect(room.update).not.toHaveBeenCalled(); expect(room.patch).not.toHaveBeenCalled(); expect(room.batch).not.toHaveBeenCalled();
  expect(fx.lookAt).not.toHaveBeenCalled(); expect(fx.external).not.toHaveBeenCalled(); expect(fx.clipboard).not.toHaveBeenCalled();
};
async function takeBrief(text: string) {
  const entry = briefButton(text);
  expect(entry).toBeDefined();
  await act(() => {
    entry?.focus();
    entry?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    entry?.click();
  });
}

it("locally previews just the selected committed decision for a viewer without exposing authors, votes or any other card", async () => {
  fx.lookAt.mockClear(); fx.external.mockClear(); fx.clipboard.mockClear();
  const clip = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: fx.clipboard } });
  try {
    fx.snap = hosting();
    const room = await open(decisions(), true);
    await act(() => room.setRole("viewer"));
    expect(briefButton("An unconfirmed candidate")).toBeUndefined();
    expect(briefButton("A private pending decision")).toBeUndefined();
    expect(briefPane()).toBeNull();
    await takeBrief("Customer day");
    expect(briefText()).toBe("Customer day");
    const pane = briefPane()!;
    expect(pane.textContent).toContain("Not shared.");
    expect(pane.textContent).not.toMatch(/Rico|Amy|Hack week|private pending|candidate|vote/i);
    expect(pane.querySelectorAll("button")).toHaveLength(1);
    expect(document.activeElement).toBe(pane);
    await act(() => { pane.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(briefPane()).toBeNull();
    expect(document.activeElement).toBe(briefButton("Customer day"));
    await takeBrief("Hack week");
    expect(briefText()).toBe("Hack week");
    expect(root.querySelectorAll('section[aria-label="Private decision brief"]')).toHaveLength(1);
    await click(named(briefPane()!, "Close preview"));
    expect(briefPane()).toBeNull();
    noEffects(room);
  } finally { if (clip) Object.defineProperty(navigator, "clipboard", clip); else Reflect.deleteProperty(navigator, "clipboard"); }
});

it("retires a brief on exact card sequence changes and after removed access even when it is immediately restored", async () => {
  fx.lookAt.mockClear(); fx.external.mockClear();
  const room = await open(decisions(), true);
  await takeBrief("Customer day");
  await act(() => room.revise("c1", "Another decision changed in the same room"));
  expect(briefText()).toBe("Customer day");
  await act(() => room.revise("c2", "Customer day"));
  expect(briefPane()).toBeNull();
  expect(document.activeElement).toBe(root.querySelector(".heading h1"));
  await takeBrief("Customer day");
  await act(() => { room.canRead(false); room.canRead(true); });
  expect(briefPane()).toBeNull();
  await takeBrief("Customer day");
  await act(() => room.remove("c2"));
  expect(briefPane()).toBeNull();
  expect(briefButton("Customer day")).toBeUndefined();
  noEffects(room);
});

it("never restores a retired brief across offline, replaced, closed, viewer or project transitions", async () => {
  fx.lookAt.mockClear(); fx.external.mockClear();
  const room = await open(decisions(), true);
  await takeBrief("Customer day");
  await act(() => { room.statusAs("offline"); room.statusAs("live"); });
  expect(briefPane()).toBeNull();
  await takeBrief("Customer day");
  await act(() => room.emit("replaced"));
  expect(briefPane()).toBeNull();
  await takeBrief("Customer day");
  await act(() => { room.scope.self = { id: "different-viewer", name: "Other member" }; room.emit("access"); });
  expect(briefPane()).toBeNull();
  await takeBrief("Customer day");
  await act(() => room.statusAs("closed"));
  expect(briefPane()).toBeNull();
  expect(briefButton("Customer day")).toBeUndefined();
  await act(() => render(null, root));
  const other = await open(decisions(), true, "other-platform");
  expect(briefPane()).toBeNull();
  await takeBrief("Customer day");
  expect(briefText()).toBe("Customer day");
  noEffects(room);
  noEffects(other);
});

it("refuses stale card buttons from a different room, personal scope or a newer same-worded revision", async () => {
  fx.lookAt.mockClear(); fx.external.mockClear();
  await open(decisions(), false);
  expect(briefButton("Customer day")).toBeUndefined();
  await act(() => render(null, root));
  const wrongRoom = await open(decisions(), true, "platform", "s.same-label-different-room");
  expect(briefButton("Customer day")).toBeUndefined();
  noEffects(wrongRoom);
  await act(() => render(null, root));
  const room = await open(decisions(), true);
  const held = briefButton("Customer day")!;
  expect(held).toBeDefined();
  await act(() => { room.revise("c2", "Customer day"); held.click(); });
  expect(briefPane()).toBeNull();
  await takeBrief("Customer day");
  expect(briefText()).toBe("Customer day");
  noEffects(room);
});

it("marks only the exact tentative Decided cards and clears each at its unchanged-wording numbered confirmation", async () => {
  fx.roomOptions.mockClear();
  const room = await open(twoCards().map(row => row.value.t === "card"
    ? { ...row, value: { ...row.value, lane: "shortlist" } } : row), true);
  const status = (text: string) => card(text)?.querySelector('[role="status"]')?.textContent;
  expect(status("Customer day")).toBeUndefined();
  await act(() => room.stageDecision("c2"));
  expect(lane("Decided").textContent).toContain("Customer day");
  expect(status("Customer day")).toBe("Pending confirmation");
  expect(status("Hack week")).toBeUndefined();
  expect(briefButton("Customer day")).toBeUndefined();
  await act(() => room.stageDecision("c1"));
  expect(status("Hack week")).toBe("Pending confirmation");
  await act(() => room.confirmDecision("c2"));
  expect(status("Customer day")).toBeUndefined();
  expect(briefButton("Customer day")).toBeDefined();
  expect(status("Hack week")).toBe("Pending confirmation");
  expect(briefButton("Hack week")).toBeUndefined();

  // A reconnect alone is not a receipt; a restored queued card remains tentative until confirmed.
  await act(() => room.statusAs("offline"));
  expect(status("Hack week")).toBe("Pending confirmation");
  await act(() => room.statusAs("live"));
  expect(status("Hack week")).toBe("Pending confirmation");
  expect(briefButton("Hack week")).toBeUndefined();
  await act(() => room.confirmDecision("c1"));
  expect(status("Hack week")).toBeUndefined();
  expect(briefButton("Hack week")).toBeDefined();
  expect(room.update).not.toHaveBeenCalled();
  expect(room.patch).not.toHaveBeenCalled();
  expect(fx.roomOptions).toHaveBeenCalledTimes(1);
  expect(fx.roomOptions).toHaveBeenCalledWith("s.x1", expect.objectContaining({ notifySetConfirmation: true }));
});

it("copies only numbered current cards and votes, including an exact decision after confirmation", async () => {
  fx.clipboard.mockClear(); fx.external.mockClear();
  const clip = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: fx.clipboard } });
  try {
    const room = await open(twoCards().map(row => row.id === "c2" ? { ...row, value: { ...row.value, lane: "shortlist" } }
      : row.value.t === "vote" ? { ...row, pending: true } : row), true);
    await click(named(header(), "More"));
    const pendingCopy = item("Copy summary");
    expect(pendingCopy).toBeDefined();
    // The approval may start before the already open menu gets a new render.
    await act(async () => { room.stageDecision("c2"); pendingCopy!.click(); await Promise.resolve(); });
    expect(fx.clipboard).toHaveBeenCalledTimes(1);
    const pending = fx.clipboard.mock.calls[0][0] as string;
    expect(pending).toContain("Brainstorm · 1 card");
    expect(pending).toContain("## Ideas\n\n- Hack week — Rico");
    expect(pending).not.toContain("Customer day");
    expect(pending).not.toContain("1 vote");
    expect(root.querySelector(".creative-notice")?.textContent).toContain("without changes still awaiting confirmation");

    await act(() => { room.confirmDecision("c2"); room.confirmDecision("v:c1:amy"); });
    await click(named(header(), "More"));
    const confirmedCopy = item("Copy summary");
    expect(confirmedCopy).toBeDefined();
    // Likewise, a newly arrived confirmed teammate edit should appear immediately.
    await act(async () => { room.revise("c1", "Review the pilot"); confirmedCopy!.click(); await Promise.resolve(); });
    expect(fx.clipboard).toHaveBeenCalledTimes(2);
    const confirmed = fx.clipboard.mock.calls[1][0] as string;
    expect(confirmed).toContain("Brainstorm · 2 cards");
    expect(confirmed).toContain("## Ideas\n\n- Review the pilot (1 vote) — Rico");
    expect(confirmed).toContain("## Decided\n\n- Customer day — Rico");
    expect(root.querySelector(".creative-notice")?.textContent).toContain("Summary copied. Paste it into a note or a message.");
    expect(room.update).not.toHaveBeenCalled();
    expect(room.patch).not.toHaveBeenCalled();
    expect(room.batch).not.toHaveBeenCalled();
    expect(fx.external).not.toHaveBeenCalled();
  } finally { if (clip) Object.defineProperty(navigator, "clipboard", clip); else Reflect.deleteProperty(navigator, "clipboard"); }
});

it("does not copy from a session menu that is still painted but no longer readable", async () => {
  fx.clipboard.mockClear();
  const clip = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: fx.clipboard } });
  try {
    const room = await open(twoCards(), true);
    await click(named(header(), "More"));
    const retained = item("Copy summary");
    expect(retained).toBeDefined();
    await act(() => { room.canRead(false); retained!.click(); });
    expect(fx.clipboard).not.toHaveBeenCalled();
  } finally { if (clip) Object.defineProperty(navigator, "clipboard", clip); else Reflect.deleteProperty(navigator, "clipboard"); }
});

it.each([false, true])("keeps a refused decision visible when Copy summary overlaps (late clipboard: %s)", async (late) => {
  const clip = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  let finishCopy = () => {};
  const writeText = vi.fn(() => late
    ? new Promise<void>(resolve => { finishCopy = resolve; })
    : Promise.resolve());
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    const room = await open(shortlisted(), true);
    let refuse!: (error: Error) => void;
    room.update.mockImplementationOnce(() => new Promise((_, reject) => { refuse = reject; }));
    const liveAlert = () => root.querySelector('.creative-notice [aria-live="assertive"]');
    await click(named(cardOf("Customer day"), "More for Customer day"));
    await click(item("Move to Decided"));
    await click(named(header(), "More"));
    await click(item("Copy summary"));
    await act(async () => { await Promise.resolve(); });
    expect(writeText).toHaveBeenCalledTimes(1);
    if (!late) expect(root.querySelector('.creative-notice [aria-live="polite"]')?.textContent).toContain("Summary copied");
    await act(async () => { refuse(new Error("Synthetic refusal")); });
    expect(liveAlert()?.textContent ?? "").toContain("couldn’t confirm this decision");
    if (late) await act(async () => { finishCopy(); await new Promise<void>(resolve => setTimeout(resolve, 0)); });
    expect(liveAlert()?.textContent ?? "").toContain("couldn’t confirm this decision");
    expect(liveAlert()?.getAttribute("aria-atomic")).toBe("true");
    expect(lane("Shortlist").textContent).toContain("Customer day");
    expect(briefButton("Customer day")).toBeUndefined();
    expect(room.update).toHaveBeenCalledExactlyOnceWith("c2", expect.objectContaining({ lane: "decided" }), { ifSeq: 1 });
    expect(room.patch).not.toHaveBeenCalled();
  } finally { if (clip) Object.defineProperty(navigator, "clipboard", clip); else Reflect.deleteProperty(navigator, "clipboard"); }
});

it("keeps a newer real vote error when an older decision attempt is refused", async () => {
  const room = await open(shortlisted(), true);
  let refuse!: (error: Error) => void;
  room.update.mockImplementationOnce(() => new Promise((_, reject) => { refuse = reject; }));
  await click(named(cardOf("Customer day"), "More for Customer day"));
  await click(item("Move to Decided"));
  room.update.mockRejectedValueOnce(new Error("Synthetic vote failure"));
  await click(named(cardOf("Hack week"), "Vote for Hack week, 1 vote"));
  await act(async () => { await Promise.resolve(); });
  const text = () => root.querySelector('.creative-notice [aria-live="assertive"]')?.textContent;
  expect(text()).toContain("Your vote was not counted");
  await act(async () => { refuse(new Error("Synthetic older refusal")); });
  expect(text()).toContain("Your vote was not counted");
  expect(room.update).toHaveBeenCalledTimes(2);
});
