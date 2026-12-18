// @vitest-environment happy-dom
// Kudos (Labs): your kudos wall on Creative's Home. The header shows how many came in since you last looked; the wall says
// what you are thanked for most, splits to you and from you, marks the new notes once, and opens the session a note was
// given in. Off by default: Home has no kudos button.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { Home } from "../src/Home";
import { markWallSeen, newSince, onWall, thankedBy, wallLine, wallSeen, WALL_SEEN_KEY, type Kudos } from "../src/kudos";
import type { Entry, Opening, SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

const fx = vi.hoisted(() => ({ wall: [] as { id: string; value: unknown }[], settings: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async original => ({
  ...(await original<object>()),
  mini: {
    ui: {},
    get settings() { return fx.settings; },
    on: () => () => {},
    collab: {
      scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {},
      room: async () => ({
        scope: { kind: "personal", key: "k", label: { workspace: "k" } }, status: "live", readOnly: false,
        entries: () => [...fx.wall], subscribe: () => () => {}, close: () => {}, update: async () => {},
      }),
    },
  },
}));

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const rico = { id: "me", name: "Rico" };
const ben = { id: "ben", name: "Ben" };
const asha = { id: "asha", name: "Asha" };
const k = (by: typeof rico, to: typeof rico, at: number, stamp: Kudos["stamp"] = "thanks"): Kudos => ({ t: "kudos", by, to, at, stamp });
const e = <T,>(id: string, value: T): Entry<T> => ({ id, value });

describe("wall helpers", () => {
  it("says what you are thanked for most, and how many lately", () => {
    expect(wallLine([], NOW)).toMatch(/^Nobody has thanked you yet/);
    const list = [e("1", k(ben, rico, NOW - DAY, "idea")), e("2", k(asha, rico, NOW - 40 * DAY, "idea")), e("3", k(ben, rico, NOW - 2 * DAY, "brave"))];
    expect(wallLine(list, NOW)).toBe("3 kudos in all. 2 kudos in the last 30 days. Most often: Bright idea.");
    expect(thankedBy(list)).toEqual([ben, asha]);
  });

  it("remembers per person when you last looked", () => {
    localStorage.removeItem(WALL_SEEN_KEY);
    expect(wallSeen("me")).toBe(0);
    markWallSeen("me", 50);
    markWallSeen("ben", 7);
    expect(wallSeen("me")).toBe(50);
    expect(newSince([e("1", k(ben, rico, 40)), e("2", k(ben, rico, 60))], 50)).toBe(1);
    localStorage.setItem(WALL_SEEN_KEY, "not json");
    expect(wallSeen("me")).toBe(0);
  });
});

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  localStorage.removeItem(WALL_SEEN_KEY);
  vi.spyOn(Date, "now").mockImplementation(() => NOW);
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); fx.settings = {}; fx.wall = []; vi.restoreAllMocks(); });

const room = { scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: rico }, status: "ready", update: vi.fn(async () => {}), remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
async function show(onOpen: (o: Opening) => void = () => {}) {
  const rows: Entry<SessionInfo>[] = [e("s1", { title: "Offsite ideas", kind: "brainstorm", by: ben, at: NOW - DAY })];
  const state = { entries: rows, peers: [], status: "ready", readOnly: false } as unknown as CollabRoomState<SessionInfo, unknown>;
  await act(() => render(<Home room={room} state={state} error={null} now={NOW} onOpen={onOpen} />, root));
  await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
}
const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.getAttribute("aria-label") === name);
const byText = (text: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === text);

describe("kudos wall on Home", () => {
  it("is not there while the switch is off", async () => {
    await show();
    expect(root.querySelector(".kd-chip")).toBeNull();
  });

  it("shows what is new, opens the wall, and marks the new notes once", async () => {
    fx.settings = { labsKudos: true };
    fx.wall = [
      { id: "kd:ben:1", value: onWall({ ...k(ben, rico, NOW - 1000, "rescue"), note: "You saved the demo" }, "s1", "Offsite ideas") },
      { id: "kd:me:2", value: onWall(k(rico, asha, NOW - 2000, "idea"), "gone", "An old session") },
    ];
    const opened: Opening[] = [];
    await show((o) => opened.push(o));
    const chip = named("Your kudos wall, 1 kudos new");
    expect(chip?.textContent).toBe("1 new");
    await act(() => { chip?.click(); });
    expect(document.body.textContent).toContain("Your kudos wall");
    expect(document.body.textContent).toContain("1 kudos in all. 1 kudos in the last 30 days. Most often: Saved the day.");
    expect(document.querySelectorAll(".kd-new")).toHaveLength(1);
    expect(document.body.textContent).toContain("You saved the demo");
    expect(named("Your kudos wall")).toBeTruthy();

    await act(() => { byText("From you (1)")?.click(); });
    expect(document.body.textContent).toContain("An old session");
    expect(byText("Open An old session")).toBeUndefined();

    await act(() => { byText("To you (1)")?.click(); });
    await act(() => { byText("Open Offsite ideas")?.click(); });
    expect(opened).toEqual([{ session: "s1", title: "Offsite ideas", kind: "brainstorm", starts: undefined, ends: undefined }]);
    expect(wallSeen("me")).toBe(NOW);
  });
});
