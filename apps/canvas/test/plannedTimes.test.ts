// Time set aside for a shape: the one string that names a shape to Schedule and back, which shapes this device asks about, and the words.
import { describe, expect, it } from "vitest";
import type { PlannedSlot } from "@mini/kit/src/planTimeModel";
import { linkOfParams, linkOfTask, shapeTask, TASK_MAX, type LinkPlace } from "../src/links";
import type { ShapeId } from "../src/model";
import { afterAnswer, ASK_MAX, boardTimeLab, freeRow, KEEP_MS, markName, markWords, panelAt, PLANS_MAX, plansHere, plansToKeep, readPlans, shapeOf, withPlan } from "../src/plannedTimes";

const S = "ab12:3" as ShapeId, HERE = { workspace: "acc_1/ws_1", project: null }, PROJECT = { workspace: "acc_1/ws_1", project: "launch" };
const task = (n: number, board: string | null = null, place: LinkPlace = HERE) => shapeTask(`s:${n}` as ShapeId, board, place) as string;

describe("one shape as one string", () => {
  it("names the shape, its board and its place, and leads back to all three", () => {
    expect(shapeTask(S, null, HERE)).toBe("go=ab12:3&ws=acc_1/ws_1");
    expect(shapeTask(S, "copy-1", PROJECT)).toBe("go=ab12:3&board=copy-1&ws=acc_1/ws_1&prj=launch");
    for (const [board, place] of [[null, HERE], ["copy-1", PROJECT], [null, { workspace: "local:0b9c-77", project: null }]] as const) {
      const text = shapeTask(S, board, place) as string;
      expect(text).not.toMatch(/[\s\p{Cc}]/u);
      expect(linkOfTask(text)).toEqual({ ids: [S], board, place });
    }
  });
  it("is what Schedule opens Canvas with, followed as any link is; a link in the same params goes first", () => {
    expect(linkOfParams({ task: "go=ab12:3&ws=acc_1/ws_1" })).toEqual({ ids: [S], board: null, place: HERE });
    expect(linkOfParams({ go: "s:9", task: "go=ab12:3&ws=acc_1/ws_1" })?.ids).toEqual(["s:9"]);
    expect(linkOfParams({ task: "tsk_1" })).toBeNull();
  });
  it("is not written without a place, nor past what an event holds", () => {
    expect(shapeTask(S, null, null)).toBeNull();
    expect(shapeTask(S, null, { workspace: "no spaces", project: null })).toBeNull();
    expect(shapeTask(S, "b".repeat(64), { workspace: "w".repeat(96), project: "p".repeat(64) })).toBeNull();
    expect((shapeTask(S, "b".repeat(64), { workspace: "w".repeat(96), project: null }) as string).length).toBeLessThanOrEqual(TASK_MAX);
  });
  it("is read strictly: only what would be written is a shape", () => {
    for (const bad of [null, 3, "", "ab12:3", "go=ab12:3", "go=ab12:3,s:4&ws=acc_1/ws_1", "ws=acc_1/ws_1&go=ab12:3", "go=ab12:3&ws=acc_1/ws_1&x=1", "go=ab12:3&go=s:4&ws=acc_1/ws_1", "go=ab12%3A3&ws=acc_1/ws_1", "go=ab12:3&board=../x&ws=acc_1/ws_1",
      "go=ab12:3&ws=acc_1/ws_1 ", `go=ab12:3&ws=${"w".repeat(300)}`, "go=ab12:3&prj=launch"]) expect(linkOfTask(bad), String(bad)).toBeNull();
  });
});

describe("the shapes this device asks about", () => {
  const rows = [1, 2, 3].map((n) => ({ task: task(n), at: n }));
  it("keeps the newest few hundred, and reads back only what it wrote", () => {
    let book = rows;
    for (let i = 0; i < PLANS_MAX + 5; i++) book = withPlan(book, task(i), i);
    expect(book).toHaveLength(PLANS_MAX);
    expect(readPlans(plansToKeep(book))).toEqual(book);
    expect(withPlan(rows, task(1), 9).map((r) => r.at)).toEqual([2, 3, 9]);
    for (const odd of [null, [], { v: 2, rows }, { v: 1, rows: "x" }]) expect(readPlans(odd)).toEqual([]);
    expect(readPlans({ v: 1, rows: [null, { task: "tsk_1", at: 1 }, { task: task(1) }, rows[0]] })).toEqual([rows[0]]);
  });
  it("asks about this board's shapes only, newest first and a hundred at most", () => {
    const mixed = [...rows, { task: task(4, "copy-1"), at: 4 }, { task: task(5, null, PROJECT), at: 5 }, { task: task(6, null, { workspace: "acc_1/ws_2", project: null }), at: 6 }];
    expect(plansHere(mixed, null, HERE)).toEqual([task(3), task(2), task(1)]);
    expect(plansHere(mixed, "copy-1", HERE)).toEqual([task(4, "copy-1")]);
    expect(plansHere(mixed, null, PROJECT)).toEqual([task(5, null, PROJECT)]);
    expect(plansHere(mixed, null, null)).toEqual([]);
    const many = Array.from({ length: 150 }, (_, i) => ({ task: task(i), at: i }));
    expect(plansHere(many, null, HERE)).toHaveLength(ASK_MAX);
    expect(shapeOf(task(7))).toBe("s:7");
  });
  it("forgets one a day after its last known time, so an Undo in Schedule still brings the mark back", () => {
    const now = 10 * KEEP_MS, book = [{ task: task(1), at: now - KEEP_MS }, { task: task(2), at: now - 1000 }, { task: task(3), at: 0 }];
    expect(afterAnswer(book, [task(1), task(2)], () => false, now)).toEqual([book[1], book[2]]);
    expect(afterAnswer(book, [task(2)], () => false, now)).toBeNull();
    // One that still has a time is noted as seen, now and then.
    expect(afterAnswer(book, [task(1), task(2)], () => true, now)).toEqual([{ task: task(1), at: now }, book[1], book[2]]);
    expect(afterAnswer(book, [task(2)], () => true, now)).toBeNull();
  });
});

describe("the words", () => {
  const TODAY = "2027-01-05"; // a Tuesday
  const slot = (day: number, hour: number): PlannedSlot => {
    const stamp = `2027-01-${String(day).padStart(2, "0")}`;
    return { day: stamp, stamp: `${stamp}T${String(hour).padStart(2, "0")}:00`, start: new Date(2027, 0, day, hour).getTime(), end: new Date(2027, 0, day, hour + 1).getTime(), eventId: `e${day}` };
  };
  it("are short: the day as a person says it, the start, and how many more", () => {
    expect(markWords([slot(5, 14)], TODAY)).toBe("Today 2:00 PM");
    expect(markWords([slot(6, 9)], TODAY)).toBe("Tomorrow 9:00 AM");
    expect(markWords([slot(7, 14)], TODAY)).toBe("Thu 2:00 PM");
    expect(markWords([slot(14, 14), slot(15, 9)], TODAY)).toBe("Jan 14, 2:00 PM and 1 more");
    expect(markWords(Array.from({ length: 10 }, (_, i) => slot(6 + i, 9)), TODAY)).toBe("Tomorrow 9:00 AM and more");
    expect(markWords([], TODAY)).toBe("");
  });
  it("say it all in the mark's name", () => {
    expect(markName("Launch ideas", [slot(7, 14), slot(8, 9)], TODAY)).toBe("Time for “Launch ideas”: Thu 2:00 – 3:00 PM and 1 more. Only you see this. Open it in Schedule");
  });
});

it("is off unless the switch says true", () => {
  for (const s of [undefined, null, {}, { labsBoardTime: "true" }]) expect(boardTimeLab(s)).toBe(false);
  expect(boardTimeLab({ labsBoardTime: true })).toBe(true);
});

describe("where the panel opens", () => {
  const win = { w: 1000, h: 700 }, stage = { left: 0, top: 40, right: 1000, bottom: 700 };
  const at = (left: number, top: number, w = 160, h = 160, o = { stage, win }) => panelAt({ left, top, right: left + w, bottom: top + h }, o.stage, o.win);
  const SIZE = { w: 288, h: 228 };
  const covers = (p: { x: number; y: number }, left: number, top: number) => p.x < left + 160 && left < p.x + SIZE.w && p.y < top + 160 && top < p.y + SIZE.h;

  it("is under the shape, and beside or above it where there is no room", () => {
    expect(at(100, 100)).toEqual({ x: 100, y: 272 });
    expect(at(100, 500)).toEqual({ x: 272, y: 464 });
    expect(at(800, 500)).toEqual({ x: 500, y: 464 });
    const narrow = { win: { w: 400, h: 700 }, stage: { left: 0, top: 40, right: 400, bottom: 700 } };
    expect(at(140, 440, 160, 160, narrow)).toEqual({ x: 104, y: 206 });
  });

  it("never covers a note that has room on any side, and stays in the window", () => {
    for (let left = 0; left <= 840; left += 40) for (let top = 40; top <= 540; top += 40) {
      const p = at(left, top);
      expect(covers(p, left, top)).toBe(false);
      expect(p.x >= 8 && p.x + SIZE.w <= 992 && p.y >= 8 && p.y + SIZE.h <= 692).toBe(true);
    }
  });

  it("goes by what is seen of a shape that reaches out of view, and stays inside beside one that fills it", () => {
    expect(at(-120, 100)).toEqual({ x: 8, y: 272 });
    const p = at(-500, -500, 3000, 3000);
    expect(p.x >= 8 && p.x + SIZE.w <= 992 && p.y >= 8 && p.y + SIZE.h <= 692).toBe(true);
  });
});

describe("a frame's mark and those of the notes in its corner", () => {
  const frame = { x: 324, y: 304, row: 0, w: 110 }, task = { x: 300, y: 280, row: 0, w: 100 }, time = { x: 300, y: 280, row: 1, w: 110 };
  it("goes to the first row that is free, and stays where nothing is in the way", () => {
    expect(freeRow(frame, [])).toBe(0);
    expect(freeRow(frame, [task])).toBe(0);
    expect(freeRow(frame, [task, time])).toBe(1);
    expect(freeRow({ ...frame, row: 1 }, [task, time])).toBe(1);
    expect(freeRow({ ...frame, x: 900 }, [task, time])).toBe(0);
  });
  it("does not wander off when every row near it is taken", () => {
    expect(freeRow(frame, Array.from({ length: 9 }, (_, i) => ({ ...frame, row: i })))).toBe(0);
  });
});
