// @vitest-environment happy-dom
// The next thing (Labs), end to end in the shell: with the switch off nothing is read or offered. On, the empty pane shows
// one suggestion with its because line and what the press opens; the press opens or arranges in one undo step and the
// suggestion is not offered again for that moment; Not now is remembered on this device (with Undo) and a short quiet
// follows; Mise en place's card, when it has one, stands alone; nothing shows while presenting; the palette has one row.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { presenting } from "../state/audience";
import { cairnState, resetCairnForTest } from "../state/cairnStore";
import { emptyCairn, type Stone } from "../state/cairn";
import { gravityWeights } from "../state/gravity";
import { labCairn, labGravity, labMise, labNextThing } from "../state/labs";
import { sidebarEntries } from "../state/sidebar";
import { keyOf, type SbEntry } from "../state/sidebarModel";
import { columns, type ShellLayout } from "../state/layout";
import { emptyHistory } from "../state/layoutHistory";
import { NOTES_APP, SCHEDULE_APP } from "../state/mise";
import { __resetMiseForTests, miseEvents } from "../state/miseStore";
import { NEXT_KEY, QUIET_MS } from "../state/nextThing";
import { __resetNextForTests, nextClock, nextEvents, nextState, pullNextEvents, theNextThing, wireNextThing } from "../state/nextThingStore";
import { emptyRooms, type Room } from "../state/rooms";
import { __resetRoomsForTests, currentRoomId, roomsState } from "../state/roomsStore";
import { apps, layout, layoutHistory, toasts, undoLayout, winW } from "../state/store";
import { runCommand } from "./commands";
import { NEXT_DO, NEXT_NOT_NOW, nextThingPaletteCommands } from "./nextThingCommands";
import { keepHomeFocus, NextThingCard } from "./NextThingCard";

const EDITOR = "dev.mini.editor", TERM = "dev.mini.terminal";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
// Wednesday 9 December 2026, 9:40 local time.
const NOW = new Date(2026, 11, 9, 9, 40).getTime();
const MIN = 60_000;
const daysAgo = (d: number, hh: number, mm = 0) => { const x = new Date(NOW); x.setDate(x.getDate() - d); x.setHours(hh, mm, 0, 0); return x.getTime(); };
const start: ShellLayout = { mode: 1, items: [{ id: "t1", appId: TERM, viewId: "main", slot: "pane" }] };
const writing = (visits: number[]): Room => ({
  id: "rm_writing", name: "Writing", tabs: {}, members: [], focus: "c0", zoom: null, origin: "save", pinned: false, visitedAt: visits[visits.length - 1] ?? 0, visits, createdAt: 0, updatedAt: 0,
  layout: { id: "rm_writing", name: "Writing", kind: "bundle", pinned: false, mode: 2, weights: [1, 1], panes: [{ col: 0, appId: EDITOR, viewId: "main" }, { col: 1, appId: NOTES_APP, viewId: "main" }], createdAt: 0, updatedAt: 0 },
});
const review = { id: "ev1", title: "Design review", start: NOW + 10 * MIN };
const draftStone = (): Stone => ({ id: "st1", paneId: "gone", appId: NOTES_APP, viewId: "main", app: "Notes", title: "Launch plan", kind: "edit", where: {}, about: "Finish the launch plan", state: "draft", how: "closed", createdAt: NOW - 2 * 60 * MIN });

let root: HTMLElement;
const byText = (text: string) => [...document.querySelectorAll<HTMLElement>("button")].find((e) => e.textContent?.trim() === text);
const click = (el: Element | null | undefined) => act(() => { (el as HTMLElement).click(); });
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
/** The Undo of the toast shown last. */
const lastUndo = (): (() => void) => {
  const act = toasts.value.at(-1)?.onAction;
  if (!act) throw new Error("the last toast has no action");
  return act;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  localStorage.clear();
  __resetNextForTests();
  __resetMiseForTests();
  __resetRoomsForTests("");
  currentRoomId.value = null;
  resetCairnForTest(emptyCairn());
  labNextThing.value = false; labMise.value = false; labCairn.value = false; labGravity.value = false;
  presenting.value = false;
  toasts.value = [];
  winW.value = 1600;
  apps.value = [app(SCHEDULE_APP, "Schedule"), app(NOTES_APP, "Notes"), app(EDITOR, "Editor"), app(TERM, "Terminal")];
  layout.value = start;
  layoutHistory.value = emptyHistory;
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  __resetNextForTests();
  __resetMiseForTests();
  __resetRoomsForTests("");
  resetCairnForTest(emptyCairn());
  labNextThing.value = false; labMise.value = false; labCairn.value = false; labGravity.value = false;
  apps.value = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("with the lab off", () => {
  it("reads nothing and offers nothing", async () => {
    const read = vi.spyOn(api, "widgetRead").mockResolvedValue({ data: { items: [{ id: "ev1", title: "Design review", time: review.start }] } } as never);
    wireNextThing();
    await act(async () => { vi.advanceTimersByTime(2 * MIN); });
    expect(read).not.toHaveBeenCalled();
    nextEvents.value = [review];
    roomsState.value = { ...emptyRooms(), rooms: [writing([daysAgo(7, 9, 40), daysAgo(14, 9, 40)])] };
    expect(theNextThing.value).toBeNull();
    expect(nextThingPaletteCommands()).toEqual([]);
    expect(runCommand(NEXT_DO)).toBe(false);
    act(() => render(h(NextThingCard, {}), root));
    expect(root.querySelector(".next-thing")).toBeNull();
  });
});

describe("with the lab on", () => {
  beforeEach(() => { labNextThing.value = true; });

  it("reads Schedule's Up next rows once a minute while on, and only on this device", async () => {
    const read = vi.spyOn(api, "widgetRead").mockResolvedValue({ data: { items: [{ id: "ev1", title: "Design review", time: review.start }] } } as never);
    wireNextThing();
    await act(async () => { await flush(); });
    expect(read).toHaveBeenCalledWith(SCHEDULE_APP, "next");
    expect(nextEvents.value).toEqual([review]);
    await act(async () => { vi.advanceTimersByTime(MIN); await flush(); });
    expect(read).toHaveBeenCalledTimes(2);
    labNextThing.value = false;
    expect(nextEvents.value).toEqual([]);
  });

  it("the meeting and its notes: one card, one press, one undo", async () => {
    nextEvents.value = [review];
    roomsState.value = { ...emptyRooms(), rooms: [writing([daysAgo(7, 9, 40), daysAgo(14, 9, 40)])] };
    act(() => render(h(NextThingCard, {}), root));
    expect(root.querySelectorAll(".next-thing")).toHaveLength(1);
    expect(root.querySelector(".next-thing-title")?.textContent).toBe("Open the notes for Design review");
    expect(root.querySelector(".next-thing-because")?.textContent).toMatch(/^Because your .+ Design review starts in 10 minutes\.$/);
    expect(root.querySelector(".next-thing-opens")?.textContent).toBe("Opens Schedule beside Notes. Nothing is sent or run.");
    expect(root.querySelector(".next-thing")?.getAttribute("aria-describedby")).toBe("next-thing-because");

    await act(async () => { byText("Open")!.click(); await flush(); });
    expect(columns(layout.value).map((c) => [c.appId, c.params ?? null])).toEqual([[SCHEDULE_APP, null], [NOTES_APP, { query: "Design review" }]]);
    expect(layoutHistory.value.past).toHaveLength(1);
    expect(toasts.value.at(-1)).toMatchObject({ action: "Undo" });
    // Done once, the meeting is not offered again; the habit behind it is next.
    expect(theNextThing.value?.title).toBe("Open Writing");
    expect(JSON.parse(localStorage.getItem(NEXT_KEY)!).snoozed[`event:ev1:${review.start}`]).toBe(review.start + 15 * MIN);
    act(() => { undoLayout(); });
    expect(layout.value).toEqual(start);
  });

  it("the room you open at this hour: the press enters it", async () => {
    roomsState.value = { ...emptyRooms(), rooms: [writing([daysAgo(7, 9, 40), daysAgo(14, 9, 40)])] };
    act(() => render(h(NextThingCard, {}), root));
    expect(root.querySelector(".next-thing-because")?.textContent).toMatch(/^Because you usually open Writing on Wednesdays around /);
    await act(async () => { byText("Open the room")!.click(); await flush(); });
    expect(currentRoomId.value).toBe("rm_writing");
    expect(columns(layout.value).map((c) => c.appId)).toEqual([EDITOR, NOTES_APP]);
    expect(theNextThing.value).toBeNull();
  });

  it("the draft you left, from Cairn's stones (only with Cairn on): the press reopens it", async () => {
    act(() => { cairnState.value = { ...emptyCairn(), stones: [draftStone()] }; });
    expect(theNextThing.value).toBeNull();
    labCairn.value = true;
    act(() => render(h(NextThingCard, {}), root));
    expect(root.querySelector(".next-thing-title")?.textContent).toBe("Continue Launch plan");
    await act(async () => { byText("Continue")!.click(); await flush(); });
    expect(columns(layout.value).some((c) => c.appId === NOTES_APP)).toBe(true);
    expect(cairnState.value.stones[0]?.state).toBe("dissolved");
    expect(theNextThing.value).toBeNull();
  });

  it("Not now: remembered on this device, a quiet follows, Undo takes it back", () => {
    roomsState.value = { ...emptyRooms(), rooms: [writing([daysAgo(7, 9, 40), daysAgo(14, 9, 40)])] };
    act(() => render(h(NextThingCard, {}), root));
    const key = theNextThing.value!.key;
    click(byText("Not now"));
    expect(root.querySelector(".next-thing")).toBeNull();
    const stored = JSON.parse(localStorage.getItem(NEXT_KEY)!);
    expect(stored.snoozed[key]).toBeGreaterThan(NOW);
    expect(stored.dismissed["room:rm_writing"]).toEqual([NOW]);
    expect(stored.quietUntil).toBe(NOW + QUIET_MS);
    expect(toasts.value.at(-1)).toMatchObject({ text: "Not now. Mini remembers that on this device.", action: "Undo" });
    // A meeting still breaks through the quiet.
    act(() => { nextEvents.value = [review]; });
    expect(theNextThing.value?.kind).toBe("meeting");
    act(() => { nextEvents.value = []; });
    act(() => { toasts.value.at(-1)!.onAction!(); });
    expect(nextState.value.quietUntil).toBe(0);
    expect(theNextThing.value?.key).toBe(key);
  });

  it("Undo of one Not now leaves a later answer alone", () => {
    roomsState.value = { ...emptyRooms(), rooms: [writing([daysAgo(7, 9, 40), daysAgo(14, 9, 40)])] };
    act(() => render(h(NextThingCard, {}), root));
    const roomKey = theNextThing.value?.key ?? "";
    click(byText("Not now"));
    const undoRoom = lastUndo();
    // A meeting comes up and is answered too.
    vi.setSystemTime(NOW + MIN);
    act(() => { nextEvents.value = [review]; nextClock.value = NOW + MIN; });
    const meetingKey = theNextThing.value?.key ?? "";
    expect(theNextThing.value?.kind).toBe("meeting");
    click(byText("Not now"));
    expect(nextState.value.snoozed[meetingKey]).toBeGreaterThan(NOW);
    // The first toast's Undo takes back the room's answer only.
    act(() => { undoRoom(); });
    expect(nextState.value.snoozed[roomKey]).toBeUndefined();
    expect(nextState.value.dismissed["room:rm_writing"]).toBeUndefined();
    expect(nextState.value.snoozed[meetingKey]).toBeGreaterThan(NOW);
    expect(nextState.value.quietUntil).toBe(NOW + MIN + QUIET_MS);
    expect(JSON.parse(localStorage.getItem(NEXT_KEY) ?? "{}").snoozed[meetingKey]).toBeGreaterThan(NOW);
  });

  it("undoing two recent Not now answers oldest-first does not restart either quiet period", () => {
    const planning = { id: "ev2", title: "Planning", start: review.start + 5 * MIN };
    nextEvents.value = [review, planning];
    roomsState.value = { ...emptyRooms(), rooms: [writing([daysAgo(7, 9, 40), daysAgo(14, 9, 40)])] };
    act(() => render(h(NextThingCard, {}), root));
    const earlierKey = `event:${review.id}:${review.start}`;
    const laterKey = `event:${planning.id}:${planning.start}`;
    expect(theNextThing.value?.key).toBe(earlierKey);
    click(byText("Not now"));
    const undoEarlier = lastUndo();

    act(() => { vi.advanceTimersByTime(1000); nextClock.value = NOW + 1000; });
    expect(theNextThing.value?.key).toBe(laterKey); // meetings can break through a quiet period
    click(byText("Not now"));
    const undoLater = lastUndo();
    expect(toasts.value.map((t) => t.onAction)).toEqual(expect.arrayContaining([undoEarlier, undoLater]));
    const before = layout.value;
    const history = layoutHistory.value;

    act(undoEarlier);
    expect(nextState.value.snoozed[earlierKey]).toBeUndefined();
    expect(nextState.value.snoozed[laterKey]).toBe(planning.start + 15 * MIN);
    expect(nextState.value.dismissed["event:planning"]).toEqual([NOW + 1000]);
    expect(nextState.value.quietUntil).toBe(NOW + 1000 + QUIET_MS);

    act(undoLater);
    expect(layout.value).toBe(before);
    expect(layoutHistory.value).toBe(history);
    expect(nextState.value.snoozed).toEqual({});
    expect(nextState.value.dismissed).toEqual({});
    expect(nextState.value.quietUntil).toBe(0);
    expect(JSON.parse(localStorage.getItem(NEXT_KEY) ?? "{}").quietUntil).toBe(0);
    act(() => { nextEvents.value = []; });
    expect(theNextThing.value?.title).toBe("Open Writing");
  });

  it("an Undo pressed after the lab went off writes nothing", () => {
    roomsState.value = { ...emptyRooms(), rooms: [writing([daysAgo(7, 9, 40), daysAgo(14, 9, 40)])] };
    act(() => render(h(NextThingCard, {}), root));
    click(byText("Not now"));
    const undo = lastUndo();
    const stored = localStorage.getItem(NEXT_KEY);
    act(() => { labNextThing.value = false; });
    act(() => { undo(); });
    expect(localStorage.getItem(NEXT_KEY)).toBe(stored);
  });

  it("an answer from Schedule that arrives after the lab went off, or after a newer one, is not kept", async () => {
    const answers: ((v: unknown) => void)[] = [];
    vi.spyOn(api, "widgetRead").mockImplementation(() => new Promise((res) => { answers.push(res as (v: unknown) => void); }) as never);
    const row = (id: string) => ({ data: { items: [{ id, title: "Design review", time: review.start }] } });
    const first = pullNextEvents();
    const second = pullNextEvents();
    answers[1]?.(row("new"));
    await second;
    expect(nextEvents.value.map((e) => e.id)).toEqual(["new"]);
    answers[0]?.(row("old"));
    await first;
    expect(nextEvents.value.map((e) => e.id)).toEqual(["new"]);
    const third = pullNextEvents();
    labNextThing.value = false;
    nextEvents.value = [];
    answers[2]?.(row("late"));
    await third;
    expect(nextEvents.value).toEqual([]);
  });

  it("the tab you keep coming back to, from Gravity's weights (only with Gravity on, never a private row)", () => {
    const row: SbEntry = { appId: EDITOR, id: "f1", kind: "tab", title: "invite-flow.ts" };
    sidebarEntries.value = [row];
    gravityWeights.value = { [keyOf(row)]: { w: 8, at: NOW - 2 * 60 * MIN } };
    expect(theNextThing.value).toBeNull();
    labGravity.value = true;
    expect(theNextThing.value).toMatchObject({ kind: "tab", title: "Go back to invite-flow.ts", act: { kind: "tab", appId: EDITOR, entryId: "f1" } });
    sidebarEntries.value = [{ ...row, private: true }];
    expect(theNextThing.value).toBeNull();
    sidebarEntries.value = [];
    gravityWeights.value = {};
  });

  it("stands aside for Mise en place's card, so the page never shows two", () => {
    nextEvents.value = [review];
    labMise.value = true;
    miseEvents.value = [review];
    act(() => render(h(NextThingCard, {}), root));
    expect(root.querySelector(".next-thing")).toBeNull();
    labMise.value = false;
    act(() => render(h(NextThingCard, {}), root));
    expect(root.querySelector(".next-thing")).not.toBeNull();
  });

  it("nothing while presenting", () => {
    nextEvents.value = [review];
    presenting.value = true;
    expect(theNextThing.value).toBeNull();
    presenting.value = false;
    expect(theNextThing.value).not.toBeNull();
  });

  it("the palette has the one suggestion and Not now", () => {
    nextEvents.value = [review];
    const rows = nextThingPaletteCommands();
    expect(rows.map((r) => r.name)).toEqual([NEXT_DO, NEXT_NOT_NOW]);
    expect(rows[0].title).toBe("The next thing: Open the notes for Design review");
    expect(runCommand(NEXT_NOT_NOW)).toBe(true);
    expect(theNextThing.value).toBeNull();
    act(() => { nextClock.value = NOW + 16 * 60 * MIN; });
    expect(nextThingPaletteCommands()).toEqual([]);
  });
});

describe("where the keyboard goes when a card on Home was answered", () => {
  it("stays in sight, and the page stays where it was", async () => {
    const page = document.createElement("div");
    page.className = "slot-empty";
    page.innerHTML = '<button class="home-row">First</button><button class="home-app">Notes</button>';
    document.body.append(page);
    const [row, tile] = [...page.children] as HTMLElement[];
    row.getBoundingClientRect = () => new DOMRect(0, 40, 200, 40);
    tile.getBoundingClientRect = () => new DOMRect(0, innerHeight + 400, 80, 80);
    const tileFocus = vi.spyOn(tile, "focus"), rowFocus = vi.spyOn(row, "focus");
    keepHomeFocus();
    await vi.waitFor(() => expect(document.activeElement).toBe(row));
    expect(rowFocus).toHaveBeenCalledWith({ preventScroll: true });
    expect(tileFocus).not.toHaveBeenCalled();
    row.blur();
    tile.getBoundingClientRect = () => new DOMRect(0, 300, 80, 80);
    keepHomeFocus();
    await vi.waitFor(() => expect(document.activeElement).toBe(tile));
    page.remove();
  });
});
