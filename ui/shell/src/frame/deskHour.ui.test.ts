// @vitest-environment happy-dom
// The desk at this hour (Labs), in the shell: with the switch off the home page has no light, arc or day's list. On, the page
// wears the light of the device's clock (morning, afternoon, evening, night) with the sun or moon on its arc, everything else
// on the page stays, and the day's list shows today's next Schedule event, a kept Cairn stone and the lit pane; each opens with
// one press and nothing happens on its own; nothing with a title shows while presenting; the drifting and the still light are
// both there for reduced motion.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { presenting } from "../state/audience";
import { cairnState, resetCairnForTest } from "../state/cairnStore";
import { emptyCairn, type Stone } from "../state/cairn";
import { deskScene, openDeskObject } from "../state/deskHourStore";
import { emptyLayout, type ShellLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { labCairn, labDeskHour, labMise, labNextThing, labSeasons } from "../state/labs";
import { NOTES_APP, SCHEDULE_APP } from "../state/mise";
import { __resetMiseForTests } from "../state/miseStore";
import { __resetNextForTests, nextClock, nextEvents, wireNextThing } from "../state/nextThingStore";
import { __resetRoomsForTests, currentRoomId } from "../state/roomsStore";
import { now } from "../state/sidebar";
import { apps, focusedId, layout, layoutHistory, toasts, winW } from "../state/store";
import { emptyHistory } from "../state/layoutHistory";
import { Home } from "./Home";
import { Panes } from "./Panes";

vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null }));

const EDITOR = "dev.mini.editor";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
const MIN = 60_000;
// Wednesday 9 December 2026, local time.
const day = (hh: number, mm = 0) => new Date(2026, 11, 9, hh, mm).getTime();
const NOW = day(9, 40);
const review = { id: "ev1", title: "Design review", start: NOW + 10 * MIN };
const retro = { id: "ev2", title: "Retro", start: day(16, 30) };
const keptStone = (): Stone => ({ id: "st1", paneId: "gone", appId: NOTES_APP, viewId: "main", app: "Notes", title: "Launch plan", kind: "edit", where: {}, about: "Finish the launch plan", state: "kept", how: "closed", createdAt: NOW - 3 * 60 * MIN, keptAt: NOW - 2 * 60 * MIN });
const oneEditor: ShellLayout = { mode: 2, items: [{ id: "e1", appId: EDITOR, viewId: "main", slot: "pane", col: 0 } as never] };

let root: HTMLElement;
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
const _byText = (t: string) => buttons().find((b) => b.textContent?.trim() === t);
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
const renderDesk = () => act(() => render(h(Home, { column: 1 }), root));
const setClock = (t: number) => act(() => { vi.setSystemTime(t); nextClock.value = t; });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  __resetNextForTests();
  __resetMiseForTests();
  __resetRoomsForTests("");
  currentRoomId.value = null;
  resetCairnForTest(emptyCairn());
  labDeskHour.value = false; labNextThing.value = false; labMise.value = false; labCairn.value = false; labSeasons.value = false;
  presenting.value = false;
  toasts.value = [];
  winW.value = 1600;
  layoutMode.value = "shell";
  apps.value = [app(SCHEDULE_APP, "Schedule"), app(NOTES_APP, "Notes"), app(EDITOR, "Editor")];
  layout.value = oneEditor;
  layoutHistory.value = emptyHistory;
  now.value = NOW;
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
  labDeskHour.value = false; labNextThing.value = false; labMise.value = false; labCairn.value = false; labSeasons.value = false;
  apps.value = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("on the home page", () => {
  it("with the lab off, there is no light, no arc and no list", () => {
    layout.value = emptyLayout();
    nextEvents.value = [retro];
    act(() => render(h(Panes, {}), root));
    expect(root.querySelector(".slot-empty .home-hi")?.textContent).toBe("Good morning");
    expect(root.querySelector(".dh-light, .dh-hour, .dh-list")).toBeNull();
    expect(deskScene.value).toBeNull();
  });

  it("with the lab on, the page keeps its apps and gains the light and the arc", () => {
    layout.value = emptyLayout();
    labDeskHour.value = true;
    act(() => render(h(Panes, {}), root));
    expect(root.querySelector(".dh-light")?.getAttribute("data-phase")).toBe("morning");
    expect(root.querySelector(".dh-light")?.getAttribute("aria-hidden")).toBe("true");
    expect(root.querySelector(".dh-time")?.textContent).toMatch(/^Morning · 9:40/);
    expect(root.querySelectorAll(".home-app").length).toBe(4); // the three apps and Library
    expect(root.querySelector(".dh-list")).toBeNull(); // nothing on today
  });

  it("shows the next thing once, as its card, with either lab on", () => {
    layout.value = emptyLayout();
    labDeskHour.value = true;
    nextEvents.value = [review];
    act(() => render(h(Panes, {}), root));
    expect(root.querySelectorAll(".next-thing")).toHaveLength(1);
    expect(root.querySelector(".next-thing-title")?.textContent).toBe("Open the notes for Design review");
    expect(root.querySelector(".dh-list")).toBeNull(); // the card is that meeting
  });
});

describe("the light of the hour", () => {
  beforeEach(() => { labDeskHour.value = true; });

  it("follows the device's clock through the four phases", () => {
    renderDesk();
    const dh = () => root.querySelector<HTMLElement>(".dh-hour");
    expect(dh()?.dataset.phase).toBe("morning");
    expect(dh()?.dataset.body).toBe("sun");
    setClock(day(14, 30));
    expect(dh()?.dataset.phase).toBe("afternoon");
    setClock(day(18, 15));
    expect(dh()?.dataset.phase).toBe("evening");
    expect(root.querySelector(".dh-time")?.textContent).toMatch(/^Evening · /);
    setClock(day(23, 5));
    expect(dh()?.dataset.phase).toBe("night");
    expect(dh()?.dataset.body).toBe("moon");
  });

  it("carries a still light beside the drifting one, so reduced motion can keep it from moving", () => {
    renderDesk();
    const dh = () => root.querySelector<HTMLElement>(".dh-hour");
    const still = dh()?.style.getPropertyValue("--dh-sx");
    const x = dh()?.style.getPropertyValue("--dh-x");
    setClock(day(10, 40));
    expect(dh()?.style.getPropertyValue("--dh-x")).not.toBe(x); // the light drifted with the hour
    expect(dh()?.style.getPropertyValue("--dh-sx")).toBe(still); // the still light did not
    expect(dh()?.dataset.stillBody).toBe("sun");
  });

  it("ticks with the minute while the lab is on, and reads Schedule only then", async () => {
    const read = vi.spyOn(api, "widgetRead").mockResolvedValue({ data: { items: [{ id: "ev2", title: "Retro", time: retro.start }] } } as never);
    labDeskHour.value = false;
    wireNextThing();
    await act(async () => { vi.advanceTimersByTime(2 * MIN); await flush(); });
    expect(read).not.toHaveBeenCalled();
    act(() => { labDeskHour.value = true; });
    await act(async () => { await flush(); });
    expect(read).toHaveBeenCalledWith(SCHEDULE_APP, "next");
    expect(nextEvents.value.map((e) => e.id)).toEqual(["ev2"]);
    const before = nextClock.value;
    await act(async () => { vi.advanceTimersByTime(MIN); await flush(); });
    expect(nextClock.value).toBeGreaterThan(before);
  });
});

describe("the day's list", () => {
  beforeEach(() => { labDeskHour.value = true; });

  it("shows today's next event as a card that opens Schedule in this pane with one press, and nothing before the press", async () => {
    nextEvents.value = [retro];
    renderDesk();
    const card = root.querySelector<HTMLButtonElement>("[data-kind=event]");
    expect(card?.textContent).toContain("Retro");
    expect(card?.getAttribute("aria-label")).toMatch(/^Retro, at .+\. Opens Schedule\.$/);
    expect(layout.value).toBe(oneEditor);
    await act(async () => { card?.click(); await flush(); });
    expect(layout.value.items.some((i) => i.appId === SCHEDULE_APP)).toBe(true);
    expect(layout.value.items.some((i) => i.appId === EDITOR)).toBe(true);
  });

  it("never names a private event", () => {
    nextEvents.value = [{ id: "p1", title: "Doctor", start: day(11), private: true }];
    renderDesk();
    expect(root.textContent).not.toContain("Doctor");
    expect(root.querySelector("[data-kind=event]")?.textContent).toContain("A private event");
  });

  it("a kept stone in an editing pane is the next thing, so it is on the page once, as its card", () => {
    cairnState.value = { ...emptyCairn(), stones: [keptStone()] };
    labCairn.value = true;
    renderDesk();
    expect(root.querySelector(".next-thing-title")?.textContent).toBe("Pick up Launch plan");
    expect(root.querySelector("[data-kind=stone]")).toBeNull();
  });

  it("shows a kept Cairn stone (with Cairn on) and picks it up with one press", async () => {
    // A reading pane's stone: The next thing picks up only edits, so this one is a row of its own.
    cairnState.value = { ...emptyCairn(), stones: [{ ...keptStone(), kind: "read" }] };
    renderDesk();
    expect(root.querySelector("[data-kind=stone]")).toBeNull(); // Cairn off: not read
    act(() => { labCairn.value = true; });
    const row = root.querySelector<HTMLButtonElement>("[data-kind=stone]");
    expect(row?.textContent).toContain("Launch plan");
    await act(async () => { row?.click(); await flush(); });
    expect(cairnState.value.stones[0]?.state).toBe("dissolved");
    expect(layout.value.items.some((i) => i.appId === NOTES_APP)).toBe(true);
  });

  it("shows nothing with a title while presenting", () => {
    nextEvents.value = [review, retro];
    cairnState.value = { ...emptyCairn(), stones: [keptStone()] };
    labCairn.value = true;
    renderDesk();
    expect(root.querySelectorAll(".dh-list li").length).toBeGreaterThan(0);
    act(() => { presenting.value = true; });
    expect(root.querySelector(".dh-list")).toBeNull();
    expect(root.querySelector(".dh-hour")).not.toBeNull(); // the page stays, quiet
    expect(root.textContent).not.toContain("Retro");
    expect(root.textContent).not.toContain("Launch plan");
  });

  it("goes to the lit pane from its row, and does nothing with the lab off", async () => {
    focusedId.value = null;
    expect(await openDeskObject({ kind: "pane", paneId: "e1", app: "Editor", rim: "needs" }, 1)).toBe(true);
    expect(focusedId.value).toBe("e1");
    expect(await openDeskObject({ kind: "pane", paneId: "gone", app: "Editor", rim: "needs" }, 1)).toBe(false);
    labDeskHour.value = false;
    focusedId.value = null;
    expect(await openDeskObject({ kind: "pane", paneId: "e1", app: "Editor", rim: "needs" }, 1)).toBe(false);
    expect(focusedId.value).toBeNull();
  });
});
