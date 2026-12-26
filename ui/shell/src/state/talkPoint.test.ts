// @vitest-environment happy-dom
// Talk and point's pure parts: the marks list (numbering, undo, the cap), a loop's box and click-or-loop, which pictures fit, what a mark
// is on, what counts as Voice listening, and the shared wire check and message for the Agent (@mini/types/talkPoint).
import { describe, expect, it } from "vitest";
import { checkTalkTarget, markLine, parseTalkMarks, placeMarks, talkPointMessage, TALK_LIMITS, type TalkMark } from "@mini/types/talkPoint";
import { MAX_CAPTURE_BYTES } from "./lassoCapture";
import {
  addMark, agentTarget, describeApp, describePart, extendPath, gestureOf, loopBox, makeRoom, markLabel, MAX_PATH_POINTS, MAX_PICTURE_TOTAL, nextNumber, noPictureNote, NOT_READY,
  pathD, pictureRoom, PIN_VIEW, pinView, shortUrl, toWire, undoMark, updateMark, voiceLiveOf, type ShellMark,
} from "./talkPoint";
import type { ShellLayout, ViewItem } from "./layout";

const VP = { w: 1000, h: 800 };
const pin = (over: Partial<ShellMark> = {}): Omit<ShellMark, "n"> => ({ kind: "pin", at: 1000, ms: 0, box: { x: 10, y: 20, w: 0, h: 0 }, on: "Notes", ...over });
/** A base64 string that decodes to `bytes` bytes (a multiple of 3, so no padding). */
const b64 = (bytes: number) => "A".repeat((bytes / 3) * 4);
const picture = (bytes = 3) => ({ mediaType: "image/png", data: b64(bytes) });

describe("the marks list", () => {
  it("numbers marks 1, 2, 3 and gives the number back after an undo", () => {
    let l: ShellMark[] = [];
    l = addMark(l, pin());
    l = addMark(l, pin({ kind: "region" }));
    expect(l.map((m) => m.n)).toEqual([1, 2]);
    l = undoMark(l);
    expect(nextNumber(l)).toBe(2);
    l = addMark(l, pin());
    expect(l.map((m) => m.n)).toEqual([1, 2]);
    expect(undoMark([])).toEqual([]);
  });

  it("stops at the most one sentence can carry", () => {
    let l: ShellMark[] = [];
    for (let i = 0; i < TALK_LIMITS.marks + 3; i++) l = addMark(l, pin());
    expect(l).toHaveLength(TALK_LIMITS.marks);
    const full = l;
    expect(addMark(full, pin())).toBe(full);
  });

  it("updates a mark by number, and leaves an undone one gone", () => {
    const l = addMark(addMark([], pin()), pin({ kind: "region", capturing: true }));
    const done = updateMark(l, 2, { capturing: false, picture: picture() });
    expect(done[1]).toMatchObject({ n: 2, capturing: false, picture: picture() });
    const gone = undoMark(l);
    expect(updateMark(gone, 2, { picture: picture() })).toBe(gone);
  });
});

describe("loops", () => {
  it("a press that barely moves is a pin where it went down", () => {
    expect(gestureOf([{ x: 100, y: 100 }, { x: 103, y: 98 }], VP)).toEqual({ kind: "pin", at: { x: 100, y: 100 } });
  });

  it("a loop is a region: the box around the ink, cut to the window", () => {
    const loop = [{ x: 100, y: 100 }, { x: 300, y: 90 }, { x: 320, y: 250 }, { x: 90, y: 240 }, { x: 101, y: 102 }];
    expect(gestureOf(loop, VP)).toEqual({ kind: "region", box: { x: 90, y: 90, w: 230, h: 160 } });
    expect(loopBox([{ x: -20, y: 700 }, { x: 1200, y: 900 }], VP)).toEqual({ x: 0, y: 700, w: 1000, h: 100 });
    expect(loopBox([], VP)).toEqual({ x: 0, y: 0, w: 0, h: 0 });
  });

  it("a stroke too thin to be an area becomes a pin at its middle", () => {
    expect(gestureOf([{ x: 100, y: 100 }, { x: 200, y: 104 }], VP)).toEqual({ kind: "pin", at: { x: 150, y: 102 } });
  });

  it("keeps a path light: near points are skipped and it stops growing", () => {
    let p = extendPath([], { x: 0, y: 0 });
    p = extendPath(p, { x: 1, y: 1 });
    expect(p).toHaveLength(1);
    for (let i = 1; i < MAX_PATH_POINTS + 50; i++) p = extendPath(p, { x: i * 3, y: 0 });
    expect(p).toHaveLength(MAX_PATH_POINTS);
    expect(pathD([{ x: 1, y: 2 }, { x: 3, y: 4 }])).toBe("M1 2 L3 4");
  });
});

describe("pictures", () => {
  it("keeps at most four pictures and two Lasso pictures' worth of bytes", () => {
    expect(MAX_PICTURE_TOTAL).toBe(2 * MAX_CAPTURE_BYTES);
    const four = [1, 2, 3, 4].map((n) => ({ ...pin({ kind: "region", picture: picture() }), n }) as ShellMark);
    expect(pictureRoom(four.slice(0, 3), 3)).toBeNull();
    expect(pictureRoom(four, 3)).toMatch(/at most 4 pictures/);
    const big = [{ ...pin({ kind: "region", picture: picture(MAX_CAPTURE_BYTES) }), n: 1 } as ShellMark];
    expect(pictureRoom(big, MAX_CAPTURE_BYTES)).toBeNull();
    expect(pictureRoom(big, MAX_CAPTURE_BYTES + 3)).toMatch(/too big/);
    expect(pictureRoom([...big, { ...big[0], n: 2 } as ShellMark], 3)).toMatch(/too big/);
  });

  it("says why a region has no picture, quietly", () => {
    expect(noPictureNote("Notes", "unsupported")).toBe("Notes can't share a picture of that area");
    expect(noPictureNote(undefined, "failed")).toBe("This app could not share a picture of that area");
    expect(noPictureNote("Browser", "timeout")).toMatch(/took too long/);
    expect(noPictureNote(undefined, "noapp")).toMatch(/no app under it/);
  });
});

describe("what a mark is on", () => {
  it("names the app, and a Browser page without its query; a private tab says only that", () => {
    expect(describeApp("Notes")).toBe("Notes");
    expect(describeApp("Browser", { url: "https://example.com/a/b?token=secret#x", text: "example.com" })).toBe("Browser, example.com/a/b");
    expect(describeApp("Browser", { url: "https://example.com/", text: "example.com" })).toBe("Browser, example.com");
    expect(describeApp("Browser", { url: "https://bank.example/acct", private: true })).toBe("Browser, a private tab");
    expect(describeApp("Browser", { url: "mini://settings", text: "Settings" })).toBe("Browser, Settings");
    expect(shortUrl("javascript:alert(1)")).toBe("");
  });

  it("names Mini's own part from the part registry", () => {
    expect(describePart("Sidebar")).toBe("Mini: Sidebar");
    expect(describePart(undefined)).toBe("Mini's window");
  });

  it("reads a mark out with its state", () => {
    expect(markLabel({ ...pin(), n: 1 } as ShellMark)).toBe("Mark 1, pin on Notes");
    expect(markLabel({ ...pin({ kind: "region", capturing: true }), n: 2 } as ShellMark)).toBe("Mark 2, area on Notes, taking a picture");
    expect(markLabel({ ...pin({ kind: "region", picture: picture() }), n: 2 } as ShellMark)).toBe("Mark 2, area on Notes, captured");
    expect(markLabel({ ...pin({ kind: "region", note: "a private tab: no picture leaves it" }), n: 3 } as ShellMark)).toBe("Mark 3, area on Notes, no picture (a private tab: no picture leaves it)");
  });

  it("sends Voice the marks without the ink, and says when a picture is still being taken", () => {
    const l = addMark(addMark([], pin()), pin({ kind: "region", path: [{ x: 1, y: 1 }], capturing: true }));
    const w = toWire(500, l);
    expect(w.since).toBe(500);
    expect(w.marks[0]).not.toHaveProperty("path");
    expect(w.marks[1]).not.toHaveProperty("capturing");
    expect(w.marks[1]?.note).toBe(NOT_READY);
    expect(parseTalkMarks(w)).not.toBeNull();
  });
});

describe("listening", () => {
  it("is Voice's listening phase, not muted", () => {
    expect(voiceLiveOf({ phase: "listening", face: "listening", n: 3 })).toEqual({ listening: true, open: true, n: 3 });
    expect(voiceLiveOf({ phase: "listening", face: "muted", muted: true, n: 3 }).listening).toBe(false);
    expect(voiceLiveOf({ phase: "thinking", n: 3 })).toEqual({ listening: false, open: true, n: 3 });
    expect(voiceLiveOf({ phase: "thinking", n: 3, call: { title: "Scout", kind: "bot", since: 5 } }).call).toBe(true);
    expect(voiceLiveOf({ phase: "off" })).toEqual({ listening: false, open: false, n: 0 });
    expect(voiceLiveOf("nonsense")).toEqual({ listening: false, open: false, n: 0 });
  });
});

// ---------------------------------------------------------------- the shared hand-off (@mini/types/talkPoint)

const mark = (n: number, over: Partial<TalkMark> = {}): TalkMark => ({ n, kind: "pin", at: 1000 + n * 1000, ms: n * 1000, box: { x: 1, y: 2, w: 0, h: 0 }, on: "Notes", ...over });

describe("checking what the shell sent", () => {
  it("takes a well-formed message and orders it", () => {
    const m = parseTalkMarks({ since: 10, marks: [mark(2), mark(1)] });
    expect(m?.marks.map((x) => x.n)).toEqual([1, 2]);
  });

  it("refuses gaps, bad kinds, bad pictures and too many marks", () => {
    expect(parseTalkMarks({ since: 10, marks: [mark(1), mark(3)] })).toBeNull();
    expect(parseTalkMarks({ since: 10, marks: [{ ...mark(1), kind: "lasso" }] })).toBeNull();
    expect(parseTalkMarks({ since: 10, marks: [mark(1, { kind: "region", picture: { mediaType: "image/svg+xml", data: "AAAA" } })] })).toBeNull();
    expect(parseTalkMarks({ since: 10, marks: [mark(1, { kind: "region", picture: { mediaType: "image/png", data: "data:AAAA" } })] })).toBeNull();
    expect(parseTalkMarks({ since: 10, marks: Array.from({ length: TALK_LIMITS.marks + 1 }, (_, i) => mark(i + 1)) })).toBeNull();
    expect(parseTalkMarks(null)).toBeNull();
    expect(parseTalkMarks({ marks: [] })).toBeNull();
  });

  it("keeps at most four pictures and cleans the words", () => {
    const marks = [1, 2, 3, 4, 5].map((n) => mark(n, { kind: "region", picture: picture() }));
    const m = parseTalkMarks({ since: 0, marks: [...marks, mark(6, { on: "Notes\u0000\n  pane" })] }) ?? { since: 0, marks: [] };
    expect(m.marks.filter((x) => x.picture)).toHaveLength(4);
    expect(m.marks[4]?.note).toMatch(/too many pictures/);
    expect(m.marks[5]?.on).toBe("Notes pane");
  });
});

describe("putting the numbers into the words", () => {
  const samples = [{ at: 1100, text: "make" }, { at: 1500, text: "make this" }, { at: 2600, text: "make this bigger and put that" }, { at: 3500, text: "make this bigger and put that under it" }];

  it("puts each number after the words heard before it", () => {
    const text = "make this bigger and put that under it";
    expect(placeMarks(text, samples, [{ n: 1, at: 1600 }, { n: 2, at: 2700 }])).toBe("make this [1] bigger and put that [2] under it");
  });

  it("scales to the final words when recognition revised them, and keeps punctuation after the number", () => {
    // The same eight words, punctuated at the end: the number goes before the comma.
    expect(placeMarks("Make this, bigger and put that under it.", samples, [{ n: 1, at: 1600 }])).toBe("Make this [1], bigger and put that under it.");
    // Six of the eight heard words came before mark 1; the final words are four, so it goes after the third.
    expect(placeMarks("make that one bigger", samples, [{ n: 1, at: 2700 }])).toBe("make that one [1] bigger");
  });

  it("puts marks made before any words first, shares a place, and gives up without timing", () => {
    const text = "make this bigger and put that under it";
    expect(placeMarks(text, samples, [{ n: 1, at: 900 }, { n: 2, at: 950 }])).toBe("[1] [2] make this bigger and put that under it");
    expect(placeMarks(text, [], [{ n: 1, at: 900 }])).toBeNull();
    expect(placeMarks("", samples, [{ n: 1, at: 900 }])).toBeNull();
  });

  it("builds the message: words with numbers, a Marks list, pictures as attachments", () => {
    const text = "make this bigger and put that under it";
    const marks = [mark(1, { at: 1600, ms: 600 }), mark(2, { kind: "region", at: 2700, ms: 1700, on: "Browser, example.com", picture: picture() }), mark(3, { kind: "region", at: 3600, ms: 2600, on: "Terminal", note: "Terminal can't share a picture of that area" })];
    const m = talkPointMessage(text, marks, samples);
    expect(m.prompt).toBe([
      "make this [1] bigger and put that [2] under it [3]",
      "",
      "Marks:",
      "[1] pin on Notes, 0.6 s into the sentence",
      '[2] area on Browser, example.com, 1.7 s into the sentence, picture attached as "Mark 2"',
      "[3] area on Terminal, 2.6 s into the sentence, no picture: Terminal can't share a picture of that area",
    ].join("\n"));
    expect(m.attachments).toEqual([{ kind: "image", title: "Mark 2", mediaType: "image/png", data: picture().data }]);
  });

  it("without timing lists the marks after the words; with no marks the words are unchanged", () => {
    expect(talkPointMessage("make this bigger", [mark(1, { ms: 1250 })]).prompt).toBe("make this bigger\n\nMarks:\n[1] pin on Notes, 1.3 s into the sentence");
    expect(talkPointMessage("make this bigger", [])).toEqual({ prompt: "make this bigger", attachments: [] });
    expect(markLine(mark(4, { kind: "region" }))).toBe("[4] area on Notes, 4.0 s into the sentence, no picture");
  });
});

describe("pins that show what they point at", () => {
  const frame = { x: 300, y: 100, w: 600, h: 600 };

  it("takes the area around a pin, centred where it fits, and says where the pin is in it", () => {
    expect(pinView({ x: 600, y: 400 }, frame)).toEqual({ box: { x: 600 - PIN_VIEW.w / 2, y: 400 - PIN_VIEW.h / 2, w: PIN_VIEW.w, h: PIN_VIEW.h }, spot: { x: 0.5, y: 0.5 } });
    // Near the frame's corner the area moves inside the frame instead of being cut, and the pin is off centre.
    expect(pinView({ x: 310, y: 120 }, frame)).toEqual({ box: { x: 300, y: 100, w: PIN_VIEW.w, h: PIN_VIEW.h }, spot: { x: 0.031, y: 0.1 } });
    // A frame smaller than the area gives all of itself.
    expect(pinView({ x: 50, y: 50 }, { x: 0, y: 0, w: 100, h: 80 })?.box).toEqual({ x: 0, y: 0, w: 100, h: 80 });
    expect(pinView({ x: 10, y: 10 }, frame)).toBeNull();
  });

  it("areas come first: a full set of pictures gives up the newest pins' pictures for an area, never another area's", () => {
    const pins = [1, 2, 3, 4].map((n) => ({ ...pin({ picture: picture() }), n }) as ShellMark);
    const region = { ...pin({ kind: "region", capturing: true }), n: 5 } as ShellMark;
    expect(makeRoom([...pins, region], 5, 3, "region")).toEqual({ ok: true, drop: [4] });
    expect(makeRoom([...pins, { ...region, kind: "pin" }], 5, 3, "pin")).toEqual({ ok: false, note: expect.stringMatching(/at most 4 pictures/) });
    const areas = [1, 2, 3, 4].map((n) => ({ ...pin({ kind: "region", picture: picture() }), n }) as ShellMark);
    expect(makeRoom([...areas, region], 5, 3, "region")).toEqual({ ok: false, note: expect.stringMatching(/at most 4 pictures/) });
    // Bytes too: two big pin pictures go to make room for a big area.
    const bigPins = [1, 2].map((n) => ({ ...pin({ picture: picture(MAX_CAPTURE_BYTES) }), n }) as ShellMark);
    expect(makeRoom([...bigPins, region], 5, MAX_CAPTURE_BYTES, "region")).toEqual({ ok: true, drop: [2] });
    expect(makeRoom([], 1, MAX_CAPTURE_BYTES + 3, "region")).toEqual({ ok: false, note: expect.stringMatching(/too big/) });
  });

  it("reads a pin out as captured only when its picture came", () => {
    expect(markLabel({ ...pin({ picture: picture() }), n: 1 } as ShellMark)).toBe("Mark 1, pin on Notes, captured");
    expect(markLabel({ ...pin({ capturing: true }), n: 1 } as ShellMark)).toBe("Mark 1, pin on Notes");
    expect(markLabel({ ...pin({ note: "Notes took too long to share a picture" }), n: 1 } as ShellMark)).toBe("Mark 1, pin on Notes");
  });

  it("the Marks line says the pin's picture and where the pin is in it; a pin without one reads as before", () => {
    expect(markLine(mark(1, { picture: picture(), spot: { x: 0.5, y: 0.25 }, ms: 900, on: "Browser, example.com" }))).toBe('[1] pin on Browser, example.com, 0.9 s into the sentence, picture attached as "Mark 1" with the pin 50% across and 25% down');
    expect(markLine(mark(2, { note: "picture left out to make room for an area", ms: 2000 }))).toBe("[2] pin on Notes, 2.0 s into the sentence");
    const m = talkPointMessage("what is this", [mark(1, { picture: picture(), spot: { x: 0.5, y: 0.5 } })]);
    expect(m.attachments).toEqual([{ kind: "image", title: "Mark 1", mediaType: "image/png", data: picture().data }]);
  });

  it("the wire keeps a pin's picture and spot, and refuses a spot outside the picture", () => {
    const ok = parseTalkMarks({ since: 0, marks: [mark(1, { picture: picture(), spot: { x: 0.2, y: 1 } })] });
    expect(ok?.marks[0]).toMatchObject({ picture: picture(), spot: { x: 0.2, y: 1 } });
    expect(parseTalkMarks({ since: 0, marks: [mark(1, { picture: picture(), spot: { x: 1.2, y: 0 } })] })).toBeNull();
    // A spot without a picture means nothing and is dropped.
    expect(parseTalkMarks({ since: 0, marks: [mark(1, { spot: { x: 0.5, y: 0.5 } })] })?.marks[0]).not.toHaveProperty("spot");
  });
});

describe("where the marked words go", () => {
  const v = (id: string, appId: string, viewId = "main"): ViewItem => ({ id, appId, viewId, slot: "pane" }) as ViewItem;
  const AG = "dev.mini.agent";

  it("an Agent panel on screen: the pair's first, else the focused one, else the only one", () => {
    const two: ShellLayout = { mode: 3, items: [v("b1", "dev.mini.browser"), v("ag1", AG, "panel"), v("ag2", AG, "panel")] } as ShellLayout;
    expect(agentTarget(two, "b1")).toBeNull(); // two and nothing says which
    expect(agentTarget(two, "ag2")).toEqual({ instance: "ag2", view: "panel" });
    expect(agentTarget(two, "ag2", ["b1", "ag1"])).toEqual({ instance: "ag1", view: "panel" });
    const one: ShellLayout = { mode: 2, items: [v("b1", "dev.mini.browser"), v("ag1", AG, "panel")] } as ShellLayout;
    expect(agentTarget(one, "b1")).toEqual({ instance: "ag1", view: "panel" });
  });

  it("not the Agent's full chat view, not a hidden column, and nothing without an Agent on screen", () => {
    expect(agentTarget({ mode: 2, items: [v("b1", "dev.mini.browser"), v("ag1", AG, "main")] } as ShellLayout, "ag1")).toBeNull();
    expect(agentTarget({ mode: 1, items: [v("b1", "dev.mini.browser"), v("ag1", AG, "panel")] } as ShellLayout, "b1")).toBeNull();
    expect(agentTarget({ mode: 1, items: [v("b1", "dev.mini.browser")] } as ShellLayout, "b1")).toBeNull();
  });

  it("goes on the wire with the marks, and a bad one is dropped without dropping the marks", () => {
    const w = toWire(5, [{ ...pin(), n: 1 } as ShellMark], { instance: "ag1", view: "panel" });
    expect(w.to).toEqual({ instance: "ag1", view: "panel" });
    expect(parseTalkMarks(w)?.to).toEqual({ instance: "ag1", view: "panel" });
    expect(toWire(5, [])).not.toHaveProperty("to");
    const bad = parseTalkMarks({ ...w, to: { instance: "ag1", view: "main" } });
    expect(bad?.marks).toHaveLength(1);
    expect(bad).not.toHaveProperty("to");
    expect(checkTalkTarget({ instance: "has space", view: "panel" })).toBeNull();
    expect(checkTalkTarget({ instance: "x".repeat(129), view: "panel" })).toBeNull();
  });
});
