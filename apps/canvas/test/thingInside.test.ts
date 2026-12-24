// What a large card shows of its thing (thingInside.ts, thingBody.ts, thingDraw.ts): each app's answer cut down to what a card holds, what
// is asked for it, how it is drawn, and the size that fits it. And moving a task (taskMove.ts): where it can go, and why it did not.
import { describe, expect, it, vi } from "vitest";
import { previewOf } from "../../files/src/core";
import { PICTURES_FOLDER, pictureTypeOf } from "../../files/src/pictures/keep";
import { exportSvg } from "../src/exportSvg";
import type { BoxShape, Doc, Shape, ShapeId } from "../src/model";
import { draw } from "../src/render";
import { Layout } from "../src/spatial";
import { movedTo, movesOf, notMoved } from "../src/taskMove";
import { bodySvg, goodSize } from "../src/thingBody";
import { pictureAt } from "../src/thingDraw";
import { hasMore, insideAction, largeEnough, markdownLines, PICTURE_MAX, plainLines, readInside, readTable, TEXT_MAX, type Inside } from "../src/thingInside";
import { isPicture, nextPlace, startSize, THING_CARD, thingCards, thingFace, thingKey, type KnownThing, type Thing } from "../src/things";
import { fitting, type Way } from "../src/ThingWays";
import { FIXED_MEASURE, FIXED_PALETTE, recorder, rect, sceneOf } from "./fixtures/boards";

vi.stubGlobal("Path2D", class { roundRect() {} arc() {} ellipse() {} });
const file = (path: string): Thing => ({ kind: "file", path, title: path });
const NOTE: Thing = { kind: "note", id: "n1", title: "Plan" }, TASK: Thing = { kind: "task", id: "t1", title: "Fix login" }, EVENT: Thing = { kind: "event", id: "e1", day: "2026-12-28", title: "Standup" };
const known = (o: Partial<KnownThing> = {}): KnownThing => ({ is: "known", title: "Plan", line: "First words", more: true, ...o });
const measure = (t: string, px: number) => t.length * px * 0.5;
const LONG = "Plan\nBefore the **12th**.\n\n## This week\n- [x] One\n- [ ] Two\n- Three\n\n## Then\nFour\nFive\nSix\nSeven\nEight\nNine\nTen\nEleven\nTwelve", TEXT = "Plan\nBefore the **12th**.\n\n## This week\n- [x] Book the [venue](https://a.co)\n- [ ] Send _the_ invites\n- Water\n1. First\n\n---\n| a | b |\n|---|---|\n```\n  code\n```";

describe("what is read of a note or a Markdown file", () => {
  it("is its lines as they are meant, without the title again and without the marks", () => {
    expect(markdownLines(TEXT, "Plan").lines).toEqual([
      { as: "text", text: "Before the 12th." }, { as: "head", text: "This week", gap: true }, { as: "todo", text: "Book the venue", done: true }, { as: "todo", text: "Send the invites", done: false },
      { as: "item", text: "Water" }, { as: "text", text: "1. First" }, { as: "text", text: "a · b", gap: true }, { as: "code", text: "  code", gap: true },
    ]);
    expect(markdownLines("a_long_name and * star").lines[0]?.text).toBe("a_long_name and * star");
  });
  it("is no more than a card can hold, and says that there was more", () => {
    const many = markdownLines(Array.from({ length: 500 }, (_, i) => `Line ${i}`).join("\n"));
    expect([many.lines.length, many.cut]).toEqual([80, true]);
    expect(markdownLines("x".repeat(5000)).lines[0]?.text.length).toBeLessThanOrEqual(401);
  });
  it("keeps the lines of code as they were typed", () => {
    expect(plainLines("def f():\n\treturn 1\n\n\nx", true)).toEqual({ is: "words", lines: [{ as: "code", text: "def f():" }, { as: "code", text: "  return 1" }, { as: "code", text: "x", gap: true }] });
  });
});

describe("what is read of a table", () => {
  it("is its header and first rows, with how many there are when Files read them all", () => {
    const text = `Item,Cost\n${Array.from({ length: 100 }, (_, i) => `Thing ${i},${i}`).join("\n")}`, p = previewOf("a.csv", text);
    const t = readTable(p.rows, !p.summary);
    expect(t).toMatchObject({ is: "table", head: ["Item", "Cost"], total: 100, wide: 2 });
    expect(t.is === "table" && t.rows.length).toBe(60);
    const long = previewOf("a.csv", `a\n${"1\n".repeat(400)}`);
    expect(readTable(long.rows, !long.summary)).not.toHaveProperty("total");
    expect(readTable([], true)).toEqual({ is: "none", why: "This table is empty" });
    expect(readTable("x", true).is).toBe("none");
  });
});

describe("what is asked for it", () => {
  it("is one read-only action of the thing's own app, and none for what cannot be shown", () => {
    expect([NOTE, TASK, EVENT, file("a.CSV"), file("a.tsv"), file("a.png"), file("a.md"), file("a.py")].map(insideAction)).toEqual(["notes.get.v1", "teamboard.task.get.v1", "schedule.event.get.v1", "files.read.v1", "files.read.v1", "files.picture.read.v1", "files.read.v1", "files.read.v1"]);
    expect(["a.xlsx", "a.pdf", "a.svg", "a.mov", "a"].map((p) => insideAction(file(p)))).toEqual([null, null, null, null, null]);
    const all = new Set(["notes.get.v1", "files.read.v1", "files.picture.read.v1"]);
    expect([hasMore(NOTE, known(), all), hasMore(NOTE, known({ more: undefined }), all), hasMore(NOTE, known(), new Set()), hasMore(NOTE, known(), null)]).toEqual([true, false, false, false]);
    expect([TEXT_MAX, TEXT_MAX + 1].map((size) => hasMore(file("a.csv"), known({ size }), all))).toEqual([true, false]);
    expect([PICTURE_MAX, PICTURE_MAX + 1].map((size) => hasMore(file("a.png"), known({ size }), all))).toEqual([true, false]);
  });
  it("reads a file with a small limit, and never into Recent", async () => {
    const ask = vi.fn(async () => ({ preview: { kind: "csv", rows: [["a", "b"], ["1", "2"]], size: 8 } }));
    expect(await readInside(file("x/a.csv"), known({ size: 8 }), ask)).toEqual({ is: "table", head: ["a", "b"], rows: [["1", "2"]], wide: 2, total: 1 });
    expect(ask).toHaveBeenCalledWith("files.read.v1", { path: "x/a.csv", maxBytes: TEXT_MAX, trackRecent: false });
    ask.mockClear();
    expect(await readInside(file("a.csv"), known({ size: TEXT_MAX + 1 }), ask)).toEqual({ is: "none", why: "Too large to show here" });
    expect(await readInside(file("a.png"), known({ size: PICTURE_MAX + 1 }), ask)).toEqual({ is: "none", why: "Too large to show here" });
    expect(ask).not.toHaveBeenCalled();
  });
  it("has a task's labels and notes, and an event's people before what its notes say", async () => {
    expect(await readInside(TASK, known(), async () => ({ title: "Fix login", notes: "On Safari", labels: ["Bug", 3, "Web"] }))).toEqual({ is: "words", labels: ["Bug", "Web"], lines: [{ as: "text", text: "On Safari" }] });
    const ask = vi.fn(async () => ({ title: "Standup", people: ["Asha", "Ben"], notes: "Bring numbers" }));
    expect(await readInside(EVENT, known({ day: "2027-01-02" }), ask)).toEqual({ is: "words", lines: [{ as: "people", text: "Asha, Ben" }, { as: "text", text: "Bring numbers", gap: true }] });
    expect(ask).toHaveBeenCalledWith("schedule.event.get.v1", { id: "e1@2027-01-02" });
    await expect(readInside(EVENT, known(), async () => ({ title: "Secret", private: true, notes: "x" }))).rejects.toThrow();
    await expect(readInside(NOTE, known(), async () => ({}))).rejects.toThrow();
  });
  it("shows the pictures Files hands over, and no other", () => {
    expect(PICTURES_FOLDER).toBe("Pictures");
    expect(pictureTypeOf([0xff, 0xd8, 0xff])).toBe("image/jpeg");
    expect(["a.png", "a.JPG", "a.jpeg", "a.webp", "a.gif", "a.svg", "a.avif", "a.bmp"].map((p) => isPicture(file(p)))).toEqual([true, true, true, true, true, false, false, false]);
  });
});

describe("how it is drawn", () => {
  const id = "c:1" as ShapeId;
  const said = (thing: Thing, size: { w: number; h: number }, inside: Inside, state: KnownThing = known(), zoom = 1, o: Partial<BoxShape> = {}) => {
    const doc: Doc = new Map([[id, rect({ fill: "neutral", stroke: "neutral", text: "Stored", ...size, ...o, thing }) as Shape]]), r = recorder();
    draw(r.g, sceneOf(new Layout(doc), { things: { shared: false, states: new Map([[thingKey(thing), state]]), inside: new Map([[thingKey(thing), inside]]) } }), { x: 0, y: 0, zoom }, { w: 900, h: 900, dpr: 1 }, FIXED_PALETTE);
    return r.calls;
  };
  const words = (...a: Parameters<typeof said>) => said(...a).filter((c) => c.op === "fillText").map((c) => String(c.args[0]));
  const WORDS = markdownLines(TEXT, "Plan");
  const TABLE: Inside = { is: "table", head: ["Item", "Cost"], rows: Array.from({ length: 40 }, (_, i) => [`Thing ${i}`, `${i}.50`]), total: 40, wide: 2 };

  it("shows nothing more at the usual size, and what is inside from two lines more", () => {
    expect(words(NOTE, THING_CARD, WORDS)).toEqual(["Plan", "First words", "Notes"]);
    expect([largeEnough(THING_CARD), largeEnough({ w: 600, h: 112 }), largeEnough({ w: 240, h: 156 })]).toEqual([false, false, true]);
    expect(words(NOTE, { w: 300, h: 400 }, WORDS)).toEqual(["Plan", "Before the 12th.", "This week", "Book the venue", "Send the invites", "Water", "1. First", "a · b", "  code", "Notes"]);
  });
  it("ends the words in an ellipsis where the card ends, and never on a heading", () => {
    const at = (h: number) => words(NOTE, { w: 300, h }, markdownLines(LONG, "Plan"));
    for (let h = 156; h < 320; h += 6) {
      const body = at(h).slice(1, -1);
      expect(body.at(-1), String(h)).toMatch(/…$/);
      expect(body.at(-1), String(h)).not.toMatch(/^(This week|Then)/);
    }
    expect(at(480).some((w) => w.endsWith("…"))).toBe(false);
  });
  it("shows a table's rows and how many more there are, with a cut cell and with figures to the right", () => {
    const out = words(file("a.csv"), { w: 300, h: 260 }, TABLE);
    expect(out).toEqual(expect.arrayContaining(["Item", "Cost", "Thing 0", "0.50"]));
    const shown = out.filter((w) => w.startsWith("Thing")).length;
    expect(out).toContain(`${40 - shown} more rows`);
    const svg = bodySvg(TABLE, { x: 0, y: 0, w: 200, h: 300 }, FIXED_PALETTE, measure).svg, ends = [...svg.matchAll(/<text x="([\d.]+)"[^>]*>(\d+\.50)</g)].map((m) => Number(m[1]) + measure(m[2] as string, 12.5));
    expect(ends.length).toBeGreaterThan(3);
    for (const e of ends) expect(e).toBeCloseTo(200, 1);
    const wide: Inside = { is: "table", head: ["A", "B", "C", "D"], rows: [["x".repeat(30), "y".repeat(30), "z", "w"]], total: 1, wide: 4 };
    expect(words(file("a.csv"), { w: 300, h: 260 }, wide)).toEqual(expect.arrayContaining([expect.stringMatching(/^x+…$/), "2 more columns"]));
  });
  it("stands figures under each other where the font's own are not as wide as each other", () => {
    const uneven = (t: string, px: number) => [...t].reduce((n, c) => n + (c === "1" ? 0.3 : 0.6) * px, 0);
    const svg = bodySvg({ is: "table", head: ["N"], rows: [["11"], ["88"]], total: 2, wide: 1 }, { x: 0, y: 0, w: 100, h: 200 }, FIXED_PALETTE, uneven).svg;
    const middle = (d: string) => [...svg.matchAll(new RegExp(`<text x="([\\d.]+)"[^>]*>${d}<`, "g"))].map((m) => Number(m[1]) + uneven(d, 12.5) / 2);
    expect(middle("1")[0]).toBeCloseTo(middle("8")[0] as number, 1);
    expect(middle("1")[1]).toBeCloseTo(middle("8")[1] as number, 1);
  });
  it("shows a picture whole over its name, keeps its place while it is on its way, and fills the card with it from far", () => {
    const image = {} as CanvasImageSource, picture: Inside = { is: "picture", image, w: 400, h: 200, url: () => "data:image/png;base64,AA==", free: () => {} }, t = file("a.png"), size = startSize(t);
    const calls = said(t, size, picture, known({ title: "a.png", when: "Edited just now" })), put = calls.find((c) => c.op === "drawImage");
    expect(put?.args[0]).toBe(image);
    const [, x, y, w, h] = (put?.args ?? []) as [unknown, number, number, number, number];
    expect([w / h, x, w].map((v) => Math.round(v * 1000) / 1000)).toEqual([2, 8, size.w - 16]);
    expect(y + h).toBeLessThan(size.h - 60);
    expect(words(t, size, picture, known({ title: "a.png" }))).toEqual(["a.png", "Files"]);
    expect(words(t, size, { is: "coming" }, known({ title: "a.png" }))).toEqual(["a.png", "Files"]);
    expect(said(t, size, picture, known(), 0.3).filter((c) => c.op === "fillText")).toEqual([]);
    expect(said(t, size, picture, known(), 0.3).some((c) => c.op === "drawImage")).toBe(true);
    expect(pictureAt({ w: 10, h: 10 }, size, null).at).toMatchObject({ w: 20, h: 20 });
  });
  it("drops what was inside a thing that is gone, and says why something cannot be shown", () => {
    expect(words(NOTE, { w: 300, h: 300 }, WORDS, { is: "gone" } as never)).toEqual(["Plan", "No longer in Notes", "Notes"]);
    expect(words(file("a.csv"), { w: 300, h: 300 }, { is: "none", why: "Too large to show here" })).toContain("Too large to show here");
  });
  it("is in the person's own exported picture, with everything in it escaped", () => {
    const doc = (thing: Thing): Doc => new Map([[id, rect({ fill: "neutral", stroke: "neutral", w: 300, h: 300, thing }) as Shape]]);
    const svg = (thing: Thing, inside: Inside | null) => exportSvg(doc(thing), { kind: "board" }, { palette: FIXED_PALETTE, text: FIXED_MEASURE, things: { shared: false, states: new Map([[thingKey(thing), known()]]), ...(inside ? { inside: new Map([[thingKey(thing), inside]]) } : {}) } }) ?? "";
    expect(svg(NOTE, markdownLines("<img src=x> & more"))).toContain("&lt;img src=x&gt; &amp; more");
    expect(svg(file("a.png"), { is: "picture", image: {} as CanvasImageSource, w: 4, h: 2, url: () => "data:image/png;base64,AA==", free: () => {} })).toMatch(/<image [^>]*href="data:image\/png;base64,AA=="[^>]*clip-path="url\(#picture\d+\)"/);
    expect(svg(file("a.png"), null)).not.toContain("<image");
  });
});

describe("the size of a card", () => {
  const size = (t: Thing, inside: Inside | undefined) => goodSize({ ...thingFace(t, known()), line: "" }, inside, FIXED_PALETTE, measure);
  it("is as large as what it holds, within reason", () => {
    const short = size(NOTE, markdownLines("One line")), long = size(NOTE, markdownLines("Line\n".repeat(90)));
    expect(short).toEqual({ w: 320, h: 160 });
    expect([long.w, long.h <= 480, long.h > 440]).toEqual([320, true, true]);
    const table = (columns: number): Inside => ({ is: "table", head: Array(columns).fill("Heading of it"), rows: [Array(columns).fill("cell")], total: 1, wide: columns });
    expect([size(file("a.csv"), table(1)).w, size(file("a.csv"), table(20)).w]).toEqual([280, 560]);
    const picture = (w: number, h: number) => size(file("a.png"), { is: "picture", image: {} as CanvasImageSource, w, h, url: () => "", free: () => {} });
    const wide = picture(1200, 800), at = pictureAt({ w: 1200, h: 800 }, wide, null);
    expect(at.at.w).toBeCloseTo(at.room.w, 0);
    expect(at.at.h).toBeCloseTo(at.room.h, 0);
    expect(picture(300, 3000).h).toBeLessThanOrEqual(480);
  });
  it("starts at a picture's own for a picture, which takes two rows of the others", () => {
    const png = file("a.png"), { h, apart } = THING_CARD;
    expect([startSize(NOTE), startSize(png), startSize(file("a.svg"))].map((s) => s.h)).toEqual([h, h * 2 + apart, h]);
    const made = [...thingCards([NOTE, png, TASK], 2).doc.values()] as BoxShape[];
    expect(made.map((s) => [s.x, s.y, s.h])).toEqual([[0, 0, h], [THING_CARD.w + apart, 0, h * 2 + apart], [0, h * 2 + apart * 2, h]]);
    expect(nextPlace({ x: 0, y: 0, columns: 1 }, 0, (r) => r.y + r.h > 200 && r.y < 300, startSize(png)).n).toBe(3);
  });
});

describe("the buttons under a card", () => {
  const way = (key: string, rank: number): Way => ({ key, label: key, name: key, rank, press: () => {} }), ways = [way("Doing", 1), way("Open", 0), way("More", 2)], wide = () => 80;
  it("are those that fit its width, the most useful ones, in their order", () => {
    expect([260, 240, 170, 100, 0].map((room) => fitting(ways, room, wide).map((w) => w.key))).toEqual([["Doing", "Open", "More"], ["Doing", "Open"], ["Doing", "Open"], ["Open"], ["Open"]]);
  });
});

describe("moving a task", () => {
  const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], answer = (board: object = {}, t: object = { id: "t1", columnId: "doing" }) => ({ board: { columns, ...board }, tasks: [t] });
  it("goes to any column of its Board, unless this person may not", () => {
    expect(movesOf(answer(), "t1")).toEqual({ at: "doing", columns: [columns[0], columns[1], { ...columns[2], done: true }] });
    expect(movesOf(answer({ doneColumn: "doing" }), "t1")?.columns[1]).toMatchObject({ done: true });
    expect([movesOf(answer({ readOnly: true }), "t1"), movesOf(answer(), "t2"), movesOf(answer({ columns: columns.slice(1, 2) }), "t1"), movesOf(null, "t1")]).toEqual([null, null, null, null]);
  });
  it("is finished on the Board itself where a team's Board asks for that", () => {
    expect(movesOf(answer({ finishOnBoard: true }), "t1")?.columns.map((c) => c.there === true)).toEqual([false, false, true]);
  });
  it("shows where it is going at once, and is no longer late once it is done", () => {
    const moves = movesOf(answer(), "t1") ?? undefined, late = known({ title: "Fix login", state: "Doing", line: "Overdue 3 days · Ben", late: "Overdue 3 days", ...(moves ? { moves } : {}) });
    expect(movedTo(late, { id: "todo", name: "To do" })).toMatchObject({ state: "To do", late: "Overdue 3 days", moves: { at: "todo" } });
    const done = movedTo(late, { id: "done", name: "Done", done: true });
    expect(done).toMatchObject({ state: "Done", done: true, line: "Ben", moves: { at: "done" } });
    expect(done).not.toHaveProperty("late");
    expect(movedTo(done, { id: "todo", name: "To do" })).not.toHaveProperty("done");
  });
  it("says in plain words why it did not move", () => {
    const said = (code: string, message = "No.") => notMoved(Object.assign(new Error(message), { code }));
    expect(said("request_denied")).toBe("The task was not moved. You did not allow it.");
    expect(said("denied_by_rule")).toBe("The task was not moved. A rule in Mini does not let Canvas change your Board.");
    expect(said("timeout")).toBe("Board did not answer, so the task may not have moved. Look on the Board.");
    expect(said("worker_error", "worker_error: Only two tasks can be in Doing")).toBe("The task was not moved. Only two tasks can be in Doing.");
    expect(notMoved(undefined)).toBe("The task was not moved. Board did not say why.");
  });
});
