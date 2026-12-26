import { CLOSEUPS, type Closeup, readCloseup, type Scene } from "@mini/boardkit";
import { describe, expect, it } from "vitest";
import { chatBoard, chatOf } from "../src/chatBoard";
import { aim, heard, line, readMs, resume, sceneMs, sections, shapesOf, stageFor, toBoard } from "../src/film";
import { filmOfDoc, validEntry, type FilmEntry, type LiveBoardDoc, type LiveEntry, type TaskEntry } from "../src/liveboard";
import type { Doc, ShapeId } from "../src/model";
import { liveFilm } from "../src/useLiveboard";

const id = (s: string) => s as ShapeId, usual = { simple: false, deep: false };
const s = (id: string, more: Partial<Scene> = {}): Scene => ({ id, say: `${id} says.`, ...more });

describe("how a scene is told", () => {
  const scene = s("a", { simple: "In easy words.", more: "Underneath." });
  it("takes the easy words where there are any, and goes deeper when asked", () => {
    expect(line(scene, usual)).toBe("a says.");
    expect(line(scene, { simple: true, deep: false })).toBe("In easy words.");
    expect(line(scene, { simple: false, deep: true })).toBe("a says. Underneath.");
    expect(line(s("b"), { simple: true, deep: true })).toBe("b says.");
  });
  it("stays long enough to read, and longer with a drawing or in a script without spaces", () => {
    expect(readMs("x".repeat(150))).toBe(12_200);
    expect(readMs("読".repeat(50))).toBe(12_200);
    expect(sceneMs({ ...scene, code: "x" }, usual)).toBe(sceneMs(scene, usual) + 1500);
  });
});

describe("where it goes on when the Agent changes it", () => {
  it.each<[string, Scene[], number, Scene[], number]>([
    ["the same scene, moved", [s("a"), s("b")], 1, [s("x"), s("a"), s("b")], 2],
    ["the scene about the same card", [s("auto-r", { show: ["r"] })], 0, [s("a"), s("s1", { show: ["r"] })], 1],
    ["the same place", [s("a"), s("b"), s("c")], 1, [s("x"), s("y"), s("z")], 1],
    ["the last there is", [s("a"), s("b"), s("c")], 2, [s("x")], 0],
  ])("finds %s", (_n, was, at, now, to) => { expect(resume(was, at, now)).toBe(to); });
});

describe("room for the drawing", () => {
  const inside = (r: { x: number; y: number; w: number; h: number }, w: number, h: number) => { expect(r.x).toBeGreaterThanOrEqual(0); expect(r.y).toBeGreaterThanOrEqual(0); expect(r.x + r.w).toBeLessThanOrEqual(w + 0.01); expect(r.y + r.h).toBeLessThanOrEqual(h + 0.01); };
  const apart = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => a.x + a.w <= b.x || a.y + a.h <= b.y;
  it("sets it beside the card on a wide stage and under it on a narrow one, never over the box or each other", () => {
    for (let w = 280; w <= 1900; w += 90) for (let h = 260; h <= 1100; h += 70) for (const ratio of [0.12, 0.3, 0.55, 1.1]) for (const dock of [120, 220]) {
      const p = stageFor({ w, h, dock }, ratio);
      if (!p.figure) continue;
      inside(p.figure, w, h - dock); inside(p.cards, w, h - dock);
      expect(apart(p.cards, p.figure)).toBe(true);
      expect(p.cards.w).toBeGreaterThan(80); expect(p.cards.h).toBeGreaterThan(60);
      expect(p.figure.h / p.figure.w).toBeCloseTo(ratio, 5);
    }
    expect(stageFor({ w: 1200, h: 800, dock: 150 }, 0.5).figure?.x).toBeGreaterThan(500);
    expect(stageFor({ w: 600, h: 900, dock: 150 }, 0.5).figure?.y).toBeGreaterThan(200);
  });
  it("leaves it to the article where it would be too small", () => { expect(stageFor({ w: 500, h: 330, dock: 160 }, 0.6).figure).toBeNull(); });
  it("aims at the middle of the room the card has", () => {
    const box = { x: 1000, y: 500, w: 200, h: 100 }, place = { x: 0, y: 0, w: 400, h: 300 }, v = aim(box, place, { min: 0.1, max: 8 });
    expect((1100 - v.x) * v.zoom).toBeCloseTo(200); expect((550 - v.y) * v.zoom).toBeCloseTo(150);
    expect(v.zoom).toBeLessThanOrEqual(1.5);
  });
});

describe("what is said to the board", () => {
  it.each([["Simpler!", "simpler"], ["explain it simply", "simpler"], ["go deeper", "deeper"], ["pause", "pause"], ["From the start", "again"], ["read", "read"], ["What else did you consider?", "weighed"], ["sources", "source"]])("%s needs no agent", (t, h) => { expect(heard(t)).toBe(h); });
  it.each(["use 4 readers", "why 8?", "stop the copy at noon", "read the orders table again", "next week is better", "make it simpler to undo"])("%s is for the agent", (t) => { expect(heard(t)).toBeNull(); });
  it("tells the agent where it was said", () => {
    expect(toBoard(" why 8? ", { id: "reader", title: "Reader" }, s("a"))).toBe('To the board, about "Reader" (reader): why 8?');
    expect(toBoard("why?", null, s("a", { title: "The check" }))).toBe('To the board, while it showed "The check": why?');
    expect(toBoard("why?", null, null)).toBe("To the board: why?");
  });
  it("knows which chat a board belongs to", () => {
    const chat = "conv_33333333-aaaa-4bbb-8ccc-000000000003";
    expect(chatOf(chatBoard(chat))).toBe(chat);
    for (const other of [chatBoard("bot_abcdef12"), chatBoard("something else"), "canvas", null]) expect(chatOf(other)).toBeNull();
  });
});

it("puts scenes without a title under the one before them in the article", () => {
  expect(sections([s("a"), s("b", { title: "B" }), s("c")]).map((p) => [p.title, p.scenes.length])).toEqual([[undefined, 1], ["B", 2]]);
});

describe("kept beside the board", () => {
  const doc = (film: unknown, said?: unknown) => ({ film, said }) as unknown as LiveBoardDoc;
  it("keeps a film that can be played, and when it last changed", () => {
    const first = filmOfDoc(doc([s("a")]), undefined, 5) as FilmEntry;
    expect(validEntry("f:run_1", first)).toBeNull();
    expect(filmOfDoc(doc([s("a")]), first, 9)?.at).toBe(5);
    expect(filmOfDoc(doc([s("a")], [{ id: "x", text: "Hi", at: 1 }]), first, 9)?.at).toBe(9);
    expect(filmOfDoc(doc([{ id: "a" }]), first, 9)).toBeNull();
  });
  it("refuses an entry that is not one", () => {
    for (const bad of [{ scenes: [{}] }, { scenes: [s("a")], said: [{ text: "x" }] }, { scenes: "x" }]) expect(validEntry("f:run_1", { v: 1, kind: "film", at: 1, ...bad })).not.toBeNull();
    expect(validEntry("t:run_1", { v: 1, kind: "film", at: 1, scenes: [s("a")] })).not.toBeNull();
  });
  it("shows the newest task's, with where its cards are, and none whose frame is gone", () => {
    const task = (frame: string): TaskEntry => ({ v: 1, kind: "task", frame: [id(frame), 1, 1], title: frame, status: "active", steps: { t1: [id("s:t1"), 1, 1] }, extra: { "k:reader": [id("s:r"), 1, 1], "h:x": [id("s:h"), 1, 1] } });
    const film = (at: number): FilmEntry => ({ v: 1, kind: "film", at, scenes: [s("a", { show: ["reader", "t1", "gone"] })] });
    const entries: { id: string; value: LiveEntry }[] = [{ id: "t:old", value: task("s:1") }, { id: "f:old", value: film(1) }, { id: "t:new", value: task("s:2") }, { id: "f:new", value: film(2) }];
    const board = new Map([["s:1", {}], ["s:2", {}], ["s:r", {}], ["s:t1", {}]]) as unknown as Doc;
    const f = liveFilm(entries, board);
    expect(f).toMatchObject({ task: "new", frame: "s:2", shapes: { reader: "s:r", t1: "s:t1" } });
    expect(f && shapesOf(f, ["reader", "t1", "gone", "constructor"], (x) => board.has(x))).toEqual(["s:r", "s:t1"]);
    expect(liveFilm(entries, new Map([["s:1", {}]]) as unknown as Doc)?.task).toBe("old");
    expect(liveFilm(entries, new Map() as unknown as Doc)).toBeNull();
    // Two tasks at work on one board: it stays with the one that shows until that one has ended.
    expect(liveFilm(entries, board, "old")?.task).toBe("old");
    const over = entries.map((e) => (e.id === "t:old" ? { ...e, value: { ...task("s:1"), status: "complete" as const } } : e));
    expect(liveFilm(over, board, "old")?.task).toBe("new");
    // One that was stopped is still "active" on the board, and does not keep the next task's question from being seen.
    const now = (task: string, state: "stopped" | "paused"): { id: string; value: LiveEntry } => ({ id: `n:${task}`, value: { v: 1, kind: "now", at: 3, now: { state } } });
    expect(liveFilm([...entries, now("old", "stopped")], board, "old")?.task).toBe("new");
    expect(liveFilm([...entries, now("old", "paused")], board, "old")).toMatchObject({ task: "old", now: { at: 3, now: { state: "paused" } } });
  });
});

it("every kind of close-up is one the manifest lets through", () => { for (const c of Object.values(CLOSEUPS)) expect((readCloseup(JSON.parse(c.example)) as Closeup).is).toBeTruthy(); });
