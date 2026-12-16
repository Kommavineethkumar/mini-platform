// @vitest-environment happy-dom
// Seasons (Labs), end to end in the shell: with the switch off nothing is offered or changed. On, the schedule offers the
// season whose time has come (the chip, the empty pane, the palette, one toast), and only a press changes season: the
// room is entered in one undo step, its rooms go to the top of the list, the start page and Do Not Disturb follow, and a
// toast says so with Go back, which puts exactly that back. Allowed to change without asking, it changes and says so. A
// season chosen by hand holds; Not now holds for that stretch; nothing changes while presenting.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { presenting } from "../state/audience";
import { labSeasons } from "../state/labs";
import { columns, type ShellLayout } from "../state/layout";
import { emptyHistory } from "../state/layoutHistory";
import { applyProactiveSettings, dnd } from "../state/proactive";
import { emptyRooms, type Room } from "../state/rooms";
import { SAVE_DELAY, __resetRoomsForTests, currentRoomId, roomsState } from "../state/roomsStore";
import { DAY_MIN, SEASONS_KEY, emptySeasons, makeSeason, placedOf, type SeasonsState } from "../state/seasons";
import { __resetSeasonsForTests, activeSeason, goBackSeason, seasonOffer, seasonPlan, seasonsClock, seasonsState, turnOnSeason, wireSeasons } from "../state/seasonsStore";
import { apps, layout, layoutHistory, route, toasts, winW } from "../state/store";
import { runCommand } from "./commands";
import { SEASON_BACK, SEASON_EDIT, seasonsPaletteCommands } from "./seasonsCommands";
import { SeasonCard } from "./SeasonCard";
import { SeasonChip } from "./SeasonChip";

const EDITOR = "dev.mini.editor", TERM = "dev.mini.terminal", NOTES = "dev.mini.notes";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
// Friday 11 December 2026, 18:10 local time.
const FRI = new Date(2026, 11, 11, 18, 10).getTime();
const WED = new Date(2026, 11, 9, 10, 0).getTime();
const start: ShellLayout = { mode: 1, items: [{ id: "t1", appId: TERM, viewId: "main", slot: "pane" }] };
const room = (id: string, name: string, panes: string[], pinned = false): Room => ({
  id, name, tabs: {}, members: [], focus: "c0", zoom: null, origin: "save", pinned, ...(pinned ? { order: 0 } : {}), visitedAt: 1, visits: [], createdAt: 0, updatedAt: 0,
  layout: { id, name, kind: "bundle", pinned: false, mode: panes.length as 1 | 2, weights: panes.map(() => 1), panes: panes.map((appId, col) => ({ col, appId, viewId: "main" })), createdAt: 0, updatedAt: 0 },
});
const work = makeSeason({ id: "s_work", name: "Work", workspace: "", room: "rm_atlas", pins: ["rm_atlas"], start: "library", slots: [{ days: [1, 2, 3, 4, 5], from: 540, to: 1080 }] });
const weekend = makeSeason({ id: "s_wknd", name: "Weekend", workspace: "", room: "rm_home", pins: ["rm_home"], quiet: true, slots: [{ days: [5], from: 1080, to: DAY_MIN }, { days: [0, 6], from: 0, to: DAY_MIN }] });
const seed = (o: Partial<SeasonsState> = {}) => { seasonsState.value = { ...emptySeasons(), seasons: [work, weekend], on: { id: "s_work", how: "schedule", at: FRI - 9 * 3_600_000 }, ...o }; };

let root: HTMLElement;
let core: Record<string, unknown>;
let save: MockInstance<typeof api.saveCoreSettings>;
const byText = (text: string) => [...document.querySelectorAll<HTMLElement>("button")].find((e) => e.textContent?.trim() === text);
const click = (el: Element | null | undefined) => act(() => { (el as HTMLElement).click(); });
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(FRI);
  localStorage.clear();
  __resetSeasonsForTests();
  __resetRoomsForTests("");
  labSeasons.value = false;
  presenting.value = false;
  toasts.value = [];
  winW.value = 1600;
  apps.value = [app(EDITOR, "Editor"), app(TERM, "Terminal"), app(NOTES, "Notes")];
  layout.value = start;
  layoutHistory.value = emptyHistory;
  roomsState.value = { ...emptyRooms(), rooms: [room("rm_atlas", "Atlas", [EDITOR, TERM], true), room("rm_home", "Home", [NOTES])] };
  core = { "general.startPage": "restore" };
  applyProactiveSettings({});
  vi.spyOn(api, "coreSettings").mockImplementation(async () => ({ ...core }) as never);
  save = vi.spyOn(api, "saveCoreSettings").mockImplementation(async (patch) => { core = { ...core, ...patch }; return core as never; });
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  __resetSeasonsForTests();
  __resetRoomsForTests("");
  labSeasons.value = false;
  apps.value = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("with the lab off", () => {
  it("offers nothing, changes nothing and draws nothing", async () => {
    seed({ ask: false });
    wireSeasons();
    await act(async () => { vi.advanceTimersByTime(2 * 60_000); });
    expect(seasonPlan.value.kind).toBe("stay");
    expect(activeSeason.value).toBeNull();
    expect(await turnOnSeason("s_wknd")).toBe(false);
    expect(seasonsPaletteCommands()).toEqual([]);
    expect(runCommand(SEASON_EDIT)).toBe(false);
    act(() => render(h("div", {}, h(SeasonChip, {}), h(SeasonCard, {})), root));
    expect(root.innerHTML).toBe("<div></div>");
    expect(layout.value).toEqual(start);
    expect(save).not.toHaveBeenCalled();
  });
});

describe("with the lab on", () => {
  beforeEach(() => { labSeasons.value = true; });

  it("the schedule offers Weekend at 18:10 on Friday, in the chip, the empty pane and one toast", async () => {
    seed();
    const said = new Set<unknown>();
    const stop = toasts.subscribe((v) => { for (const t of v) if (t.action === "Change to Weekend") said.add(t); });
    wireSeasons();
    await settle();
    expect(seasonOffer.value?.season.id).toBe("s_wknd");
    act(() => { vi.advanceTimersByTime(3 * 60_000); });
    stop();
    expect(said.size).toBe(1); // said once, though the clock ticked
    act(() => render(h("div", {}, h(SeasonChip, {}), h(SeasonCard, {})), root));
    const chip = root.querySelector<HTMLElement>("[data-testid=season-chip]")!;
    expect(chip.textContent).toBe("Work· Weekend?");
    expect(chip.getAttribute("aria-label")).toMatch(/^Season: Work\. Because your schedule has Work on weekdays .+ to .+\. Mini offers Weekend\.$/);
    expect(root.querySelector(".season-card-title")?.textContent).toBe("Change to Weekend?");
    expect(root.querySelector(".season-card-why")?.textContent).toMatch(/^It is Friday .+\. Your schedule has Weekend on Fridays from .+\.$/);
    expect([...root.querySelectorAll(".season-card-brings li")].map((l) => l.textContent)).toEqual(["Opens the Home room", "Puts Home at the top of Rooms", "Do Not Disturb: only urgent alerts come through"]);
    // Nothing changed before the press.
    expect(layout.value).toEqual(start);
    expect(save).not.toHaveBeenCalled();
  });

  it("Change brings the room, its rooms and Do Not Disturb, says so, and Go back puts exactly that back", async () => {
    seed();
    act(() => render(h(SeasonCard, {}), root));
    click(byText("Change to Weekend"));
    await settle();
    expect(activeSeason.value?.id).toBe("s_wknd");
    expect(seasonsState.value.on).toMatchObject({ id: "s_wknd", how: "schedule", at: FRI });
    expect(currentRoomId.value).toBe("rm_home");
    expect(columns(layout.value).map((c) => c.appId)).toEqual([NOTES]);
    expect(layoutHistory.value.past).toHaveLength(1);
    expect(placedOf(roomsState.value)).toEqual(["rm_home"]);
    expect(dnd.value).toBe(true);
    expect(save).toHaveBeenCalledWith({ "dnd.enabled": false, "dnd.until": new Date(2026, 11, 14).getTime() });
    expect(seasonsState.value.quietOwned).toBe(true);
    const t = toasts.value.at(-1)!;
    expect(t.text).toMatch(/^Weekend is on\. Opened Home\. Placed its rooms at the top of Rooms\. Do Not Disturb until Monday .+\.$/);
    expect(t.action).toBe("Go back");
    // The empty pane now says which season is on and why.
    expect(root.querySelector(".season-line")?.textContent).toMatch(/^Weekend is on\. Because your schedule has Weekend on Fridays from .+\.$/);
    expect(JSON.parse(localStorage.getItem(SEASONS_KEY)!).on.id).toBe("s_wknd");

    act(() => { t.onAction!(); });
    await settle();
    expect(layout.value).toEqual(start);
    expect(currentRoomId.value).toBeNull();
    expect(placedOf(roomsState.value)).toEqual(["rm_atlas"]);
    expect(dnd.value).toBe(false);
    expect(seasonsState.value).toMatchObject({ on: { id: "s_work", how: "back" }, back: null, quietOwned: false });
    expect(toasts.value.at(-1)?.text).toMatch(/^Back to Work\. Put the panes back\. Because you went back to it at .+\.$/);
    // Gone back to by hand: the schedule does not offer Weekend again in this stretch.
    expect(seasonPlan.value.kind).toBe("stay");
  });

  it("Go back leaves panes alone once they changed", async () => {
    seed();
    expect(await turnOnSeason("s_wknd", "schedule")).toBe(true);
    layout.value = start;
    expect(await goBackSeason()).toBe(true);
    expect(layout.value).toEqual(start);
    expect(toasts.value.at(-1)?.text).toMatch(/^Back to Work\. Your panes changed since, so they stay as they are\. Because you went back to it at .+\.$/);
    expect(await goBackSeason()).toBe(false);
  });

  it("allowed to change without asking, it changes on schedule and says so with Go back", async () => {
    seed({ ask: false });
    wireSeasons();
    await settle();
    expect(activeSeason.value?.id).toBe("s_wknd");
    expect(toasts.value.at(-1)).toMatchObject({ action: "Go back" });
    expect(toasts.value.at(-1)!.text).toMatch(/^Weekend is on\./);
  });

  it("crosses the Friday schedule boundary, explains the automatic change and honours Go back on the next tick", async () => {
    vi.setSystemTime(new Date(2026, 11, 11, 17, 59));
    seed({ ask: false });
    wireSeasons();
    await settle();
    act(() => render(h(SeasonChip, {}), root));
    const label = () => root.querySelector("[data-testid=season-chip]")?.getAttribute("aria-label");
    expect(label()).toContain("Season: Work.");
    expect(dnd.value).toBe(false);

    act(() => { vi.advanceTimersByTime(60_000); });
    await settle();
    const change = toasts.value.at(-1);
    expect(change?.action).toBe("Go back");
    expect(change?.text).toContain("Because your schedule has Weekend on Fridays");
    expect(label()).toContain("Season: Weekend. Because your schedule has Weekend on Fridays");
    expect(currentRoomId.value).toBe("rm_home");
    expect(dnd.value).toBe(true);

    act(() => { change?.onAction?.(); });
    await settle();
    expect(label()).toContain("Season: Work. Because you went back to it at");
    expect(layout.value).toEqual(start);
    expect(placedOf(roomsState.value)).toEqual(["rm_atlas"]);
    expect(dnd.value).toBe(false);
    act(() => { vi.advanceTimersByTime(60_000); });
    await settle();
    expect(activeSeason.value?.id).toBe("s_work");
    expect(seasonPlan.value.kind).toBe("stay");
  });

  it("changes nothing and offers nothing while presenting", async () => {
    seed({ ask: false });
    presenting.value = true;
    wireSeasons();
    await settle();
    expect(activeSeason.value?.id).toBe("s_work");
    presenting.value = false;
    await settle();
    expect(activeSeason.value?.id).toBe("s_wknd");
  });

  it("Not now from the chip's menu holds for that stretch, kept on this device", async () => {
    seed();
    act(() => render(h(SeasonChip, {}), root));
    click(root.querySelector("[data-testid=season-chip]"));
    const items = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].map((e) => e.textContent);
    expect(items[0]).toBe("Change to Weekend");
    expect(items).toEqual(expect.arrayContaining(["Not now", "Edit seasons…"]));
    click([...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent === "Not now"));
    expect(seasonOffer.value).toBeNull();
    expect(JSON.parse(localStorage.getItem(SEASONS_KEY)!).snoozed).toEqual({ key: `s_wknd:${new Date(2026, 11, 11, 18).getTime()}`, until: new Date(2026, 11, 12).getTime() });
    expect(activeSeason.value?.id).toBe("s_work");
  });

  it("the palette changes season by hand, which holds, then goes back and opens the editor", async () => {
    vi.setSystemTime(WED);
    seasonsClock.value = WED;
    seed({ on: null });
    const rows = seasonsPaletteCommands();
    expect(rows.map((r) => r.title)).toEqual(["Change season to Work", "Change season to Weekend", "Edit seasons"]);
    expect(rows[0]!.sub).toMatch(/^Your schedule offers it now \(weekdays .+ to .+\)\.$/);
    expect(rows[1]!.sub).toMatch(/^Schedule: Fridays from .+; weekends, all day\. No season is on now\.$/);
    expect(runCommand("season:s_wknd")).toBe(true);
    await settle();
    expect(seasonsState.value.on).toMatchObject({ id: "s_wknd", how: "hand" });
    // Chosen by hand while Work's time runs: Work is not offered until the schedule's next change.
    expect(seasonPlan.value.kind).toBe("stay");
    expect(seasonsPaletteCommands().map((r) => r.name)).toEqual(["season:s_work", SEASON_BACK, SEASON_EDIT]);
    // This test's successful Go back is after the named Room has opened.
    await act(async () => { await vi.advanceTimersByTimeAsync(SAVE_DELAY + 50); });
    expect(runCommand(SEASON_BACK)).toBe(true);
    await settle();
    expect(seasonsState.value.on).toBeNull();
    expect(runCommand(SEASON_EDIT)).toBe(true);
    expect(route.value).toBe("seasons");
  });

  it("sets the season's start page and puts it back, but never where the organization fixed it", async () => {
    vi.setSystemTime(WED);
    seed({ on: null });
    expect(await turnOnSeason("s_work")).toBe(true);
    expect(core["general.startPage"]).toBe("library");
    expect(toasts.value.at(-1)!.text).toContain("Mini opens Library when it starts");
    await act(async () => { await vi.advanceTimersByTimeAsync(SAVE_DELAY + 50); });
    expect(await goBackSeason()).toBe(true);
    expect(core["general.startPage"]).toBe("restore");
    await act(async () => { await vi.advanceTimersByTimeAsync(SAVE_DELAY + 50); });

    core = { "general.startPage": "restore", "general.startPageLocked": true };
    expect(await turnOnSeason("s_work")).toBe(true);
    expect(core["general.startPage"]).toBe("restore");
    expect(save).not.toHaveBeenCalledWith({ "general.startPage": "library" }, expect.anything());
  });

  it("leaves Do Not Disturb alone when the person turned it on, and forgets it once they turn it off", async () => {
    vi.setSystemTime(WED);
    seed({ on: null });
    applyProactiveSettings({ "dnd.enabled": true });
    expect(await turnOnSeason("s_wknd")).toBe(true);
    expect(seasonsState.value.quietOwned).toBe(false);
    expect(await turnOnSeason("s_work")).toBe(true);
    expect(dnd.value).toBe(true); // theirs, so it stays on

    applyProactiveSettings({});
    seed({ on: null });
    wireSeasons();
    expect(await turnOnSeason("s_wknd")).toBe(true);
    expect(seasonsState.value.quietOwned).toBe(true);
    act(() => applyProactiveSettings({}));
    expect(seasonsState.value.quietOwned).toBe(false);
  });

  it("a season whose room is in another workspace leaves the panes and says why", async () => {
    vi.setSystemTime(WED);
    seed({ on: null, seasons: [{ ...work, workspace: "elsewhere", start: null }] });
    expect(await turnOnSeason("s_work")).toBe(true);
    expect(layout.value).toEqual(start);
    expect(placedOf(roomsState.value)).toEqual(["rm_atlas"]);
    expect(toasts.value.at(-1)?.text).toMatch(/^Work is on\. Its room is in another workspace, so the panes stay\. Because you chose it at .+\.$/);
  });
});
