// @vitest-environment happy-dom
// What a session came to (cameTo.ts): its line and points, kept on this device, and how it gets to the rows in Mini's sidebar.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { MiniCollab, SidebarEntry } from "@mini/sdk";
import { cameTo, KEEP_MS, keepCameTo, keptCameTo, POINTS_MOST, POINT_LONGEST, tidyCameTo, useKeepCameTo } from "../src/cameTo";
import type { Card, Entry, Item, Kind, SessionList } from "../src/model";
import { ROUND_ID } from "../src/round";
import { readWaiting } from "../src/waitingFor";

const bar = vi.hoisted(() => ({ sent: [] as SidebarEntry[][] }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { instance: "v1" }, collab: { scope: () => ({ key: "w1" }), onScope: () => () => {} },
  sidebar: { set: async (r: SidebarEntry[]) => { bar.sent.push(r); return r.length; }, on: () => () => {} },
} }));
import { ABOUT_MS, useSideSessions } from "../src/sideSessions";
import { sharedRoom } from "./support/sharedRoom";

const ME = { id: "u1", name: "Me" }, BEN = { id: "u2", name: "Ben" };
let clock = 0;
const card = (id: string, lane: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: id, lane, by: BEN, at: ++clock, ...o } });
const vote = (on: string, by: string): Entry<Item> => ({ id: `v:${on}:${by}`, value: { t: "vote", card: on, by: { id: by, name: by }, at: 1 } });
const hidden: Entry<Item> = { id: "rules", value: { t: "rules", votes: 0, hidden: true, by: BEN, at: 1 } };
const came = (entries: Entry<Item>[], kind: Kind = "brainstorm", now = 1000) => cameTo(entries, kind, ME.id, now);

beforeEach(() => { localStorage.clear(); bar.sent = []; clock = 0; });

describe("what a session came to", () => {
  it("is its counts and the cards behind them, by kind, with what asks for something last", () => {
    expect(came([card("Idea", "ideas"), card("Blue", "decided"), card("Ask Sam", "ideas", { label: "action" })])).toEqual({ line: "1 decided, 1 action", points: ["Blue", "Ask Sam"] });
    expect(came([card("Topic", "agenda"), card("Book it", "actions"), card("Call", "notes", { label: "action" })], "meeting")).toEqual({ line: "2 actions", points: ["Book it", "Call"] });
    expect(came([card("Later", "todo"), card("Now", "doing"), card("Login", "done")], "build")).toEqual({ line: "1 done, 1 being built", points: ["Login", "Later"] });
    expect(came([card("Nice", "good"), card("Why", "question"), card("Font", "change")], "review")).toEqual({ line: "1 to change, 1 question", points: ["Font"] });
  });
  it("is nothing while there are only cards", () => {
    expect(came([])).toBeNull();
    expect(came([card("Idea", "ideas")])).toBeNull();
  });
  it("puts the most votes first, but not while votes are hidden", () => {
    const board = [card("a", "decided"), card("b", "decided"), vote("b", "x")];
    expect(came(board)?.points).toEqual(["b", "a"]);
    expect(came([...board, hidden])?.points).toEqual(["a", "b"]);
  });
  it("never tells a card that is face down in a writing round, until the round is over", () => {
    const round: Entry<Item> = { id: ROUND_ID, value: { t: "round", starts: 500, ends: 2000, by: BEN, at: 500 } };
    const board = [card("Early", "decided"), card("Secret", "decided", { at: 600 }), card("Mine", "decided", { at: 600, by: ME }), round];
    expect(came(board)).toEqual({ line: "2 decided", points: ["Early", "Mine"] });
    expect(came(board, "brainstorm", 2000)?.points).toHaveLength(3);
  });
  it("says each once, on one line, cut by whole characters, twelve at most", () => {
    expect(came([card("a", "decided", { text: "Go\n with  blue" }), card("b", "decided", { text: "go with BLUE" })])?.points).toEqual(["Go with blue"]);
    const long = came([card("a", "decided", { text: "🎉".repeat(200) })])?.points?.[0] ?? "";
    expect([...long]).toHaveLength(POINT_LONGEST);
    expect(long).toBe(`${"🎉".repeat(POINT_LONGEST - 1)}…`);
    expect(came(Array.from({ length: 20 }, (_, i) => card(`c${i}`, "decided")))?.points).toHaveLength(POINTS_MOST);
  });
});

describe("kept on this device", () => {
  it("stays until the session leaves the list, and is read strictly", () => {
    keepCameTo("w1", [["a", { line: "1 decided" }], ["b", { points: ["Blue"] }], ["c", { line: "2 actions" }]]);
    keepCameTo("w2", [["a", { line: "9 actions" }]]);
    keepCameTo("w1", [["b", null]]);
    expect([keptCameTo("w1", "a"), keptCameTo("w1", "b")]).toEqual([{ line: "1 decided" }, null]);
    tidyCameTo("w1", new Set(["b"]), "c");
    expect([keptCameTo("w1", "a"), keptCameTo("w1", "c"), keptCameTo("w2", "a")]).toEqual([null, { line: "2 actions" }, { line: "9 actions" }]);
    for (const bad of ["oops", "null", "3", '{"line":3,"points":[1]}', '{"points":[]}']) {
      localStorage.setItem("creative.cameTo.w1.x", bad);
      expect(keptCameTo("w1", "x")).toBeNull();
    }
  });
  it("comes from the sessions read for the list; one that cannot be read, or looks empty offline, keeps its own", async () => {
    keepCameTo("team", ["s0", "s1", "s2"].map((s) => [s, { line: "old" }] as const));
    const room = { "s.s0": { entries: [card("Blue", "decided")] }, "s.s2": { entries: [], status: "offline" }, "s.s3": { entries: [card("Red", "decided")], status: "offline" } } as Record<string, { entries: Entry<Item>[]; status?: string }>;
    const collab = { room: async (name: string) => {
      const r = room[name];
      if (!r) throw new Error("No access");
      return { ...sharedRoom(r.entries, "team").as(ME), ...(r.status ? { status: r.status } : {}), close: () => {} };
    } } as unknown as MiniCollab;
    await readWaiting(["s0", "s1", "s2", "s3"].map((session) => ({ session, kind: "brainstorm" as const })), { collab, scope: "team", pins: false, stop: () => false });
    expect(["s0", "s1", "s2", "s3"].map((s) => keptCameTo("team", s)?.line)).toEqual(["1 decided", "old", "old", "1 decided"]);
  });
});

describe("while a session is open", () => {
  let root: HTMLElement;
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); root = document.body.appendChild(document.createElement("div")); });
  afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });
  const list: SessionList = { now: [], next: [], earlier: [{ session: "s1", title: "Names", kind: "brainstorm", by: BEN, at: 1 }] };
  function Screen({ entries, scope = "w1", title = "Names" }: { entries: Entry<Item>[]; scope?: string; title?: string }) {
    useSideSessions({ list: { ...list, earlier: list.earlier.map((r) => ({ ...r, title })) }, scope: "w1", open: "s1", onOpen: () => {}, onHome: () => {} });
    useKeepCameTo({ scope, session: "s1", entries, kind: "brainstorm", me: ME.id });
    return null;
  }
  const show = (entries: Entry<Item>[], more: { scope?: string; title?: string } = {}) => act(async () => { render(<Screen entries={entries} {...more} />, root); });
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const lines = () => bar.sent.map((r) => r[0]?.about?.line);

  it("its row says what it came to, and goes out at most every few seconds while people write and vote", async () => {
    await show([card("a", "ideas")]);
    await wait(300);
    expect(lines()).toEqual([undefined]);
    const board: Entry<Item>[] = [];
    // A card every half second for 20 seconds.
    for (let i = 0; i < 40; i++) { board.push(card(`c${i}`, "decided")); await show([...board]); await wait(500); }
    expect(bar.sent.length).toBeGreaterThan(2);
    expect(bar.sent.length).toBeLessThanOrEqual(2 + 20_000 / Math.min(ABOUT_MS, KEEP_MS));
    await wait(KEEP_MS + ABOUT_MS);
    expect(lines().at(-1)).toBe("40 decided");
    const n = bar.sent.length;
    await wait(60_000);
    expect(bar.sent).toHaveLength(n);
  });
  it("a new title does not wait", async () => {
    await show([card("a", "decided")]);
    await wait(KEEP_MS + ABOUT_MS);
    const n = bar.sent.length;
    await show([card("a", "decided")], { title: "New names" });
    await wait(250);
    expect(bar.sent.length).toBe(n + 1);
    expect(bar.sent.at(-1)?.[0]).toMatchObject({ title: "New names", about: { line: "1 decided", points: ["a"] } });
  });
  it("keeps the last change as the person leaves, and nothing of another workspace's cards", async () => {
    await show([card("a", "decided")]);
    await act(async () => { render(null, root); });
    expect(keptCameTo("w1", "s1")?.line).toBe("1 decided");
    await show([card("a", "decided")]);
    await show([], { scope: "w2" });
    expect(keptCameTo("w1", "s1")?.line).toBe("1 decided");
  });
  it("tells the cards of a writing round once it is over, with nobody touching the board", async () => {
    const t = Date.now();
    await show([card("Secret", "decided", { at: t + 1 }), { id: ROUND_ID, value: { t: "round", starts: t, ends: t + 60_000, by: BEN, at: t } }]);
    await wait(30_000);
    expect(keptCameTo("w1", "s1")).toBeNull();
    await wait(31_000);
    expect(keptCameTo("w1", "s1")?.points).toEqual(["Secret"]);
  });
});
