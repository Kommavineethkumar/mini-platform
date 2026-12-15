// @vitest-environment happy-dom
// Isolate this real-clock-driven UI fixture: the proactive 30 s clock is a module singleton.
import { expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { presenting } from "../state/audience";
import { labSeasons } from "../state/labs";
import type { ShellLayout } from "../state/layout";
import { emptyHistory } from "../state/layoutHistory";
import { applyProactiveSettings, dnd, dndEnds } from "../state/proactive";
import { emptyRooms, type Room } from "../state/rooms";
import { SAVE_DELAY, __resetRoomsForTests, currentRoomId, roomsState } from "../state/roomsStore";
import { DAY_MIN, emptySeasons, makeSeason, placedOf } from "../state/seasons";
import { __resetSeasonsForTests, activeSeason, seasonOffer, seasonsState, wireSeasons } from "../state/seasonsStore";
import { apps, layout, layoutHistory, toasts, winW } from "../state/store";
import { SeasonCard } from "./SeasonCard";
import { SeasonChip } from "./SeasonChip";

const EDITOR = "dev.mini.editor", NOTES = "dev.mini.notes";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
const start: ShellLayout = { mode: 1, items: [{ id: "e1", appId: EDITOR, viewId: "main", slot: "pane" }] };
const room = (id: string, name: string, appId: string, pinned = false): Room => ({
  id, name, tabs: {}, members: [], focus: "c0", zoom: null, origin: "save", pinned, ...(pinned ? { order: 0 } : {}), visitedAt: 1, visits: [], createdAt: 0, updatedAt: 0,
  layout: { id, name, kind: "bundle", pinned: false, mode: 1, weights: [1], panes: [{ col: 0, appId, viewId: "main" }], createdAt: 0, updatedAt: 0 },
});
const WORK = makeSeason({ id: "s_work", name: "Work", workspace: "", room: "rm_atlas", pins: ["rm_atlas"], start: "library", slots: [{ days: [1, 2, 3, 4, 5], from: 540, to: 1080 }] });
const WEEKEND = makeSeason({ id: "s_weekend", name: "Weekend", workspace: "", room: "rm_home", pins: ["rm_home"], quiet: true, slots: [{ days: [0, 6], from: 0, to: DAY_MIN }] });
const SUNDAY_LATE = new Date(2026, 11, 13, 23, 59).getTime();
const MONDAY_MIDNIGHT = new Date(2026, 11, 14, 0, 0).getTime();
const MONDAY_BEFORE_WORK = new Date(2026, 11, 14, 8, 59).getTime();
const MONDAY_WORK = new Date(2026, 11, 14, 9, 0).getTime();
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });

it("lets Weekend quiet expire and returns to Work only after accepting Monday's offer", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(SUNDAY_LATE);
  localStorage.clear();
  __resetSeasonsForTests();
  __resetRoomsForTests("");
  presenting.value = false;
  labSeasons.value = true;
  toasts.value = [];
  winW.value = 1600;
  apps.value = [app(EDITOR, "Editor"), app(NOTES, "Notes")];
  layout.value = start;
  layoutHistory.value = emptyHistory;
  roomsState.value = { ...emptyRooms(), rooms: [room("rm_atlas", "Atlas", EDITOR, true), room("rm_home", "Home", NOTES)] };
  let core: Record<string, unknown> = { "general.startPage": "restore" };
  applyProactiveSettings(core);
  vi.spyOn(api, "coreSettings").mockImplementation(async () => ({ ...core }) as never);
  const save = vi.spyOn(api, "saveCoreSettings").mockImplementation(async (patch) => { core = { ...core, ...patch }; return core as never; });
  seasonsState.value = {
    ...emptySeasons(), seasons: [WORK, WEEKEND],
    on: { id: "s_work", how: "schedule", at: new Date(2026, 11, 11, 9).getTime() },
  };

  const root = document.createElement("div");
  document.body.append(root);
  const workOffers = new Set<unknown>();
  const stop = toasts.subscribe((items) => { for (const t of items) if (t.action === "Change to Work") workOffers.add(t); });
  const label = () => root.querySelector("[data-testid=season-chip]")?.getAttribute("aria-label");
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((el) => el.textContent?.trim() === text);
  const click = (el: Element | null | undefined) => { expect(el).toBeTruthy(); act(() => (el as HTMLElement).click()); };
  const advance = (delta: number) => act(async () => { await vi.advanceTimersByTimeAsync(delta); });
  try {
    wireSeasons();
    await settle();
    act(() => render(h("div", {}, h(SeasonChip, {}), h(SeasonCard, {})), root));
    expect(label()).toContain("Mini offers Weekend.");
    click(button("Change to Weekend"));
    await settle();
    expect(currentRoomId.value).toBe("rm_home");
    expect(placedOf(roomsState.value)).toEqual(["rm_home"]);
    expect(dnd.value).toBe(true);
    expect(dndEnds.value).toBe(MONDAY_MIDNIGHT);

    await advance(MONDAY_MIDNIGHT - Date.now());
    expect(dnd.value).toBe(false);
    expect(seasonsState.value.quietOwned).toBe(false);
    expect(activeSeason.value?.id).toBe("s_weekend");
    expect(currentRoomId.value).toBe("rm_home");
    expect(seasonOffer.value).toBeNull();
    await advance(MONDAY_BEFORE_WORK - Date.now());
    expect(seasonOffer.value).toBeNull();
    expect(workOffers.size).toBe(0);

    await advance(MONDAY_WORK - Date.now());
    expect(label()).toContain("Mini offers Work.");
    expect(root.querySelector(".season-card-title")?.textContent).toBe("Change to Work?");
    expect(root.querySelector(".season-card-why")?.textContent).toMatch(/^It is Monday .+\. Your schedule has Work on weekdays .+\.$/);
    expect(workOffers.size).toBe(1);
    await advance(2 * 60_000);
    expect(workOffers.size).toBe(1);
    expect(activeSeason.value?.id).toBe("s_weekend");
    expect(currentRoomId.value).toBe("rm_home");
    expect(core["general.startPage"]).toBe("restore");

    click(button("Change to Work"));
    await settle();
    expect(label()).toContain("Season: Work. Because your schedule");
    expect(currentRoomId.value).toBe("rm_atlas");
    expect(placedOf(roomsState.value)).toEqual(["rm_atlas"]);
    expect(core["general.startPage"]).toBe("library");
    expect(dnd.value).toBe(false);

    const pressGoBack = () => {
      click(root.querySelector("[data-testid=season-chip]"));
      click([...document.querySelectorAll("[role=menuitem]")].find((el) => el.textContent?.startsWith("Go back to Weekend")));
    };
    const undo = seasonsState.value.back;
    const workLayout = layout.value;
    const savesBeforeUndo = save.mock.calls.length;
    expect(undo?.room).toBe("rm_home");
    pressGoBack();
    await settle();
    expect(label()).toContain("Season: Work. Because your schedule");
    expect(currentRoomId.value).toBe("rm_atlas");
    expect(layout.value).toEqual(workLayout);
    expect(placedOf(roomsState.value)).toEqual(["rm_atlas"]);
    expect(core["general.startPage"]).toBe("library");
    expect(dnd.value).toBe(false);
    expect(save).toHaveBeenCalledTimes(savesBeforeUndo);
    expect(seasonsState.value.back).toEqual(undo);
    expect(toasts.value.at(-1)?.text).toMatch(/could not reopen the previous room.*Go back is still available/i);

    await advance(SAVE_DELAY + 50);
    pressGoBack();
    await settle();
    expect(label()).toContain("Season: Weekend. Because you went back to it at");
    expect(currentRoomId.value).toBe("rm_home");
    expect(placedOf(roomsState.value)).toEqual(["rm_home"]);
    expect(core["general.startPage"]).toBe("restore");
    // Going back reverses what Work changed, not the Weekend setting that had already expired.
    expect(dnd.value).toBe(false);
    await advance(60_000);
    expect(workOffers.size).toBe(1);
  } finally {
    stop();
    act(() => render(null, root));
    root.remove();
    __resetSeasonsForTests();
    __resetRoomsForTests("");
    labSeasons.value = false;
    apps.value = [];
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});
