// @vitest-environment happy-dom
// Seasons' editor: off behind its lab; empty, it starts from Work and Weekend or from what is on now; each season's name,
// room, rooms at the top, start page, quiet and schedule are edited in place and kept on this device; a season can be
// turned on by hand, moved, and deleted with an Undo; the schedule asks first unless the person lets it change.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { labSeasons } from "../../state/labSignals";
import { applyProactiveSettings } from "../../state/proactive";
import { emptyRooms, type Room } from "../../state/rooms";
import { __resetRoomsForTests, currentRoomId, roomsState } from "../../state/roomsStore";
import { SEASONS_KEY } from "../../state/seasons";
import { __resetSeasonsForTests, seasonsState } from "../../state/seasonsStore";
import { apps, toasts } from "../../state/store";
import { SeasonsPage } from "./index";
import { must } from "../../testSupport";

const NOTES = "dev.mini.notes";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const room = (id: string, name: string): Room => ({
  id, name, tabs: {}, members: [], focus: "c0", zoom: null, origin: "save", pinned: false, visitedAt: 1, visits: [], createdAt: 0, updatedAt: 0,
  layout: { id, name, kind: "bundle", pinned: false, mode: 1, weights: [1], panes: [{ col: 0, appId: NOTES, viewId: "main" }], createdAt: 0, updatedAt: 0 },
});

let root: HTMLElement;
const props = { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() };
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
const button = (text: string) => buttons().find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text);
const click = (el: Element | null | undefined) => act(() => { (el as HTMLElement).click(); });
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
const stored = () => JSON.parse(must(localStorage.getItem(SEASONS_KEY)));
const draw = () => act(() => render(h(SeasonsPage, props), root));
const input = (el: HTMLInputElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });

beforeEach(() => {
  localStorage.clear();
  __resetSeasonsForTests();
  __resetRoomsForTests("");
  toasts.value = [];
  apps.value = [app(NOTES, "Notes")];
  roomsState.value = { ...emptyRooms(), rooms: [room("rm_home", "Home"), room("rm_atlas", "Atlas")] };
  applyProactiveSettings({});
  vi.spyOn(api, "coreSettings").mockResolvedValue({} as never);
  vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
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
  vi.restoreAllMocks();
});

describe("the Seasons editor", () => {
  it("is a lab: off, the page points to Settings › Advanced › Labs", () => {
    draw();
    expect(root.textContent).toContain("Seasons is a lab");
    click(button("Open Labs"));
    expect(props.navigate).toHaveBeenCalledWith("settings", { section: "labs" });
  });

  it("starts from Work and Weekend, each with a schedule and nothing else", () => {
    labSeasons.value = true;
    draw();
    expect(root.textContent).toContain("No seasons yet");
    expect(root.querySelector(".ss-now")?.textContent).toContain("No season is on.");
    click(button("Start with Work and Weekend"));
    expect([...root.querySelectorAll(".ss-name")].map((e) => e.textContent)).toEqual(["Work", "Weekend"]);
    expect(root.querySelector(".ss-sched legend")?.textContent).toMatch(/^Schedule: weekdays .+ to .+$/);
    expect(stored().seasons.map((s: { name: string; quiet: boolean; room: null }) => [s.name, s.quiet, s.room])).toEqual([["Work", false, null], ["Weekend", false, null]]);
  });

  it("a new season from now takes the room you are in", () => {
    labSeasons.value = true;
    currentRoomId.value = "rm_atlas";
    draw();
    click(button("New season from now"));
    expect(seasonsState.value.seasons[0]).toMatchObject({ name: "Season", room: "rm_atlas", pins: null, quiet: false });
    expect(root.querySelector<HTMLSelectElement>("select")?.value).toBe("rm_atlas");
  });

  it("edits a season in place: name, rooms at the top, quiet, and its schedule", () => {
    labSeasons.value = true;
    draw();
    click(button("Start with Work and Weekend"));
    const work = root.querySelector<HTMLElement>(".ss-season")!;
    input(work.querySelector<HTMLInputElement>("input:not([type=time])")!, "Day job");
    expect(must(seasonsState.value.seasons[0]).name).toBe("Day job");
    // An empty name is not stored; the old one stays.
    input(work.querySelector<HTMLInputElement>("input:not([type=time])")!, "");
    expect(must(seasonsState.value.seasons[0]).name).toBe("Day job");

    // Rooms at the top and Do Not Disturb wait under the season's "More options" fold, which opens once one is set.
    const fold = work.querySelector("details.set-disc") as HTMLDetailsElement;
    expect(fold.querySelector("summary")?.textContent).toBe("More options");
    expect(fold.open).toBe(false);
    expect(fold.contains(button("Keep Day job's own rooms at the top of Rooms") ?? null)).toBe(true);
    expect(fold.contains(button("Do Not Disturb while Day job is on") ?? null)).toBe(true);
    click(button("Keep Day job's own rooms at the top of Rooms"));
    expect(fold.open).toBe(true);
    click([...work.querySelectorAll<HTMLButtonElement>(".ss-row button")].find((b) => b.textContent === "Atlas"));
    expect(must(seasonsState.value.seasons[0]).pins).toEqual(["rm_atlas"]);
    click(button("Do Not Disturb while Day job is on"));
    expect(must(seasonsState.value.seasons[0]).quiet).toBe(true);
    expect([...work.querySelectorAll(".ss-brings li")].map((l) => l.textContent)).toEqual(["Leaves the panes as they are", "Puts Atlas at the top of Rooms", "Do Not Disturb: only urgent alerts come through"]);

    // Saturday on, Monday off; the last day cannot be taken away.
    click(work.querySelector('button[aria-label="Saturday"]'));
    click(work.querySelector('button[aria-label="Monday"]'));
    expect(must(must(seasonsState.value.seasons[0]).slots[0]).days).toEqual([2, 3, 4, 5, 6]);
    const [from, to] = [...work.querySelectorAll<HTMLInputElement>("input[type=time]")];
    input(must(from), "08:30");
    input(must(to), "00:00");
    expect(must(seasonsState.value.seasons[0]).slots[0]).toMatchObject({ from: 510, to: 1440 });
    input(must(to), "08:30"); // the same as from: not made
    expect(must(must(seasonsState.value.seasons[0]).slots[0]).to).toBe(1440);
    click(button("Add a time"));
    expect(must(seasonsState.value.seasons[0]).slots).toHaveLength(2);
    click(button("Remove this time from Day job"));
    expect(must(seasonsState.value.seasons[0]).slots).toHaveLength(1);
    expect(stored().seasons[0].name).toBe("Day job");
  });

  it("turns a season on by hand, moves one up, deletes one with an Undo", async () => {
    labSeasons.value = true;
    draw();
    click(button("Start with Work and Weekend"));
    click(buttons().filter((b) => b.textContent === "Turn on now")[1]);
    await settle();
    expect(seasonsState.value.on).toMatchObject({ how: "hand" });
    expect(root.querySelector(".ss-badge")?.closest(".ss-season")?.querySelector(".ss-name")?.textContent).toBe("Weekend");
    expect(root.querySelector(".ss-now")?.textContent).toMatch(/^Weekend is on\. Because you chose it at .+/);
    expect(button("Go back to no season")).toBeTruthy();

    click(button("Move Weekend up"));
    expect([...root.querySelectorAll(".ss-name")].map((e) => e.textContent)).toEqual(["Weekend", "Work"]);
    expect(button("Move Weekend up")?.disabled).toBe(true);

    click(button("Delete Work"));
    expect(seasonsState.value.seasons.map((s) => s.name)).toEqual(["Weekend"]);
    act(() => { must(toasts.value.at(-1)).onAction!(); });
    expect(seasonsState.value.seasons.map((s) => s.name)).toEqual(["Weekend", "Work"]);
  });

  it("the schedule asks first until the person lets it change", () => {
    labSeasons.value = true;
    draw();
    expect(root.querySelector(".ss-ask")?.textContent).toContain("Off: when a season's time comes, Mini offers it");
    click(button("Change season on schedule without asking"));
    expect(stored().ask).toBe(false);
    expect(root.querySelector(".ss-ask")?.textContent).toContain("On: Mini changes season when its time comes and says so, with Go back.");
  });
});
