// The Agent's work on a board (workCards.ts): what a card and each of its parts say, what an arrow brings, and how all of it is laid out.
import { describe, expect, it } from "vitest";
import type { AgentOverview, SetupRow, WorkRow } from "@mini/types/agentWork";
import { isBox, transact, validShape, type BoxShape, type Connector, type Doc, type Shape, type ShapeId } from "../src/model";
import { goodSize } from "../src/thingBody";
import { bodySvg } from "../src/thingBody";
import { readThings } from "../src/thingReads";
import { READS } from "../src/thingReads";
import { readThing, splitThings, thingFace, thingKey, thingOf, thingShape, type Thing, type WorkThing } from "../src/things";
import { addWork, broughtTo, layWork, newWords, newWorkFor, partLines, partsOf, readWorkMemo, rememberWork, saidOf, sendWords, setupNow, WORK_CARD, workNow } from "../src/workCards";
import { FIXED_PALETTE } from "./fixtures/boards";

const work = (o: Partial<WorkRow> = {}): WorkRow => ({ chat: "c1", title: "Faster start", at: 1, run: "r1", stands: "working", setup: { id: "s1", name: "Performance" }, fill: [], targets: [], signs: [], track: [], ways: [], guesses: [], found: [], ...o });
const full = work({
  stands: "asks", ask: { request: "q", prompt: "Which page?", choices: [{ id: "a", label: "Home" }] }, targets: [{ text: "Under 200 ms", word: "Closer", tone: "ok", way: 0.5, line: "before 400 ms, now 300 ms" }], signs: [{ label: "Measured", value: "Unsteady", tone: "warn" }],
  ways: [{ id: "n1", about: "Icons", text: "Keep them", others: ["Load late"] }], found: ["Read twice"], guesses: ["Cold start"], fill: [{ id: "t", label: "Targets", text: "Under 200 ms" }], time: "1 of 5 min used", result: { text: "Done", met: 1, of: 2, left: ["Tell Ana"] },
});
const setup = (o: Partial<SetupRow> = {}): SetupRow => ({ id: "s1", name: "Performance", from: "mini", about: "Make something faster.", used: 2, fill: ["Targets"], watches: ["Measured"], stages: ["Measure", "Change one thing"], learned: ["Run it five times"], proposes: 0, ...o });
const W: WorkThing = { kind: "work", id: "c1", title: "Faster start" };
let n = 0;
const next = () => `t:${++n}` as ShapeId;
const kids = (doc: Doc, id: ShapeId) => [...doc.values()].filter((s): s is BoxShape => isBox(s) && s.parent.id === id);

describe("what a card says", () => {
  it("is how the work stands, with what waits first", () => {
    const now = workNow(W, full), lines = now.inside!.lines;
    expect(now).toMatchObject({ title: "Faster start", state: "Needs you", calls: true, more: true, line: "Performance · Which page?" });
    expect(lines[0]!.text).toBe("Which page?");
    expect(lines.find((l) => l.text === "Under 200 ms")).toMatchObject({ right: "Closer", tone: "ok", way: 0.5 });
    expect(thingFace(W, now).pill).toEqual({ text: "Needs you", done: false, calls: true });
    expect(workNow(W, work({ stands: "done" }))).toMatchObject({ state: "Done", done: true });
  });
  it("changes its mark with what it says and not with the time", () => {
    expect(workNow(W, { ...full, at: 99 }).mark).toBe(workNow(W, full).mark);
    expect(workNow(W, { ...full, found: ["Another"], result: undefined } as WorkRow).mark).not.toBe(workNow(W, full).mark);
  });
  it("has parts that stand on their own, and says when one is empty", () => {
    expect(partsOf(full)).toEqual(["ask", "targets", "watch", "choices", "found", "result", "fill", "time"]);
    expect(partsOf(work())).toEqual([]);
    expect(workNow({ ...W, part: "choices" }, full)).toMatchObject({ title: "What it chose", line: "Faster start" });
    expect(partLines("choices", full).map((l) => l.text)).toEqual(["Icons", "Keep them", "Or: Load late"]);
    expect(partLines("result", full).map((l) => [l.text, l.right])).toEqual([["Done", undefined], ["Requirements met", "1 of 2"], ["Left to do", undefined], ["Tell Ana", undefined]]);
    const waits = work({ stands: "asks", time: "2 min left" });
    expect(workNow({ ...W, part: "ask" }, waits)).toMatchObject({ calls: true });
    expect(workNow({ ...W, part: "targets" }, waits).calls).toBeUndefined();
    expect(workNow({ ...W, part: "time" }, waits)).toMatchObject({ title: "Your time", line: "2 min left · Faster start" });
    const none = workNow({ ...W, part: "ask" }, work());
    expect(none).toMatchObject({ title: "What it asks", line: "Nothing to answer now · Faster start" });
    expect(none.inside).toBeUndefined();
  });
  it("says nothing of a private task's findings but that they are in the chat", () => {
    expect(workNow(W, work({ hidden: true })).line).toContain("used something private");
  });
  it("says what a setup is for and what it learned", () => {
    expect(setupNow({ kind: "setup", id: "s1", title: "x" }, setup())).toMatchObject({ title: "Performance", line: "Make something faster.", when: "Used 2 times" });
    expect(setupNow({ kind: "setup", id: "s1", title: "x", part: "learned" }, setup()).inside!.lines.map((l) => l.text)).toEqual(["Run it five times"]);
  });
  it("draws the word at the right end beside its line, and the bar under it", () => {
    const measure = (t: string, px: number) => t.length * px * 0.5, now = workNow(W, full), svg = bodySvg(now.inside!, { x: 0, y: 0, w: 212, h: 400 }, FIXED_PALETTE, measure).svg;
    for (const t of ["Closer", "Unsteady", "Which page?"]) expect(svg).toContain(t);
    expect(goodSize(thingFace(W, now), now.inside, FIXED_PALETTE, measure).h).toBeGreaterThan(WORK_CARD.h);
  });
});

describe("read from the Agent", () => {
  const here = { workspace: "w" }, asks: unknown[] = [], ask = async (action: string, input: object) => { asks.push([action, input]); return { setups: [setup()], work: [full], gone: ["c9"] }; };
  it("asks once for every card, chats and setups together, and tells gone from not answered", async () => {
    const things: Thing[] = [W, { ...W, part: "targets" }, { kind: "work", id: "c9", title: "Old" }, { kind: "work", id: "c8", title: "Odd" }, { kind: "setup", id: "s1", title: "Performance" }, { kind: "setup", id: "s9", title: "Gone" }];
    const got = await readThings(things, { here, offered: new Set([READS.work]), now: 1, ask });
    expect(asks).toEqual([[READS.work, { chats: ["c1", "c9", "c8"] }]]);
    expect(things.map((t) => got.get(thingKey(t))!.is)).toEqual(["known", "known", "gone", "unread", "known", "gone"]);
  });
  it("is kept as an id, a title and a part, and never on a board others can open", () => {
    const t = { ...W, part: "targets" as const, place: { workspace: "w" } }, shape = thingShape(t, { x: 0, y: 0 }, "V");
    expect(validShape("c:1", shape)).toBeNull();
    expect(readThing({ ...t, part: "all" })).toBeNull();
    expect(JSON.stringify(shape)).not.toMatch(/Closer|300 ms|Which page/);
    expect(splitThings([{ op: "create", id: "c:1" as ShapeId, shape }], here)[0]).not.toHaveProperty("shape.thing");
  });
});

describe("what an arrow brings", () => {
  const at = (o: Partial<BoxShape>): BoxShape => ({ kind: "sticky", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 1, h: 1, rot: 0, fill: "neutral", stroke: "neutral", ...o });
  const arrow = (from: string, to: string, o: Partial<Connector> = {}): Connector => ({ kind: "connector", parent: { id: "root", pos: "V" }, from: { shape: from as ShapeId, side: "auto" }, to: { shape: to as ShapeId, side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "neutral", ...o });
  const doc = new Map<ShapeId, Shape>(Object.entries({
    card: thingShape(W, { x: 0, y: 0 }, "V"), note: at({ text: "Leave the icons" }), other: thingShape({ kind: "work", id: "c2", title: "Research" }, { x: 0, y: 0 }, "V"), file: thingShape({ kind: "file", path: "a/b.csv", title: "b.csv" }, { x: 0, y: 0 }, "V"), set: thingShape({ kind: "setup", id: "s1", title: "P" }, { x: 0, y: 0 }, "V"), away: at({ text: "Not this" }), empty: at({ text: " " }),
    a1: arrow("note", "card"), a2: arrow("other", "card"), a3: arrow("card", "file", { fromHead: "arrow", toHead: "none" }), a4: arrow("card", "away"), a5: arrow("set", "card"), a6: arrow("empty", "card"),
  }) as [ShapeId, Shape][]);
  const o = { wordsOf: (id: ShapeId) => { const s = doc.get(id); return isBox(s) ? s.text ?? "" : ""; }, work: (t: WorkThing) => (t.id === "c2" ? work({ chat: "c2", title: "Research", result: { text: "Use a cache", met: 0, of: 0, left: ["Check on Mac"] } }) : undefined) };
  it("is a note's words, the result of other work as material, and a file by its name; not what the card points at", () => {
    const b = broughtTo(doc, "card" as ShapeId, o);
    expect(b.map((x) => [x.words, x.of])).toEqual([["Leave the icons", undefined], ["Use a cache\nLeft to do: Check on Mac", "Research"], ["The file “b.csv”", undefined]]);
    expect(saidOf(b)).toBe("Leave the icons\n\nThe file “b.csv”");
    expect([sendWords(b), sendWords(b.slice(0, 1)), sendWords(b.slice(1, 2))]).toEqual(["Send 3 notes", "Send 1 note", "Send 1 result"]);
  });
  it("has a new mark when its words change, so it can be sent again", () => {
    const was = broughtTo(doc, "card" as ShapeId, o)[0]!.mark, next = new Map(doc).set("note" as ShapeId, at({ text: "Leave the pictures" }));
    expect(broughtTo(next, "card" as ShapeId, { ...o, wordsOf: () => "Leave the pictures" })[0]!.mark).not.toBe(was);
  });
});

describe("all of it on a board", () => {
  const all: AgentOverview = { setups: [setup(), setup({ id: "s2", name: "Research", used: 0 })], work: [full, work({ chat: "c2", title: "Second" }), work({ chat: "c3", title: "Loose", setup: undefined } as Partial<WorkRow>)], gone: [] };
  const { doc, memo } = layWork(all, next, { workspace: "w" });
  const frames = [...doc].filter(([, s]) => s.kind === "frame") as [ShapeId, BoxShape][];
  it("has a frame for each setup with work, its own card first, one for the rest and one for the idle setups", () => {
    expect(frames.map(([id, f]) => [f.text, kids(doc, id).map((k) => k.text)])).toEqual([["Performance", ["Performance", "Faster start", "Second"]], ["Without a setup", ["Loose"]], ["Setups with no work yet", ["Research"]]]);
    for (const [id, s] of doc) expect(validShape(id, s)).toBeNull();
    // Every card is inside its frame, and no two frames meet.
    for (const [id, f] of frames) for (const k of kids(doc, id)) expect(k.x >= 0 && k.y >= 0 && k.x + k.w <= f.w && k.y + k.h <= f.h).toBe(true);
    for (const [i, [, a]] of frames.entries()) for (const [, b] of frames.slice(i + 1)) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    expect(JSON.stringify([...doc.values()])).not.toMatch(/Which page|Closer/);
  });
  it("offers only what started since, and passes over what the person took off", () => {
    const later = { ...all, work: [...all.work, work({ chat: "c4", title: "Fourth" })] };
    expect(newWorkFor(all, memo, new Map())).toEqual([]);
    expect(newWorkFor(later, memo, doc).map((w) => w.title)).toEqual(["Fourth"]);
    expect(newWorkFor(later, rememberWork(memo, later.work), doc)).toEqual([]);
    expect(newWords(newWorkFor(later, memo, doc))).toEqual({ text: "1 new task by the Agent", names: "Fourth" });
    expect(readWorkMemo(JSON.parse(JSON.stringify(memo)))).toEqual(memo);
    expect(readWorkMemo({ v: 2 })).toBeNull();
  });
  it("puts new work in the free place of its frame, and in a frame of its own when there is none", () => {
    const one = work({ chat: "c4", title: "Fourth" }), two = work({ chat: "c5", title: "Fifth" }), perf = frames[0]![0];
    const made = addWork(doc, memo, all, [one, two], next), after = transact(doc, made.ops).doc;
    expect(kids(after, perf).map((k) => k.text)).toEqual(["Performance", "Faster start", "Second", "Fourth"]);
    const fresh = after.get(made.frames["s:s1"]!) as BoxShape;
    expect(fresh.text).toBe("More in Performance");
    expect(kids(after, made.frames["s:s1"]!).map((k) => [k.text, thingOf(k, false)])).toMatchObject([["Fifth", { kind: "work", id: "c5" }]]);
    expect(fresh.y).toBeGreaterThan(Math.max(...frames.map(([, f]) => f.y + f.h)));
    // What stood there did not move.
    for (const [id, s] of doc) expect(after.get(id)).toEqual(s);
  });
});
