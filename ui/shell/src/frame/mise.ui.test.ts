// @vitest-environment happy-dom
// Mise en place (Labs), end to end in the shell: with the switch off nothing is read or offered. On, a Schedule event in
// the next half hour, or a room you keep opening at this hour, puts a dashed card in the empty pane and a row in the
// palette; Set it up arranges the panes in one undo step (a room is entered), Put it back returns exactly what was on
// screen, Not now and Never for this are remembered on this device, and nothing shows while presenting.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { presenting } from "../state/audience";
import { labMise } from "../state/labs";
import { columns, dockOf, type ShellLayout } from "../state/layout";
import { emptyHistory } from "../state/layoutHistory";
import { MISE_KEY, NOTES_APP, SCHEDULE_APP } from "../state/mise";
import { __resetMiseForTests, canPutBack, miseEvents, miseProposals, miseState, putBackMise, setUpMise, wireMise } from "../state/miseStore";
import { emptyRooms, type Room } from "../state/rooms";
import { __resetRoomsForTests, currentRoomId, leaveRoom, roomsState } from "../state/roomsStore";
import { apps, dockSpan, layout, layoutHistory, swapItems, toasts, winW } from "../state/store";
import { MISE_PUT_BACK, misePaletteCommands } from "./miseCommands";
import { runCommand } from "./commands";
import { MiseCard } from "./MiseCard";
import { Toasts } from "./Overlays";
import { arrange } from "./Panes";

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
const review = { id: "ev1", title: "Design review", start: NOW + 12 * MIN };

let root: HTMLElement;
const byText = (text: string) => [...document.querySelectorAll<HTMLElement>("button")].find((e) => e.textContent?.trim() === text);
const click = (el: Element | null | undefined) => act(() => { (el as HTMLElement).click(); });

function setUpReviewFromCard() {
  act(() => { miseEvents.value = [review]; render(h(MiseCard, {}), root); });
  click(byText("Set it up"));
  expect(columns(layout.value).map((p) => p.appId)).toEqual([SCHEDULE_APP, NOTES_APP]);
}

function drawToasts() {
  act(() => render(h(Toasts, {}), root));
  const stack = root.querySelector(".mini-toasts");
  if (!stack) throw new Error("Missing toast stack");
  act(() => { stack.dispatchEvent(new MouseEvent("mouseenter")); });
  expect(stack.classList.contains("open")).toBe(true);
}

function putBackButton(name: string): HTMLButtonElement {
  const card = [...root.querySelectorAll(".mini-toast")].find((t) => t.querySelector(".tt")?.textContent === `Desk set for ${name}.`);
  expect(card?.hasAttribute("inert")).toBe(false);
  const button = [...(card?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === "Put it back");
  if (!button) throw new Error(`Missing Put it back for ${name}`);
  return button;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  localStorage.clear();
  __resetMiseForTests();
  __resetRoomsForTests("");
  labMise.value = false;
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
  __resetMiseForTests();
  __resetRoomsForTests("");
  labMise.value = false;
  apps.value = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("with the lab off", () => {
  it("reads nothing from Schedule and offers nothing", async () => {
    const read = vi.spyOn(api, "widgetRead").mockResolvedValue({ data: { items: [{ id: "ev1", title: "Design review", time: review.start }] } } as never);
    wireMise();
    await act(async () => { vi.advanceTimersByTime(2 * 60_000); });
    expect(read).not.toHaveBeenCalled();
    miseEvents.value = [review];
    roomsState.value = { ...emptyRooms(), rooms: [writing([daysAgo(7, 9, 40), daysAgo(14, 9, 40)])] };
    expect(miseProposals.value).toEqual([]);
    expect(misePaletteCommands()).toEqual([]);
    expect(runCommand(MISE_PUT_BACK)).toBe(false);
    act(() => render(h(MiseCard, {}), root));
    expect(root.querySelector(".mise")).toBeNull();
  });
});

describe("with the lab on", () => {
  beforeEach(() => { labMise.value = true; });

  it("reads Schedule's Up next rows once a minute while on", async () => {
    const read = vi.spyOn(api, "widgetRead").mockResolvedValue({ data: { kind: "timeline", items: [{ id: "ev1", title: "Design review", time: review.start }] } } as never);
    wireMise();
    await act(async () => { await Promise.resolve(); });
    expect(read).toHaveBeenCalledWith(SCHEDULE_APP, "next");
    expect(miseEvents.value).toEqual([review]);
    expect(miseProposals.value[0]?.title).toBe("Get panes ready for Design review");
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(read).toHaveBeenCalledTimes(2);
    labMise.value = false;
    expect(miseEvents.value).toEqual([]);
  });

  it("an event's desk: the card, Set it up in one undo step, then Put it back", () => {
    miseEvents.value = [review];
    act(() => render(h(MiseCard, {}), root));
    expect(root.querySelector(".mise-title")?.textContent).toBe("Get panes ready for Design review");
    expect(root.querySelector(".mise-because")?.textContent).toMatch(/^Because your .+ Design review starts in 12 minutes\.$/);
    expect(root.querySelector(".mise-apps")?.textContent).toBe("Opens Schedule beside Notes. It only arranges panes, and nothing is sent.");
    expect(root.querySelector(".mise .rm-mini.small")).not.toBeNull();

    click(byText("Set it up"));
    expect(columns(layout.value).map((c) => [c.appId, c.params ?? null])).toEqual([[SCHEDULE_APP, null], [NOTES_APP, { query: "Design review" }]]);
    expect(layoutHistory.value.past).toHaveLength(1);
    expect(toasts.value.at(-1)).toMatchObject({ text: "Desk set for Design review.", action: "Put it back" });
    // Set up once, it is not offered again for this moment, and Put it back is in the palette.
    expect(miseProposals.value).toEqual([]);
    expect(canPutBack.value).toBe(true);
    expect(misePaletteCommands().map((r) => r.name)).toEqual([MISE_PUT_BACK]);

    act(() => { toasts.value.at(-1)!.onAction!(); });
    expect(layout.value).toEqual(start);
    expect(canPutBack.value).toBe(false);
  });

  it("a desk set up from the home page, where the offer mostly is, is put back to the home page", () => {
    layoutHistory.value = { past: [start] };
    layout.value = { mode: 1, items: [] };
    miseEvents.value = [review];
    act(() => render(h(MiseCard, {}), root));
    click(byText("Set it up"));
    expect(toasts.value.at(-1)).toMatchObject({ text: "Desk set for Design review.", action: "Put it back" });
    act(() => { toasts.value.at(-1)?.onAction?.(); });
    expect(layout.value.items).toEqual([]);
    expect(layoutHistory.value.past).toEqual([start]);
  });

  it("Set it up and Put it back only arrange panes: one undo step each way, nothing sent", () => {
    const fetched = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network expected"));
    const calls = ["widgetRead", "coreSettings", "relayDevices"] as const;
    const spies = calls.map((m) => vi.spyOn(api, m as never).mockResolvedValue({} as never));
    const before = layout.value;
    miseEvents.value = [review];
    const first = miseProposals.value[0];
    expect(first && setUpMise(first)).toBe(true);
    expect(layout.value).not.toEqual(before);
    expect(layoutHistory.value.past).toHaveLength(1);
    expect(putBackMise()).toBe(true);
    expect(layout.value).toEqual(before);
    expect(layoutHistory.value.past).toHaveLength(0);
    expect(fetched).not.toHaveBeenCalled();
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });

  it("Put it back refuses once the panes changed, and runs out after 10 minutes", () => {
    miseEvents.value = [review];
    expect(setUpMise(miseProposals.value[0])).toBe(true);
    layout.value = { ...layout.value, items: layout.value.items.slice(0, 1) };
    expect(putBackMise()).toBe(false);
    expect(toasts.value.at(-1)?.text).toMatch(/Use Undo layout instead\.$/);

    layout.value = start;
    layoutHistory.value = emptyHistory;
    miseEvents.value = [{ ...review, id: "ev2", title: "Standup", start: NOW + 5 * MIN }];
    expect(setUpMise(miseProposals.value[0])).toBe(true);
    vi.advanceTimersByTime(11 * MIN);
    expect(putBackMise()).toBe(false);
  });

  it("Put it back does not undo newer swaps that returned the same desk", () => {
    setUpReviewFromCard();
    const preparedHistory = layoutHistory.value;
    act(() => swapItems(0, 1));
    expect(columns(layout.value).map((p) => p.appId)).toEqual([NOTES_APP, SCHEDULE_APP]);
    act(() => swapItems(0, 1));
    const latest = layout.value;
    const history = layoutHistory.value;
    expect(columns(latest).map((p) => p.appId)).toEqual([SCHEDULE_APP, NOTES_APP]);
    expect(history).not.toBe(preparedHistory);
    drawToasts();
    click(putBackButton(review.title));

    expect(layout.value).toBe(latest);
    expect(layoutHistory.value).toBe(history);
    expect(canPutBack.value).toBe(false);
  });

  it("Put it back does not erase a later third column added by the Three panes command", () => {
    setUpReviewFromCard();
    const arranged = layout.value;
    const history = layoutHistory.value;
    expect(arranged.mode).toBe(2);
    act(() => { expect(runCommand("layoutColumns.3")).toBe(true); });
    const latest = layout.value;
    expect(latest.mode).toBe(3);
    expect(latest.items).toEqual(arranged.items);
    expect(layoutHistory.value).toBe(history);

    drawToasts();
    click(putBackButton(review.title));
    expect(layout.value).toBe(latest);
    expect(layoutHistory.value).toBe(history);
    expect(canPutBack.value).toBe(false);
  });

  it("Put it back does not erase a later Dock under first column change", () => {
    const room = writing([daysAgo(7, 9, 35), daysAgo(14, 9, 45)]);
    const roomWithDock = { ...room, layout: { ...room.layout, dock: { appId: TERM, viewId: "main", size: 220, span: "all" as const } } };
    act(() => {
      roomsState.value = { ...emptyRooms(), rooms: [roomWithDock] };
      render(h(MiseCard, {}), root);
    });
    click(byText("Set it up"));
    expect(currentRoomId.value).toBe("rm_writing");
    try {
      const arranged = layout.value;
      const history = layoutHistory.value;
      expect(dockOf(arranged)?.appId).toBe(TERM);
      expect(arranged.dockSpan).toBe("all");
      act(() => dockSpan("first")); // Same setter as the Arrange menu.
      const latest = layout.value;
      expect(latest.dockSpan).toBeUndefined();
      expect(latest.items).toBe(arranged.items);
      expect(layoutHistory.value).toBe(history);

      drawToasts();
      click(putBackButton("Writing"));
      expect(currentRoomId.value).toBe("rm_writing");
      expect(layout.value).toBe(latest);
      expect(layoutHistory.value).toBe(history);
      expect(canPutBack.value).toBe(false);
    } finally { act(leaveRoom); }
  });

  it("Put it back still works after a width-only resize that does not record history", () => {
    setUpReviewFromCard();
    const before = layout.value;
    const history = layoutHistory.value;
    const pane = columns(before)[0];
    if (!pane) throw new Error("Missing the first pane of the desk");
    act(() => { expect(arrange({ kind: "resize", grip: 0, step: "fine", dir: 1 }, pane.id).ok).toBe(true); });
    expect(layout.value).not.toEqual(before);
    expect(layoutHistory.value).toBe(history);
    expect(canPutBack.value).toBe(true);

    drawToasts();
    click(putBackButton(review.title));
    expect(layout.value).toEqual(start);
  });

  it("a toast from an earlier desk does not put back the later room setup", () => {
    setUpReviewFromCard();
    const first = layout.value;
    act(() => {
      miseEvents.value = [];
      roomsState.value = { ...emptyRooms(), rooms: [writing([daysAgo(7, 9, 35), daysAgo(14, 9, 45)])] };
      const next = miseProposals.value[0];
      if (!next) throw new Error("Missing the proposed Writing room");
      expect(next.roomId).toBe("rm_writing");
      expect(setUpMise(next)).toBe(true);
    });
    const latest = layout.value;
    const history = layoutHistory.value;
    expect(currentRoomId.value).toBe("rm_writing");
    drawToasts();
    click(putBackButton(review.title));

    expect(currentRoomId.value).toBe("rm_writing");
    expect(layout.value).toBe(latest);
    expect(layoutHistory.value).toBe(history);
    expect(canPutBack.value).toBe(true);
    click(putBackButton("Writing"));
    expect(currentRoomId.value).toBeNull();
    expect(layout.value).toEqual(first);
  });

  it("a visible Put it back toast does nothing after the Lab is turned off", () => {
    setUpReviewFromCard();
    const prepared = layout.value;
    const history = layoutHistory.value;
    drawToasts();
    act(() => { labMise.value = false; });
    click(putBackButton(review.title));

    expect(layout.value).toBe(prepared);
    expect(layoutHistory.value).toBe(history);
  });

  it("a room you keep opening at this hour: entering it, and leaving it on Put it back", () => {
    roomsState.value = { ...emptyRooms(), rooms: [writing([daysAgo(7, 9, 35), daysAgo(14, 9, 45)])] };
    const [p] = miseProposals.value;
    expect(p).toMatchObject({ title: "Get panes ready for Writing", roomId: "rm_writing" });
    expect(p.because).toMatch(/^Because you usually open Writing on Wednesdays around .+\.$/);

    expect(runCommand(`mise:${p.key}`)).toBe(true);
    expect(currentRoomId.value).toBe("rm_writing");
    expect(columns(layout.value).map((c) => c.appId)).toEqual([EDITOR, NOTES_APP]);
    expect(roomsState.value.rooms[0].visits.at(-1)).toBe(NOW);

    expect(runCommand(MISE_PUT_BACK)).toBe(true);
    expect(layout.value).toEqual(start);
    expect(currentRoomId.value).toBeNull();
    // The room itself was not overwritten with the arrangement that came back.
    expect(roomsState.value.rooms[0].layout.panes!.map((x) => x.appId)).toEqual([EDITOR, NOTES_APP]);
  });

  it("a named desk's older toast does not put the panes back after leaving the Room", () => {
    act(() => {
      roomsState.value = { ...emptyRooms(), rooms: [writing([daysAgo(7, 9, 35), daysAgo(14, 9, 45)])] };
      render(h(MiseCard, {}), root);
    });
    click(byText("Set it up"));
    expect(currentRoomId.value).toBe("rm_writing");
    const arranged = layout.value;
    const history = layoutHistory.value;
    act(leaveRoom);
    expect(currentRoomId.value).toBeNull();
    expect(layout.value).toBe(arranged);
    expect(layoutHistory.value).toBe(history);

    drawToasts();
    click(putBackButton("Writing"));
    expect(layout.value).toBe(arranged);
    expect(layoutHistory.value).toBe(history);
    expect(canPutBack.value).toBe(false);
  });

  it("Not now and Never for this are remembered on this device", () => {
    miseEvents.value = [review];
    act(() => render(h(MiseCard, {}), root));
    click(byText("Not now"));
    expect(root.querySelector(".mise")).toBeNull();
    expect(Object.keys(JSON.parse(localStorage.getItem(MISE_KEY)!).snoozed)).toEqual([`event:ev1:${review.start}`]);
    expect(layout.value).toEqual(start);
    // Said and with an Undo, as The next thing's Not now is.
    expect(toasts.value.at(-1)).toMatchObject({ text: "Not now. Mini remembers that on this device.", action: "Undo" });
    act(() => { toasts.value.at(-1)?.onAction?.(); });
    expect(root.querySelector(".mise")).not.toBeNull();
    click(byText("Not now"));

    // The same meeting next week is offered again; Never for this rules it out for good, with an Undo.
    const nextWeek = { ...review, start: review.start + 2 * MIN, id: "ev1b" };
    act(() => { miseEvents.value = [nextWeek]; });
    expect(root.querySelector(".mise-title")?.textContent).toBe("Get panes ready for Design review");
    click(byText("Never for this"));
    expect(miseState.value.never).toEqual(["event:design review"]);
    expect(root.querySelector(".mise")).toBeNull();
    act(() => { toasts.value.at(-1)!.onAction!(); });
    expect(miseState.value.never).toEqual([]);
  });

  it("offers nothing while presenting, or for what is already on screen", () => {
    miseEvents.value = [review];
    presenting.value = true;
    expect(miseProposals.value).toEqual([]);
    presenting.value = false;
    expect(miseProposals.value).toHaveLength(1);
    layout.value = { mode: 2, items: [{ id: "s", appId: SCHEDULE_APP, viewId: "main", slot: "pane" }, { id: "n", appId: NOTES_APP, viewId: "main", slot: "pane" }] };
    expect(miseProposals.value).toEqual([]);
  });

  it("drops a Schedule read that lands after the lab went off", async () => {
    let resolve!: (v: never) => void;
    vi.spyOn(api, "widgetRead").mockReturnValue(new Promise((r) => { resolve = r as never; }) as never);
    wireMise();
    labMise.value = false;
    resolve({ data: { items: [{ id: "ev1", title: "Design review", time: review.start }] } } as never);
    await act(async () => { await Promise.resolve(); });
    expect(miseEvents.value).toEqual([]);
    expect(miseProposals.value).toEqual([]);
  });

  it("lists the desks in the palette with the reason and the apps", () => {
    miseEvents.value = [review];
    const [row] = misePaletteCommands();
    expect(row).toMatchObject({ title: "Get panes ready for Design review", icon: "columns" });
    expect(row.sub).toMatch(/Opens Schedule beside Notes\.$/);
    expect(row.keywords).toEqual(expect.arrayContaining(["desk", "design", "review"]));
  });
});
