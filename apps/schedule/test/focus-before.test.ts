import { describe, expect, it } from "vitest";
import { listBlocks } from "../src/blocksList";
import { readiesFor } from "../src/about";
import { canPrepare, openBefore, readyBlock, setAside } from "../src/focusBefore";
import { eventProblem, type ScheduleEvent, type Stored } from "../src/model";

const at = (h: number, m = 0, d = 29) => new Date(2026, 11, d, h, m).getTime();
const me = { id: "u1", name: "Rico" }, asha = { id: "u2", name: "Asha" };
const ev = (id: string, start: number, end: number, more: Partial<ScheduleEvent> = {}, isPrivate = false): Stored => ({ id, private: isPrivate, readOnly: false, value: { title: id, kind: "meeting", start, end, host: me, attendees: [], ...more } });
const review = ev("review", at(14), at(15), { attendees: [asha] });
const now = at(9, 5, 24);
const open = (others: Stored[], o: { at?: Stored; now?: number; me?: typeof me | null } = {}) => { const e = o.at ?? review, s = openBefore([...others, e], e.id, e.value, o.me === undefined ? me : o.me, o.now ?? now); return s && [new Date(s.start).toTimeString().slice(0, 5), new Date(s.end).toTimeString().slice(0, 5)]; };

describe("the open stretch before an event", () => {
  it("is the hour up to it, or what other events leave", () => {
    expect(open([])).toEqual(["13:00", "14:00"]);
    expect(open([ev("lunch", at(12), at(13, 25))])).toEqual(["13:30", "14:00"]);
  });
  it("goes further back when something ends as it begins, and past a gap that is too short", () => {
    expect(open([ev("sync", at(13), at(14))])).toEqual(["12:00", "13:00"]);
    expect(open([ev("sync", at(13), at(13, 50)), ev("call", at(11), at(12, 30))])).toEqual(["12:30", "13:00"]);
  });
  it("leaves out what is not this person's, and whole days", () => {
    expect(open([ev("theirs", at(13), at(14), { host: asha }), ev("off", at(0), at(0, 0, 30))])).toEqual(["13:00", "14:00"]);
    expect(open([ev("theirs", at(13), at(14), { host: asha })], { me: null })).toEqual(["12:00", "13:00"]);
  });
  it("is never in the past, before the working day, or on another day", () => {
    expect(open([], { now: at(13, 35) })).toEqual(["13:45", "14:00"]);
    expect(open([], { now: at(13, 50) })).toBeNull();
    expect(open([], { at: ev("early", at(8), at(9)) })).toBeNull();
    expect(open([ev("all", at(8), at(14))])).toBeNull();
  });
});

it("is offered for an event with hours still to come, not for a block or a whole day", () => {
  expect(canPrepare(review.value, review.value, now)).toBe(true);
  expect(canPrepare(review.value, review.value, at(14, 10))).toBe(false);
  const off = ev("off", at(0), at(0, 0, 30));
  expect(canPrepare(off.value, off.value, now)).toBe(false);
});

it("the block names its event, is found again, and only Focus and the person are told of it", () => {
  const value = readyBlock({ title: "Design review", eventId: "review", day: "2026-12-29", span: { start: at(13), end: at(14) }, me });
  if (!value) throw new Error("no block");
  expect(value.title).toBe("Get ready for Design review");
  expect(eventProblem(value)).toBeNull();
  expect(readiesFor(value.about)).toEqual({ eventId: "review", day: "2026-12-29" });
  expect(readiesFor({ app: "dev.mini.teamboard", task: "review@2026-12-29", title: "x" })).toBeNull();
  const block: Stored = { id: "b", value, private: true, readOnly: false };
  expect(setAside([review, block], "review", "2026-12-29", now)).toBe(block);
  expect(setAside([review, block], "review", "2026-12-30", now)).toBeUndefined();
  expect(canPrepare(value, value, now)).toBe(false);
  const day = { from: "2026-12-29", to: "2026-12-29" };
  expect(listBlocks([block], day, now, { todos: true }).blocks).toMatchObject([{ id: "b", title: "Get ready for Design review" }]);
  expect(listBlocks([block], day, now).blocks).toEqual([]);
});
