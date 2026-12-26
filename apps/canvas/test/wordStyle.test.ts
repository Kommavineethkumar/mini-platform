// How words look (wordStyle.ts, wordLayout.ts, wordOps.ts): the marks stay on their words whoever changes them, the lines are the
// same on the board, in an export and in the field, and a list is read from the words.
import { describe, expect, it } from "vitest";
import { slideDeck } from "../src/exportSlides";
import { exportSvg } from "../src/exportSvg";
import { takeShapes } from "../src/boardClipboard";
import { borrowOps, lookOf } from "../src/borrow";
import { checkAt, finishedWords } from "../src/checklist";
import { buildTree, transact, validShape, type BoxShape, type Doc, type Shape, type ShapeId } from "../src/model";
import { draw, type Palette } from "../src/render";
import { Layout } from "../src/spatial";
import { nodeLookOps, textOps, type MindCtx } from "../src/mindOps";
import { takeLayout } from "../src/teamLayouts";
import { readBoardFile, writeBoard } from "../src/bring/boardFile";
import { caretAt, editorLayout, heightFor, linesOf } from "../src/textFit";
import { wrapLines } from "../src/textLayout";
import { itemOf, layWords, listEdits, listIn, listNow, nextListItem, spliced, type Measure } from "../src/wordLayout";
import { listed, wordKeyOf, wordOps, wordsNow, wordyIn, type WordChange } from "../src/wordOps";
import { carryLooks, looksIn, looksOf, marksFor, restyled, typedLooks, wordLook, type Look } from "../src/wordStyle";
import { olderValidShape } from "./olderBuild";
import { connector, FIXED_PALETTE, recorder, sceneOf } from "./fixtures/boards";

const id = (n: number) => `a:${n}` as ShapeId;
const box = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 160, h: 160, rot: 0, fill: "accent", stroke: "accent", text: "One two three", ...o });
const docOf = (...list: Shape[]): Doc => new Map(list.map((s, i) => [id(i + 1), s]));
/** Every letter is half its size wide, and a bold one six tenths. */
const at = (px: number): Measure => Object.assign((t: string) => t.length * px * 0.5, { as: (f: { bold?: boolean }): Measure => (t) => t.length * px * (f.bold ? 0.6 : 0.5) });
const text = { width: (t: string, px: number, f?: { bold?: boolean }) => t.length * px * (f?.bold ? 0.6 : 0.5), ascent: 0.8, descent: 0.2 };
const pal: Palette = { ...FIXED_PALETTE, inks: { muted: "#777777", danger: "#aa0000", warn: "#886600", ok: "#006600", progress: "#0000aa", private: "#660099" } };
/** The words each look is on: "One [two](b) three". */
const show = (s: { text?: string; textMarks?: unknown }): string => {
  const t = s.text ?? "", c = looksOf(s);
  let out = "";
  for (let i = 0; i < t.length;) { const k = c?.[i] ?? ""; let j = i + 1; while (j < t.length && (c?.[j] ?? "") === k) j++; out += k ? `[${t.slice(i, j)}](${k})` : t.slice(i, j); i = j; }
  return out;
};
const marked = (t: string, ...on: [string, Look][]): BoxShape => {
  const chars = new Array<Look>(t.length).fill("");
  for (const [w, k] of on) chars.fill(k, t.indexOf(w), t.indexOf(w) + w.length);
  const textMarks = marksFor(t, chars);
  return box({ text: t, ...(textMarks ? { textMarks } : {}) });
};

describe("the marks on a shape", () => {
  it("are nothing for plain words, one look for all, and ranges beside their text for some", () => {
    expect(marksFor("One two", null)).toBeUndefined();
    expect(marksFor("One two", new Array(7).fill(""))).toBeUndefined();
    expect(marksFor("One\ntwo", restyled("One\ntwo", null, 0, 7, { mark: "b", on: true }))).toEqual(["all", "b"]);
    expect(marked("One two three", ["two", "b|danger"]).textMarks).toEqual(["words", "One two three", [4, 7, "b", "danger"]]);
    // A range over two lines is one.
    expect(marksFor("ab\ncd ef", restyled("ab\ncd ef", null, 0, 5, { mark: "i", on: true }))).toEqual(["words", "ab\ncd ef", [0, 5, "i"]]);
  });

  it("are kept by an older Canvas and read as plain when they do not read", () => {
    const s = marked("One two three", ["two", "b"]);
    expect([validShape(id(1), s), olderValidShape(id(1), s)]).toEqual([null, null]);
    for (const odd of [["words", 4], ["words", "One", [0, 9, "b"]], ["words", "One", [2, 1, "b"]], ["words", "One", "b"], ["shiny", "b"], "bold", { b: 1 }, ["all", "zz"], ["all", 7]]) {
      const o = { ...box(), textMarks: odd, textAlign: "sideways", textPlace: 3, textFont: "wingdings" } as unknown as BoxShape;
      expect([validShape(id(1), o), looksOf(o), wordLook(o)]).toEqual([null, null, null]);
    }
    // What this build does not know is left out, and the rest stands.
    expect(show({ text: "Hi", textMarks: ["all", "bz", "neon"] })).toBe("[Hi](b)");
  });

  it("stay on their words when something that does not know them changes the text", () => {
    const s = marked("Plan the launch on Friday", ["launch", "b"], ["Friday", "i"]);
    const now = (t: string) => show({ ...s, text: t });
    expect(now("Plan the big launch on Friday")).toBe("Plan the big [launch](b) on [Friday](i)");
    expect(now("launch on Friday")).toBe("[launch](b) on [Friday](i)");
    expect(now("We plan the launch party on Friday at 5")).toBe("We plan the [launch](b) party on [Friday](i) at 5");
    // A word with other letters is that word still, and one put in place of a marked one takes its look.
    expect(now("Plan the launches on Friday")).toBe("Plan the [launches](b) on [Friday](i)");
    expect(now("Plan the lunch on Monday")).toBe("Plan the [lunch](b) on [Monday](i)");
    expect(now("Something else")).toBe("Something else");
    expect(now("")).toBe("");
    const list = marked("[] milk\n[] eggs and ham\n[] rye", ["eggs", "b"]);
    expect(show({ ...list, text: "[x] milk\n[] eggs and ham\n[x] rye" })).toBe("[x] milk\n[] [eggs](b) and ham\n[x] rye");
  });

  it("carries looks over long words quickly", () => {
    const was = Array.from({ length: 700 }, (_, i) => `w${i}`).join(" ").slice(0, 4000), chars = new Array<Look>(was.length).fill("b");
    const t = performance.now(), out = carryLooks(was, was.split(" ").reverse().join(" "), chars);
    expect(out).toHaveLength(was.length);
    expect(performance.now() - t).toBeLessThan(500);
  });

  it("go on as typing goes: after a bold word is bold, and a look picked for the next letters is theirs", () => {
    const t = "ab cd", chars = restyled(t, null, 0, 2, { mark: "b", on: true });
    expect(typedLooks(t, chars, 2, 2, 1)).toEqual(["b", "b", "b", "", "", ""]);
    expect(typedLooks(t, chars, 5, 5, 1, "i")).toEqual(["b", "b", "", "", "", "i"]);
    expect(looksIn(t, chars, 0, 2)).toMatchObject({ marks: { b: true, i: false }, ink: null });
    expect(looksIn(t, chars).marks.b).toBe(false);
  });
});

describe("a list", () => {
  it("is read from the words: two lines of a kind, or one that is all there is", () => {
    const signs = (t: string, kind = "rect") => listIn(kind, t)?.map((i) => i?.sign ?? "") ?? null;
    expect(signs("Buy\n- milk\n- eggs")).toEqual(["", "•", "•"]);
    expect(signs("- milk")).toEqual(["•"]);
    expect(signs("1. boil\n2) stir\n  - slowly")).toEqual(["1.", "2)", "◦"]);
    // A name under a quote, a year, a sum and a checklist are no lists of this kind.
    for (const t of ["Be kind.\n- Priya", "2026. A year", "3 - 2 = 1", "-5 degrees"]) expect(signs(t)).toBeNull();
    expect(listIn("sticky", "[] milk\n[x] eggs")).toBeNull();
    expect(signs("[] milk\n- eggs", "sticky")).toEqual(["☐", "•"]);
    expect(itemOf("- [ ] milk")).toBeNull();
  });

  it("is made, changed and taken off by lines, and the looks move with their words", () => {
    const go = (t: string, l: "bullet" | "number" | null, from?: number, to?: number) => spliced(t, listEdits("sticky", t, l, from, to));
    expect(go("milk\n\neggs", "bullet")).toBe("- milk\n\n- eggs");
    expect(go("- milk\n- eggs", "number")).toBe("1. milk\n2. eggs");
    expect(go("[x] milk\n  eggs", "bullet")).toBe("- milk\n  - eggs");
    expect(go("1. milk\n2. eggs", null)).toBe("milk\neggs");
    expect(go("Buy\nmilk\neggs", "bullet", 5, 9)).toBe("Buy\n- milk\n- eggs");
    expect([listNow("rect", "Buy\n- a\n- b"), listNow("rect", "Buy\n- a\n- b", 5, 9)]).toEqual([null, "bullet"]);
    const s = marked("milk\neggs", ["eggs", "b"]), made = listed("rect", "milk\neggs", looksOf(s), "bullet");
    expect(show({ text: made.text, textMarks: marksFor(made.text, made.chars) })).toBe("- milk\n[- eggs](b)");
    expect([made.at(0), made.at(4), made.at(9)]).toEqual([2, 6, 13]);
  });

  it("goes on with Enter, counts on, and ends at an empty item", () => {
    const enter = (t: string, i = t.length) => { const e = nextListItem(t, i, i); return e && spliced(t, [e]); };
    expect(enter("- milk")).toBe("- milk\n- ");
    expect(enter("9. nine")).toBe("9. nine\n10. ");
    expect(enter("- milk\n- ")).toBe("- milk\n");
    expect([enter("milk"), enter("- milk", 1), enter("- [] milk")]).toEqual([null, null, null]);
    expect([finishedWords("- milk\n- "), finishedWords("a\n- "), finishedWords("- a\n- b")]).toEqual(["- milk", "a\n- ", "- a\n- b"]);
  });
});

describe("where the words are", () => {
  const measure = at(16);
  it("breaks plain words as the board always did", () => {
    for (const t of ["One two three four five six", "a\n\nb  c   dddd", "  pushed in and long enough", "Donaudampfschifffahrtsgesellschaft und mehr", "", "x ".repeat(60), "emoji 🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉 end"]) {
      for (const w of [40, 90, 160]) {
        const inner = w - Math.min(12, w / 8) * 2, l = layWords("rect", t, w, 10_000, { chars: null, font: undefined }, measure, 16);
        expect(l.lines.map((x) => t.slice(x.from, x.to).trimEnd())).toEqual(wrapLines(t, inner, measure, w).map((x) => x.trimEnd()));
      }
    }
  });

  it("makes room for wider letters, so a note grows as its bold words want", () => {
    const words = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen", bold = wordLook(box({ kind: "sticky", text: words, textMarks: ["all", "b"] }));
    expect(heightFor("sticky", words, 160, 160, measure, 16, bold)).toBeGreaterThan(heightFor("sticky", words, 160, 160, measure));
    expect(heightFor("sticky", words, 160, 160, measure, 16, null)).toBe(heightFor("sticky", words, 160, 160, measure));
    const list = "- one two three four\n- five six seven";
    expect(layWords("sticky", list, 160, 160, null, measure, 16).total).toBeGreaterThanOrEqual(linesOf("sticky", list, 160, measure).length);
  });

  it("stands at the sides and ends, inside what is narrower than its box", () => {
    const on = (kind: string, align: "left" | "center" | "right", place: "top" | "middle" | "bottom") => { const l = layWords(kind, "Hi", 200, 100, { chars: null, align, place }, measure, 16); return [l.lines[0]?.x ?? 0, Math.round(l.top)]; };
    expect(on("rect", "left", "top")).toEqual([12, 12]);
    expect(on("rect", "right", "bottom")).toEqual([200 - 12 - 16, Math.round(100 - 12 - 20.8)]);
    expect(on("rect", "center", "middle")).toEqual([92, Math.round((100 - 20.8) / 2)]);
    expect(on("diamond", "left", "middle")[0]).toBe(50);
    expect(on("diamond", "center", "top")[1]).toBe(28);
    expect(on("text", "right", "bottom")).toEqual([184, Math.round(100 - 20.8)]);
  });

  it("ends in … when there is no room, and puts the caret where it was pressed", () => {
    const long = layWords("rect", "one two three four five six seven", 100, 45, { chars: null, align: "left" }, measure, 16);
    expect([long.lines.length, long.total > 2, long.lines[1]?.segs.at(-1)?.text]).toEqual([2, true, "…"]);
    const look = { chars: null, align: "left" as const, place: "top" as const };
    expect(caretAt("rect", "One two", 160, 160, measure, { x: 12 + 8 * 4, y: 20 }, 16, look)).toBe(4);
    expect(editorLayout("rect", "One two", 160, 160, measure, 16, look)).toEqual({ side: 12, top: 12, centre: true });
  });

  it("ticks the box of a checklist whose words have a look", () => {
    const s = box({ kind: "sticky", text: "[] milk\n[] eggs", textAlign: "left", textPlace: "top" });
    expect([checkAt(s, { x: 16, y: 20 }, 1, at), checkAt(s, { x: 16, y: 42 }, 1, at), checkAt(s, { x: 80, y: 20 }, 1, at)]).toEqual([0, 1, null]);
  });
});

describe("the choices", () => {
  const run = (doc: Doc, c: WordChange, ...ids: ShapeId[]) => transact(doc, wordOps(doc, ids, c, at));
  it("go on every shape with words of its own, off when all have them, and are one step back", () => {
    const doc = docOf(box(), marked("One two three", ["two", "b"]), box({ locked: true }), box({ text: "" }), box({ kind: "frame", text: "Plan" }), connector({ text: "yes" })), all = [...doc.keys()];
    expect(wordyIn(doc, all)).toEqual([id(1), id(2)]);
    const bold = run(doc, { mark: "b" }, ...all);
    expect([id(1), id(2)].map((i) => (bold.doc.get(i) as BoxShape).textMarks)).toEqual([["all", "b"], ["all", "b"]]);
    expect(wordsNow(bold.doc, [id(1), id(2)])?.marks.b).toBe(true);
    const off = run(bold.doc, { mark: "b" }, ...all).doc;
    expect(Object.hasOwn(off.get(id(1)) as object, "textMarks")).toBe(false);
    expect(transact(bold.doc, bold.inverse).doc.get(id(2))).toEqual(doc.get(id(2)));
    // The plain words are what they were.
    expect((bold.doc.get(id(1)) as BoxShape).text).toBe("One two three");
  });

  it("keep the usual as nothing, and Clear takes all off but the words and a list", () => {
    let doc = docOf(box({ kind: "sticky", text: "milk\neggs" }));
    for (const c of [{ align: "left" }, { place: "top" }, { font: "serif" }, { ink: "danger" }, { list: "bullet" }] as WordChange[]) doc = run(doc, c, id(1)).doc;
    expect(doc.get(id(1))).toMatchObject({ textAlign: "left", textPlace: "top", textFont: "serif", textMarks: ["all", "", "danger"], text: "- milk\n- eggs" });
    expect(wordsNow(doc, [id(1)])).toMatchObject({ align: "left", place: "top", font: "serif", ink: "danger", list: "bullet", plain: false });
    expect(run(doc, { align: "center" }, id(1)).doc.get(id(1))).not.toHaveProperty("textAlign");
    expect(run(doc, { clear: true }, id(1)).doc.get(id(1))).toEqual(box({ kind: "sticky", text: "- milk\n- eggs" }));
    expect(run(doc, { font: "serif" }, id(1)).applied).toEqual([]);
  });

  it("make a note that just held its words taller for bold ones, and let it follow back", () => {
    const words = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen", h = heightFor("sticky", words, 160, 160, at(16));
    const doc = docOf(box({ kind: "sticky", text: words, h })), bold = run(doc, { mark: "b" }, id(1)).doc;
    expect((bold.get(id(1)) as BoxShape).h).toBeGreaterThan(h);
    expect((run(bold, { mark: "b" }, id(1)).doc.get(id(1)) as BoxShape).h).toBe(h);
  });

  it("have the keys Notes has", () => {
    const key = (k: string, o: Partial<KeyboardEvent> = {}) => wordKeyOf({ key: k, code: "", metaKey: false, ctrlKey: true, shiftKey: false, altKey: false, ...o });
    expect([key("b"), key("I"), key("u"), key("X", { shiftKey: true }), key("*", { code: "Digit8", shiftKey: true }), key("&", { code: "Digit7", shiftKey: true })])
      .toEqual([{ mark: "b" }, { mark: "i" }, { mark: "u" }, { mark: "s" }, { list: "bullet" }, { list: "number" }]);
    expect([key("b", { ctrlKey: false }), key("b", { altKey: true }), key("x"), key("8")]).toEqual([null, null, null, null]);
  });

  it("size a mind map's nodes for the wider words", () => {
    const line = { ...connector(), from: { shape: id(1), side: "auto" }, to: { shape: id(2), side: "auto" } } as Shape;
    const doc = docOf(box({ kind: "pill", mind: { dir: "right" }, text: "Root of it all", w: 160, h: 45 }), box({ mind: {}, x: 260, w: 120, h: 45, text: "Branch" }), line);
    const ctx: MindCtx = { doc, tree: buildTree(doc), nextId: () => id(99), measure: at(16) };
    const plain = transact(doc, nodeLookOps(ctx, [id(1)], () => ({}))).doc, bold = transact(doc, nodeLookOps(ctx, [id(1)], () => ({ textMarks: ["all", "b"] }))).doc;
    expect((bold.get(id(1)) as BoxShape).w).toBeGreaterThan((plain.get(id(1)) as BoxShape).w);
    const typed = transact(doc, textOps(ctx, id(1), "Root of it all", { textMarks: ["all", "b"] })?.ops ?? []).doc.get(id(1)) as BoxShape;
    expect([typed.textMarks, typed.w]).toEqual([["all", "b"], (bold.get(id(1)) as BoxShape).w]);
  });
});

describe("on the board and out of it", () => {
  const styled = { ...marked("Plan the launch", ["launch", "bu|danger"]), textAlign: "left" as const };
  it("draws each run in its look, and an export says the same at the same places", () => {
    const layout = new Layout(docOf(styled)), { g, calls } = recorder();
    draw(g, sceneOf(layout), { x: 0, y: 0, zoom: 1 }, { w: 400, h: 400, dpr: 1 }, pal);
    expect(calls.filter((c) => c.op === "fillText").map((c) => c.args[0])).toEqual(["Plan the ", "launch"]);
    expect(calls.filter((c) => c.op === "=font").map((c) => c.args[0])).toContain("700 16px sans-serif");
    expect(calls.filter((c) => c.op === "=fillStyle").map((c) => c.args[0])).toContain("#aa0000");
    const svg = exportSvg(layout.doc, { kind: "board" }, { palette: pal, text }) ?? "";
    expect(svg).toMatch(/<tspan x="12" y="[\d.]+">Plan the <\/tspan><tspan x="84" y="[\d.]+" font-weight="700" text-decoration="underline" fill="#aa0000">launch<\/tspan>/);
    expect(svg.match(/<text /g)).toHaveLength(1);
  });

  it("draws a list with its dots and hanging lines, in the picture too", () => {
    const doc = docOf(box({ text: "- milk and more milk again\n- eggs", w: 140 })), { g, calls } = recorder();
    draw(g, sceneOf(new Layout(doc)), { x: 0, y: 0, zoom: 1 }, { w: 400, h: 400, dpr: 1 }, pal);
    const drawn = calls.filter((c) => c.op === "fillText").map((c) => c.args);
    expect(drawn.filter((a) => a[0] === "•")).toHaveLength(2);
    const words = drawn.filter((a) => a[0] !== "•");
    expect(new Set(words.map((a) => a[1])).size).toBe(1);
    expect(exportSvg(doc, { kind: "board" }, { palette: pal, text })?.match(/>•<\/tspan>/g)).toHaveLength(2);
  });

  it("goes on a slide as text that can still be edited", () => {
    const doc = docOf(box({ kind: "frame", w: 800, h: 600, text: "Page" }), { ...styled, parent: { id: id(1), pos: "V" } }, box({ parent: { id: id(1), pos: "W" }, x: 300, text: "Buy\n1. milk\n2. eggs", textPlace: "top", textFont: "mono" }));
    const texts = slideDeck(doc, [id(1)], "Deck", { palette: pal, text })?.slides[0]?.items.flatMap((i) => (i.kind === "box" && i.text ? [i.text] : [])) ?? [];
    const [one, two] = texts.slice(-2);
    expect(one).toMatchObject({ align: "left", anchor: "middle", paragraphs: [{ runs: [{ text: "Plan the " }, { text: "launch", bold: true, underline: true, color: "#aa0000" }] }] });
    expect(two).toMatchObject({ anchor: "top", align: "left", paragraphs: [{ runs: [{ text: "Buy", mono: true }] }, { bullet: 1, runs: [{ text: "milk" }] }, { bullet: 2, runs: [{ text: "eggs" }] }] });
  });

  it("goes with a copy, a look and a file, without words that were taken out", () => {
    const s = { ...marked("Secret plan", ["plan", "b"]), text: "The plan" }, doc = docOf(s, box({ text: "Other words" }));
    const copied = [...(takeShapes(doc, [id(1)])?.doc.values() ?? [])][0] as BoxShape;
    expect(show(copied)).toBe("The [plan](b)");
    expect(JSON.stringify(copied)).not.toContain("Secret");
    const file = writeBoard(doc, "Board");
    expect(file).not.toContain("Secret");
    expect(show([...(readBoardFile(JSON.parse(file)).doc.values())][0] as BoxShape)).toBe("The [plan](b)");
    const empty = takeLayout(docOf({ ...marked("Secret plan", ["plan", "b"]), kind: "sticky" }), [id(1)], false);
    expect(JSON.stringify(empty)).not.toContain("Secret");
    const lent = lookOf(box({ textMarks: ["all", "b"], textFont: "serif", textAlign: "left" }));
    expect(lent && borrowOps(doc, [id(2)], lent)).toEqual([{ op: "update", id: id(2), patch: { textAlign: "left", textFont: "serif", textMarks: ["all", "b"] } }]);
  });
});
