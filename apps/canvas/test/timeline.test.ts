// A timeline (timeline.ts): a thing's days are read from where it stands, in calendar days. Days, columns, settling, resizing the frame
// and changing its days, all without a clock or a time zone.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyOp, buildTree, transact, validShape, type BoxShape, type Connector, type Doc, type DocOp, type ShapeId } from "../src/model";
import {
  columnOf, columnsAt, columnsFor, columnStart, covers, dateOps, dayAt, daysOf, daysOps, daysPhrase, daysSaid, daysSentence, makeOps, plusDays, RULER, settle, settleOps, showOf, sizeFor, spanDays, spanOf, startOf, stepOps, stretchOps,
  timelineFor, timelineOf, todayKey, type Timeline,
} from "../src/timeline";

const days: Timeline = { v: 1, from: "2027-01-04", by: "day", count: 14 };
const weeks: Timeline = { v: 1, from: "2027-01-04", by: "week", count: 13 };
const year: Timeline = { v: 1, from: "2027-01-01", by: "month", count: 12 };
const F = "f:1" as ShapeId, A = "a:1" as ShapeId, B = "b:1" as ShapeId, C = "c:1" as ShapeId;
const box = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "sticky", parent: { id: F, pos: "V" }, x: 8, y: 100, w: 160, h: 160, rot: 0, fill: "accent", stroke: "none", ...o });
const frame = (timeline: unknown, o: Partial<BoxShape> = {}): BoxShape => ({ ...box({ kind: "frame", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 14 * 176, h: 640, fill: "neutral", stroke: "neutral" }), timeline, ...o });
const board = (f: BoxShape, kids: Partial<Record<ShapeId, BoxShape | Connector>>): Doc => new Map([[F, f], ...Object.entries(kids)] as [ShapeId, BoxShape][]);
const on = (doc: Doc, id: ShapeId) => daysOf(doc, buildTree(doc), id);
const run = (doc: Doc, ops: readonly DocOp[]): Doc => ops.reduce(applyOp, doc);

describe("what is a timeline", () => {
  it("reads one strictly, and only on a frame", () => {
    for (const t of [days, weeks, year, { ...days, count: 1 }, { ...days, count: 60 }]) expect(timelineOf(frame(t))).toEqual(t);
    const no: unknown[] = [undefined, null, 1, [], {}, { ...days, v: 2 }, { ...days, by: "hour" }, { ...days, count: 0 }, { ...days, count: 61 }, { ...days, count: 1.5 }, { ...days, from: "2027-02-30" },
      { ...days, from: "4 Jan" }, { ...days, by_: 1 }, { v: 1, from: "2027-01-04", by: "day" }, { ...year, from: "2027-01-02" }];
    for (const t of no) expect(timelineOf(frame(t)), JSON.stringify(t)).toBeUndefined();
    expect(timelineOf(box({ timeline: days }))).toBeUndefined();
    expect(timelineOf(frame(days, { w: 0 }))).toBeUndefined();
  });
  it("leaves the frame standing when the field does not read, and refuses it on a line", () => {
    expect(validShape(F, frame({ v: 9, lanes: ["a"] }))).toBeNull();
    const line: Connector = { kind: "connector", parent: { id: "root", pos: "V" }, from: { x: 0, y: 0 }, to: { x: 9, y: 9 }, route: "straight", fromHead: "none", toHead: "none", stroke: "accent" };
    expect(validShape(C, { ...line, timeline: days })).toBe("a connector has no timeline");
  });
});

describe("days", () => {
  it("starts weeks and months where they start", () => {
    expect([startOf("day", "2027-01-14"), startOf("week", "2027-01-14"), startOf("week", "2027-01-14", 0), startOf("month", "2027-01-14")]).toEqual(["2027-01-14", "2027-01-11", "2027-01-10", "2027-01-01"]);
    expect([startOf("week", "2027-01-11"), startOf("week", "2027-01-10"), startOf("week", "2027-01-10", 0)]).toEqual(["2027-01-11", "2027-01-04", "2027-01-10"]);
  });
  it("counts days, weeks and months, over a leap day and the end of a year", () => {
    expect(covers(days)).toEqual({ day: "2027-01-04", until: "2027-01-17" });
    expect(covers(weeks)).toEqual({ day: "2027-01-04", until: "2027-04-04" });
    expect(covers(year)).toEqual({ day: "2027-01-01", until: "2027-12-31" });
    const leap: Timeline = { v: 1, from: "2027-11-01", by: "month", count: 5 };
    expect([0, 1, 2, 3, 4].map((i) => spanDays(leap, { a: i, b: i }).until)).toEqual(["2027-11-30", "2027-12-31", "2028-01-31", "2028-02-29", "2028-03-31"]);
    expect(plusDays("2028-02-28", 1)).toBe("2028-02-29");
  });
  it("finds the column of a day, and none outside", () => {
    expect([columnOf(days, "2027-01-04"), columnOf(days, "2027-01-17"), columnOf(days, "2027-01-18"), columnOf(days, "2027-01-03")]).toEqual([0, 13, null, null]);
    expect([columnOf(weeks, "2027-01-10"), columnOf(weeks, "2027-01-11"), columnOf(year, "2027-12-31"), columnOf(year, "2028-01-01")]).toEqual([0, 1, 11, null]);
    expect(columnsFor(weeks, { day: "2027-01-09", until: "2027-01-12" })).toEqual({ a: 0, b: 1 });
    expect(columnsFor(days, { day: "2027-01-16", until: "2027-01-18" })).toBeNull();
    // Every day of every column is that column's, whatever the clocks do in March and October.
    const long: Timeline = { v: 1, from: "2027-01-01", by: "day", count: 60 };
    for (const t of [long, { ...long, from: "2027-03-01" }, { ...long, from: "2027-09-15" }]) for (let i = 0; i < t.count; i++) expect(columnOf(t, columnStart(t, i))).toBe(i);
  });
  it("is the same in every time zone, on the nights the clocks change too", () => {
    const was = process.env.TZ, year60: Timeline = { v: 1, from: "2027-03-01", by: "day", count: 60 };
    try {
      for (const zone of ["UTC", "America/New_York", "America/Sao_Paulo", "Asia/Kolkata", "Pacific/Apia", "Pacific/Pago_Pago"]) {
        process.env.TZ = zone;
        expect(covers(year60)).toEqual({ day: "2027-03-01", until: "2027-04-29" });
        expect([columnOf(year60, "2027-03-14"), columnOf(year60, "2027-03-15"), columnOf(year60, "2027-03-28"), columnOf(year60, "2027-03-29")]).toEqual([13, 14, 27, 28]);
        expect(daysSaid({ day: "2027-03-14", until: "2027-03-14" }, "2027-03-14")).toBe("Sun 14 Mar");
        expect(todayKey(new Date(2027, 2, 14, 23, 59))).toBe("2027-03-14");
      }
    } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
  });
  it("says where today stands", () => {
    expect(dayAt(days, "2027-01-04")).toBe(0);
    expect(dayAt(days, "2027-01-11")).toBe(0.5);
    expect(dayAt(weeks, "2027-01-08")).toBeCloseTo(4 / 7 / 13);
    expect(dayAt(days, "2027-02-01")).toBeNull();
    expect(todayKey(new Date(2027, 2, 28, 0, 5))).toBe("2027-03-28");
    expect(todayKey(new Date(2027, 9, 31, 23, 55))).toBe("2027-10-31");
  });
});

describe("the days a thing is on", () => {
  // Ten columns of 100.
  const t: Timeline = { ...days, count: 10 }, at = (x: number, w: number) => { const s = columnsAt(t, 1000, x, w); return s && [s.a, s.b]; };
  it("are the columns it covers by more than half, or the one its middle is in", () => {
    expect(at(10, 80)).toEqual([0, 0]);
    expect(at(60, 80)).toEqual([1, 1]);
    // Exactly half of each of two columns: its middle is on the line, which starts the second.
    expect(at(50, 100)).toEqual([1, 1]);
    expect(at(49, 100)).toEqual([0, 0]);
    expect(at(45, 210)).toEqual([0, 2]);
    expect(at(10, 280)).toEqual([0, 2]);
    expect(at(40, 20)).toEqual([0, 0]);
    expect(at(90, 30)).toEqual([1, 1]);
    expect(at(0, 1000)).toEqual([0, 9]);
  });
  it("stop at the ends of the timeline", () => {
    expect(at(-60, 150)).toEqual([0, 0]);
    expect(at(-120, 100)).toBeNull();
    expect(at(970, 100)).toBeNull();
    expect(at(960, 70)).toEqual([9, 9]);
    expect(at(-500, 5000)).toEqual([0, 9]);
  });
  it("are none in the ruler, for a label, a line and a timeline in a timeline, and one by its middle for a turned thing", () => {
    const line: Connector = { kind: "connector", parent: { id: F, pos: "V" }, from: { x: 20, y: 200 }, to: { x: 90, y: 200 }, route: "straight", fromHead: "none", toHead: "none", stroke: "accent" };
    const doc = board(frame(days), {
      [A]: box(), [B]: box({ y: -100 }), [C]: line, "d:1": box({ kind: "text", text: "Design" }), "e:1": frame(weeks, { parent: { id: F, pos: "W" }, y: 100, h: 300, w: 400 }),
      "g:1": box({ x: 176 * 2 - 40, w: 400, h: 40, y: 300, rot: Math.PI / 4 }), "h:1": box({ kind: "frame", x: 176, w: 344, h: 200, text: "Trip" }), "i:1": box({ y: 700 }), "j:1": box({ parent: { id: "root", pos: "W" } }), "k:1": box({ parent: { id: "h:1", pos: "W" } }),
    });
    expect(on(doc, A)).toEqual({ day: "2027-01-04", until: "2027-01-04" });
    for (const id of [B, C, "d:1", "e:1", "i:1", "j:1", "k:1", F, "z:1"] as ShapeId[]) expect(on(doc, id), id).toBeNull();
    expect(on(doc, "g:1")).toEqual({ day: "2027-01-06", until: "2027-01-06" });
    expect(on(doc, "h:1")).toEqual({ day: "2027-01-05", until: "2027-01-06" });
  });
  it("run over whole weeks and months", () => {
    const w = 13 * 176, m = 12 * 176;
    expect(on(board(frame(weeks, { w }), { [A]: box({ x: 184, w: 336 }) }), A)).toEqual({ day: "2027-01-11", until: "2027-01-24" });
    expect(on(board(frame(year, { w: m }), { [A]: box({ x: 184 }) }), A)).toEqual({ day: "2027-02-01", until: "2027-02-28" });
  });
});

describe("settling", () => {
  const f = frame(days);
  it("keeps the days it is on, at every place and size", () => {
    for (const count of [1, 7, 14, 31, 60]) for (const width of [600, 2464, 3001]) for (let x = -40; x < width; x += 37) for (const w of [3, 40, 90, 160, 250, 700]) for (const fit of [false, true]) {
      const t: Timeline = { ...days, count }, g = frame(t, { w: width }), s = box({ x, w }), was = spanOf(g, t, s), to = settle(g, t, s, fit);
      expect(!!to).toBe(!!was);
      if (to) {
        expect(spanOf(g, t, { ...s, ...to }), `${count} in ${width}: ${x}+${w}`).toEqual(was);
        expect(settle(g, t, { ...s, ...to }, fit), "settled is settled").toEqual(to);
      }
    }
  });
  it("puts a note on its column's left side, fills several, and never moves it up or down", () => {
    expect(settle(f, days, box({ x: 30 }))).toEqual({ x: 8, w: 160 });
    expect(settle(f, days, box({ x: 100 }))).toEqual({ x: 184, w: 160 });
    expect(settle(f, days, box({ x: 20, w: 330 }))).toEqual({ x: 8, w: 336 });
    // A little wider than its only column: on the column's middle when it was moved, and as wide as the column when it was made that wide.
    expect(settle(f, days, box({ x: 0, w: 200 }))).toEqual({ x: -12, w: 200 });
    expect(settle(f, days, box({ x: 0, w: 200 }), true)).toEqual({ x: 8, w: 160 });
  });
  it("comes into the same change, for what is moved in, made or let go where it was", () => {
    const doc = board(f, { [A]: box({ parent: { id: "root", pos: "W" }, x: 5000 }), [B]: box({ x: 190 }), [C]: box({ x: 400, mind: {} }) }), tree = buildTree(doc);
    const into: DocOp[] = [{ op: "update", id: A, patch: { parent: { id: F, pos: "Z" }, x: 370, y: 210 } }];
    expect(settleOps(doc, tree, into)).toEqual([{ op: "update", id: A, patch: { parent: { id: F, pos: "Z" }, x: 360, y: 210 } }]);
    expect(settleOps(doc, tree, [], [B])).toEqual([{ op: "update", id: B, patch: { x: 184 } }]);
    expect(settleOps(doc, tree, [{ op: "create", id: "n:1", shape: box({ x: 30 }) }])).toEqual([{ op: "create", id: "n:1", shape: box({ x: 8 }) }]);
    // A mind map lays itself out, a move out of the timeline is only a move, and nothing to change is the same list.
    const out: DocOp[] = [{ op: "update", id: C, patch: { x: 420 } }, { op: "update", id: B, patch: { parent: { id: "root", pos: "Z" }, x: 77 } }, { op: "delete", id: A }];
    expect(settleOps(doc, tree, out, [C])).toBe(out);
  });
});

describe("a timeline made wider or narrower", () => {
  const kids = { [A]: box({ text: "One day" }), [B]: box({ x: 360, w: 336 }), [C]: box({ x: 5 * 176 + 60, w: 60 }), "d:1": box({ kind: "text", x: 352, y: 10, w: 200, h: 30 }), "e:1": box({ x: 9 * 176 - 12, w: 200 }) };
  it("keeps every thing on its days, at any width", () => {
    const doc = board(frame(days), kids);
    for (const w of [14 * 40, 1000, 1700, 2463, 2465, 3000, 9000]) {
      const next = run(doc, stretchOps(doc, buildTree(doc), [{ op: "update", id: F, patch: { w } }]));
      for (const id of [A, B, C, "e:1"] as ShapeId[]) expect(on(next, id), `${id} at ${w}`).toEqual(on(doc, id));
    }
  });
  it("lets a note keep its size while its column has room, fills several days, and takes a label along", () => {
    const doc = board(frame(days), kids), wide = run(doc, stretchOps(doc, buildTree(doc), [{ op: "update", id: F, patch: { w: 2 * 14 * 176 } }])), at = (id: ShapeId) => { const s = wide.get(id) as BoxShape; return [s.x, s.y, s.w, s.h]; };
    expect(at(A)).toEqual([8, 100, 160, 160]);
    expect(at(B)).toEqual([712, 100, 688, 160]);
    expect(at("d:1")).toEqual([704, 10, 200, 30]);
    const slim = run(doc, stretchOps(doc, buildTree(doc), [{ op: "update", id: F, patch: { w: 14 * 88 } }]));
    expect((slim.get(A) as BoxShape).w).toBe(80);
  });
  it("is one change, whose undo puts everything back, and leaves other changes alone", () => {
    const doc = board(frame(days), kids), tree = buildTree(doc), { doc: next, inverse } = transact(doc, stretchOps(doc, tree, [{ op: "update", id: F, patch: { w: 3000 } }]));
    expect([...transact(next, inverse).doc]).toEqual([...doc]);
    for (const ops of [[{ op: "update", id: F, patch: { h: 900 } }], [{ op: "update", id: A, patch: { w: 90 } }], [{ op: "update", id: F, patch: { w: 900, timeline: weeks } }]] as DocOp[][]) expect(stretchOps(doc, tree, ops)).toBe(ops);
    const plain = board(frame(undefined), kids), ops: DocOp[] = [{ op: "update", id: F, patch: { w: 900 } }];
    expect(stretchOps(plain, buildTree(plain), ops)).toBe(ops);
  });
});

describe("other days", () => {
  const doc = board(frame(days), { [A]: box({ x: 176 * 10 + 8 }), [B]: box({ x: 360, w: 336, y: 300 }) }), tree = buildTree(doc);
  it("moves things so that they keep theirs", () => {
    const r = daysOps(doc, tree, F, { ...days, from: "2027-01-06" }), next = run(doc, r.ops);
    expect(r.left).toBe(0);
    expect([on(next, A), on(next, B)]).toEqual([on(doc, A), on(doc, B)]);
    expect((next.get(A) as BoxShape).x).toBe(8 * 176 + 8);
    // By week: the week each is in.
    const byWeek = run(doc, daysOps(doc, tree, F, weeks).ops);
    expect([on(byWeek, A), on(byWeek, B)]).toEqual([{ day: "2027-01-11", until: "2027-01-17" }, { day: "2027-01-04", until: "2027-01-10" }]);
  });
  it("changes nothing and says how many would be left out", () => {
    expect(daysOps(doc, tree, F, { ...days, from: "2027-01-08" })).toEqual({ ops: [], left: 1 });
    expect(daysOps(doc, tree, F, { ...days, from: "2028-01-08" })).toEqual({ ops: [], left: 2 });
  });
  it("puts a thing on a date, and a column on, for as long as it is", () => {
    const to = (id: ShapeId, day: string) => { const ops = dateOps(doc, tree, id, day); return ops && on(run(doc, ops), id); };
    expect(to(A, "2027-01-05")).toEqual({ day: "2027-01-05", until: "2027-01-05" });
    expect(to(B, "2027-01-16")).toEqual({ day: "2027-01-16", until: "2027-01-17" });
    expect(to(B, "2027-01-17")).toBeNull();
    expect(to(A, "2027-02-05")).toBeNull();
    expect(dateOps(doc, tree, F, "2027-01-05")).toBeNull();
    const step = (id: ShapeId, by: -1 | 1) => { const ops = stepOps(doc, tree, id, by); return ops && on(run(doc, ops), id); };
    expect([step(A, 1), step(B, -1)]).toEqual([{ day: "2027-01-15", until: "2027-01-15" }, { day: "2027-01-05", until: "2027-01-06" }]);
    const last = board(frame(days), { [A]: box({ x: 176 * 13 + 8 }) });
    expect(stepOps(last, buildTree(last), A, 1)).toBeNull();
    // Out of the ruler it comes down onto the day.
    const high = board(frame(days), { [A]: box({ y: -20, h: 60 }) }), down = run(high, dateOps(high, buildTree(high), A, "2027-01-06") ?? []);
    expect([on(down, A)?.day, (down.get(A) as BoxShape).y]).toEqual(["2027-01-06", RULER + 24]);
  });
});

describe("a frame made a timeline", () => {
  it("grows as far as there is room and spreads what it holds over the days it stood at", () => {
    const doc = board(frame(undefined, { w: 800, h: 300 }), { [A]: box({ x: 24, y: 24 }), [B]: box({ x: 420, y: 24 }), [C]: box({ kind: "text", x: 24, y: 200, h: 30 }) }), tree = buildTree(doc);
    const next = run(doc, makeOps(doc, tree, F, days)), f = next.get(F) as BoxShape;
    expect([f.w, timelineOf(f), f.h]).toEqual([14 * 176, { ...days, w: 14 * 176 }, 300 + (RULER + 12 - 24)]);
    expect([on(next, A), on(next, B)]).toEqual([{ day: "2027-01-04", until: "2027-01-04" }, { day: "2027-01-11", until: "2027-01-11" }]);
    expect(on(next, C)).toBeNull();
    // Something stands 300 to the right of it: it goes no further than that, and its columns are narrower.
    const tight = run(doc, makeOps(doc, tree, F, days, 1100));
    expect((tight.get(F) as BoxShape).w).toBe(1100);
    expect(on(tight, A)?.day).toBe("2027-01-04");
    expect([...transact(next, transact(doc, makeOps(doc, tree, F, days)).inverse).doc]).toEqual([...doc]);
  });
});

describe("words", () => {
  const here = globalThis as { miniHome?: { country: string } };
  beforeEach(() => { here.miniHome = { country: "US" }; });
  afterEach(() => { delete here.miniHome; });
  const said = (day: string, until = day) => daysSaid({ day, until }, "2027-06-01");
  it("name the days as short as they can be read", () => {
    expect([said("2027-01-14"), said("2027-01-12", "2027-01-16"), said("2027-01-28", "2027-02-03"), said("2027-01-01", "2027-01-31"), said("2027-01-01", "2027-03-31")])
      .toEqual(["Thu, Jan 14", "Jan 12 to 16", "Jan 28 to Feb 3", "January", "January to March"]);
    expect([said("2028-01-14"), said("2028-01-12", "2028-01-16"), said("2027-12-28", "2028-01-03"), said("2028-01-01", "2028-01-31"), said("2027-12-01", "2028-01-31")])
      .toEqual(["Fri, Jan 14, 2028", "Jan 12 to 16, 2028", "Dec 28, 2027 to Jan 3, 2028", "January 2028", "December 2027 to January 2028"]);
  });
  it("put the day first where the person writes it so", () => {
    here.miniHome = { country: "IN" };
    expect([said("2027-01-14"), said("2027-01-12", "2027-01-16"), said("2027-01-28", "2027-02-03"), said("2027-01-01", "2027-03-31"), said("2028-01-12", "2028-01-16"), said("2027-12-28", "2028-01-03"), said("2028-01-01", "2028-01-31")])
      .toEqual(["Thu 14 Jan", "12 to 16 Jan", "28 Jan to 3 Feb", "January to March", "12 to 16 Jan 2028", "28 Dec 2027 to 3 Jan 2028", "January 2028"]);
  });
  it("fit in a sentence", () => {
    const p = (day: string, until = day) => daysPhrase({ day, until }, "2027-06-01");
    expect([p("2027-01-14"), p("2027-01-12", "2027-01-16"), p("2027-01-01", "2027-01-31")]).toEqual(["on Thu, Jan 14", "from Jan 12 to 16", "in January"]);
    expect(daysSentence({ day: "2027-01-14", until: "2027-01-14" }, "2027-06-01")).toBe("On Thu, Jan 14.");
  });
  it("has three choices, each with room for its notes", () => {
    expect(timelineFor("days", "2027-01-14", 1)).toEqual({ v: 1, from: "2027-01-14", by: "day", count: 14 });
    expect(timelineFor("weeks", "2027-01-14", 1)).toEqual({ v: 1, from: "2027-01-11", by: "week", count: 13 });
    expect(timelineFor("year", "2027-01-14", 1)).toEqual({ v: 1, from: "2027-01-01", by: "month", count: 12 });
    expect([days, weeks, year].map(showOf)).toEqual(["days", "weeks", "year"]);
    expect(sizeFor(days)).toEqual({ w: 2464, h: 640 });
  });
});
