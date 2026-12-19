// @vitest-environment happy-dom
// Seasons (Labs), what the first pass left out: turning the lab off lets go of the season's Do Not Disturb, a quiet season that
// replaces a quiet season re-arms it, the toast says why, Go back is tied to its own change, and with the lab off nothing is
// shown, offered or ticking.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { labSeasons } from "../state/labs";
import { applyProactiveSettings, dnd, dndEnds } from "../state/proactive";
import { emptyRooms } from "../state/rooms";
import { __resetRoomsForTests, roomsState } from "../state/roomsStore";
import { DAY_MIN, emptySeasons, makeSeason, type SeasonsState } from "../state/seasons";
import { __resetSeasonsForTests, activeSeason, deleteSeason, goBackSeason, seasonsState, turnOnSeason, updateSeason, wireSeasons } from "../state/seasonsStore";
import { layout, toasts, winW } from "../state/store";
import { runCommand } from "./commands";
import { SEASON_BACK, seasonsPaletteCommands } from "./seasonsCommands";
import { SeasonCard } from "./SeasonCard";
import { SeasonChip } from "./SeasonChip";

// Wednesday 9 December 2026, 10:00 local time: Work (quiet) runs until 17:00.
const WED = new Date(2026, 11, 9, 10, 0).getTime();
const work = makeSeason({ id: "s_work", name: "Work", workspace: "", quiet: true, slots: [{ days: [1, 2, 3, 4, 5], from: 540, to: 1020 }] });
const focus = makeSeason({ id: "s_focus", name: "Focus", workspace: "", quiet: true });
const play = makeSeason({ id: "s_play", name: "Play", workspace: "" });
const weekend = makeSeason({ id: "s_wknd", name: "Weekend", workspace: "", quiet: true, slots: [{ days: [0, 6], from: 0, to: DAY_MIN }] });
const seed = (o: Partial<SeasonsState> = {}) => { seasonsState.value = { ...emptySeasons(), seasons: [work, focus, play, weekend], ...o }; };

let root: HTMLElement;
let core: Record<string, unknown>;
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
// The first wiring reads the settings once more: let that finish before the test changes them.
const start = async () => { wireSeasons(); await settle(); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(WED);
  localStorage.clear();
  __resetSeasonsForTests();
  __resetRoomsForTests("");
  labSeasons.value = true;
  toasts.value = [];
  winW.value = 1600;
  layout.value = { mode: 1, items: [] };
  roomsState.value = emptyRooms();
  core = { "general.startPage": "restore" };
  applyProactiveSettings({});
  vi.spyOn(api, "coreSettings").mockImplementation(async () => ({ ...core }) as never);
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (patch) => { core = { ...core, ...patch }; return core as never; });
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  __resetSeasonsForTests();
  __resetRoomsForTests("");
  labSeasons.value = false;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Do Not Disturb a season set", () => {
  it("is let go when the lab is turned off, and the season is no longer on", async () => {
    seed();
    await start();
    expect(await turnOnSeason("s_wknd")).toBe(true);
    expect(dnd.value).toBe(true);
    expect(seasonsState.value.quietOwned).toBe(true);
    labSeasons.value = false;
    await settle();
    expect(dnd.value).toBe(false);
    expect(seasonsState.value).toMatchObject({ on: null, back: null, quietOwned: false });
    expect(activeSeason.value).toBeNull();
  });

  it("is left alone when the person turned it on themselves", async () => {
    seed();
    await start();
    applyProactiveSettings({ "dnd.enabled": true });
    expect(await turnOnSeason("s_wknd")).toBe(true);
    expect(seasonsState.value.quietOwned).toBe(false);
    labSeasons.value = false;
    await settle();
    expect(dnd.value).toBe(true);
  });

  it("runs to the end of the new season's stretch when one quiet season replaces another", async () => {
    seed();
    await start();
    expect(await turnOnSeason("s_work", "schedule")).toBe(true);
    expect(dndEnds.value).toBe(new Date(2026, 11, 9, 17, 0).getTime());
    // The schedule is edited while Work is on: Work now ends at 18:00. Picking Focus re-arms Do Not Disturb for that end.
    updateSeason("s_work", { slots: [{ days: [1, 2, 3, 4, 5], from: 540, to: 1080 }] });
    expect(await turnOnSeason("s_focus")).toBe(true);
    expect(dnd.value).toBe(true);
    expect(dndEnds.value).toBe(new Date(2026, 11, 9, 18, 0).getTime());
    expect(seasonsState.value.quietOwned).toBe(true);
    // Go back puts Work's own end back.
    expect(await goBackSeason()).toBe(true);
    expect(dndEnds.value).toBe(new Date(2026, 11, 9, 17, 0).getTime());
  });

  it("is let go when the season that owns it is deleted", async () => {
    seed();
    await start();
    expect(await turnOnSeason("s_wknd")).toBe(true);
    expect(deleteSeason("s_wknd")).toBe(true);
    await settle();
    expect(dnd.value).toBe(false);
    expect(seasonsState.value.quietOwned).toBe(false);
    expect(toasts.value.at(-1)?.text).toBe("Deleted the season Weekend. Do Not Disturb is off.");
  });
});

describe("saying why", () => {
  it("the toast carries the reason the chip gives, by schedule and by hand", async () => {
    seed();
    await start();
    expect(await turnOnSeason("s_work", "schedule")).toBe(true);
    expect(toasts.value.at(-1)?.text).toMatch(/^Work is on\. Do Not Disturb until .+\. Because your schedule has Work on .+\.$/);
    expect(await turnOnSeason("s_play")).toBe(true);
    expect(toasts.value.at(-1)?.text).toMatch(/Because you chose it at .+\./);
    act(() => render(h(SeasonChip, {}), root));
    expect(root.querySelector("[data-testid=season-chip]")?.getAttribute("aria-label")).toContain("Because you chose it at");
  });

  it("Go back says why too, and a second Go back says there is nothing to go back to", async () => {
    seed();
    await start();
    expect(await turnOnSeason("s_play")).toBe(true);
    expect(await goBackSeason()).toBe(true);
    expect(toasts.value.at(-1)?.text).toMatch(/^Back to no season\. Because you went back at .+\.$/);
    expect(await goBackSeason()).toBe(false);
  });

  it("an older toast's Go back does not undo the newest step", async () => {
    seed();
    await start();
    expect(await turnOnSeason("s_play")).toBe(true);
    const older = toasts.value.at(-1);
    vi.setSystemTime(WED + 60_000);
    expect(await turnOnSeason("s_focus")).toBe(true);
    act(() => { older?.onAction?.(); });
    await settle();
    expect(seasonsState.value.on?.id).toBe("s_focus");
  });
});

describe("with the lab off", () => {
  it("nothing is shown, offered, ticking or changed", async () => {
    labSeasons.value = false;
    seed({ seasons: [play] }); // nothing scheduled, so no offer (and no toast timer) to count
    await start();
    const idle = vi.getTimerCount();
    labSeasons.value = true;
    await settle();
    expect(vi.getTimerCount()).toBeGreaterThan(idle); // the lab on ticks
    labSeasons.value = false;
    await settle();
    expect(vi.getTimerCount()).toBe(idle);
    expect(await turnOnSeason("s_play")).toBe(false);
    act(() => render(h("div", {}, h(SeasonChip, {}), h(SeasonCard, {})), root));
    expect(root.textContent).toBe("");
    expect(seasonsPaletteCommands()).toEqual([]);
    expect(runCommand(SEASON_BACK)).toBe(false);
  });

  it.each(["lab off", "empty list"] as const)("leaves the same chip's retired Seasons menu closed after %s", (hidden) => {
    const first = makeSeason({ id: "fixture_a", name: "Fixture A", workspace: "" });
    const current = makeSeason({ id: "fixture_b", name: "Fixture B", workspace: "" });
    const restored = makeSeason({ id: "fixture_c", name: "Fixture C", workspace: "" });
    const chip = () => root.querySelector<HTMLButtonElement>("[data-testid=season-chip]");
    const menu = () => document.querySelector<HTMLElement>('[role="menu"][aria-label="Seasons"]');
    const names = () => [...(menu()?.querySelectorAll('[role="menuitem"]') ?? [])].map((e) => e.textContent);
    const net = vi.fn(async () => { throw new Error("Unexpected network from a local Seasons menu"); });
    vi.stubGlobal("fetch", net);
    const writes = vi.spyOn(localStorage, "setItem").mockImplementation(() => {});

    try {
      seed({ seasons: [first] });
      act(() => render(h(SeasonChip, {}), root));
      expect(chip()?.getAttribute("aria-expanded")).toBe("false");
      act(() => { chip()?.click(); });
      expect(chip()?.getAttribute("aria-expanded")).toBe("true");
      expect(names()).toEqual(["Fixture A, By hand only", "Edit seasons…"]);
      const originalMenu = menu();

      act(() => { seed({ seasons: [current] }); });
      expect(menu()).toBe(originalMenu);
      expect(names()).toEqual(["Fixture B, By hand only", "Edit seasons…"]);
      expect(chip()?.getAttribute("aria-expanded")).toBe("true");

      act(() => {
        if (hidden === "lab off") labSeasons.value = false;
        else seed({ seasons: [] });
      });
      expect(chip()).toBeNull();
      expect(menu()).toBeNull();

      act(() => {
        seed({ seasons: [restored] });
        if (hidden === "lab off") labSeasons.value = true;
      });
      expect(chip()?.textContent).toBe("No season");
      expect(seasonsState.peek().seasons).toEqual([restored]);
      expect(activeSeason.peek()).toBeNull();
      expect(toasts.peek()).toEqual([]);
      expect(api.coreSettings).not.toHaveBeenCalled();
      expect(api.saveCoreSettings).not.toHaveBeenCalled();
      expect(writes).not.toHaveBeenCalled();
      expect(net).not.toHaveBeenCalled();
      expect(chip()?.getAttribute("aria-expanded")).toBe("false");
      expect(menu()).toBeNull();

      act(() => { chip()?.click(); });
      expect(chip()?.getAttribute("aria-expanded")).toBe("true");
      expect(names()).toEqual(["Fixture C, By hand only", "Edit seasons…"]);
      expect(activeSeason.peek()).toBeNull();
      expect(writes).not.toHaveBeenCalled();
    } finally {
      writes.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("a change under way when the lab is turned off does not commit or toast", async () => {
    seed({ seasons: [{ ...weekend, start: "library" }] });
    await start();
    const p = turnOnSeason("s_wknd");
    labSeasons.value = false;
    expect(await p).toBe(false);
    expect(toasts.value).toEqual([]);
    expect(seasonsState.value.on).toBeNull();
    expect(core["general.startPage"]).toBe("restore");
  });
});
