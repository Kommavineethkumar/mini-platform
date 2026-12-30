// Words are never cut inside what a person sees as one letter: a family emoji, a flag, a skin tone, a Hindi letter with its vowel sign.
import { describe, expect, it } from "vitest";
import { MAX_ANNOTATION, enqueue, target } from "../src/annotate";
import { notesOf } from "../src/boardAsk";
import { replyText } from "../src/boardBots";
import { MAX_COMMENT } from "../src/feedback";
import { FRAME_NAME_MAX, frameNameOf } from "../src/frameLabel";
import { VERSION_NAME_MAX } from "../src/history";
import { readList } from "../src/listNotes";
import { stepLabel } from "../src/liveboard";
import { MAX_TEXT, type Doc } from "../src/model";
import { parseOutline } from "../src/outline";
import { fitLines, nameWithin } from "../src/render";
import { cleanName } from "../src/savedVersions";
import { Layout } from "../src/spatial";
import { TABLE_MAX, tidyCell } from "../src/table";
import { caretAt } from "../src/textFit";
import { cutText, wholeLetters, wrapLines } from "../src/textLayout";
import { layWords } from "../src/wordLayout";

const FAMILY = "👩‍👩‍👧‍👦", FLAG = "🇮🇳", THUMB = "👍🏽", KI = "कि", SMILE = "😀";
/** Each unit of text as wide as the next. */
const each = (t: string) => t.length;
const letters = (t: string) => [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(t)].map((s) => s.segment);
/** Whether every piece is made of whole letters of what it was cut from. */
const whole = (pieces: readonly string[], from: string) => expect(pieces.flatMap(letters)).toEqual(letters(from));

describe("a word broken where the line is full", () => {
  const words = [FAMILY.repeat(6), FLAG.repeat(12), THUMB.repeat(9), KI.repeat(20), `क्षत्रियों${"नमस्ते".repeat(8)}`, `ab${SMILE.repeat(15)}`, "ภาษาไทยที่นี่".repeat(4)];
  it("keeps every letter whole, in plain words and in styled ones", () => {
    for (const w of words) for (let width = 12; width < 30; width++) {
      const lines = wrapLines(w, width, each, width);
      expect(lines.length).toBeGreaterThan(1);
      whole(lines, w);
      const laid = layWords("text", w, width, 1000, null, each, 16).lines.map((l) => w.slice(l.from, l.to));
      whole(laid, w);
    }
  });

  it("breaks plain and Chinese words where it always did", () => {
    expect(wrapLines("abcdefghij", 4, each, 4)).toEqual(["abcd", "efgh", "ij"]);
    expect(wrapLines("日本語テキストです", 4, each, 4)).toEqual(["日本語テ", "キストで", "す"]);
  });
});

it("a name or a last line cut short ends with a whole letter before the …", () => {
  for (const w of [FAMILY, FLAG, THUMB, KI, SMILE]) for (let width = 2; width < 40; width++) {
    const name = `Plan ${w.repeat(5)}`, said = nameWithin(name, width, each).replace(/…$/, "");
    expect(name.startsWith(said) && wholeLetters(name, said.length) === said.length, `${name} in ${width}`).toBe(true);
    const last = (fitLines([name, "more"], 1, 1, width, each)[0] ?? "").replace(/…$/, "");
    expect(wholeLetters(name, last.length), `${name} in ${width}`).toBe(last.length);
    const l = layWords("rect", `${name} ${name}`, width + 24, 21, null, each, 16).lines[0];
    expect(l && wholeLetters(`${name} ${name}`, l.to)).toBe(l?.to);
  }
});

it("the caret of a double-click never lands inside an emoji", () => {
  for (let x = 0; x < 30; x++) expect([0, 11, 22]).toContain(caretAt("text", FAMILY + FAMILY, 500, 100, each, { x, y: 5 }));
});

it("what is kept of words that are too long is whole letters, which can be sent", () => {
  const long = (max: number) => `${"a".repeat(max - 1)}${SMILE} and more`;
  const sendable = (t: string | undefined) => expect(t).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  expect(frameNameOf(long(FRAME_NAME_MAX))).toBe("a".repeat(FRAME_NAME_MAX - 1));
  expect(tidyCell(long(TABLE_MAX.cell))).toBe("a".repeat(TABLE_MAX.cell - 1));
  sendable(parseOutline(`${long(MAX_TEXT)}\n  child`)?.tree.label);
  expect(cutText("short", 10)).toBe("short");
  expect(cutText(`${KI}${KI}`, 3)).toBe(KI);
});

it("no way onto the board, into a saved version or to a bot keeps half of an emoji", () => {
  const long = (max: number) => `${"a".repeat(max - 1)}${SMILE} and more`, sendable = (t: string | undefined) => { expect(t?.length).toBeGreaterThan(20); expect(t).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/); };
  sendable(readList(`- ${long(MAX_TEXT)}`)?.groups[0]?.items[0]);
  sendable(cleanName(long(VERSION_NAME_MAX)));
  sendable(stepLabel({ id: "s1", text: long(MAX_TEXT), status: "queued" } as unknown as Parameters<typeof stepLabel>[0]));
  sendable(replyText(`${"a".repeat(MAX_COMMENT)}${SMILE.repeat(MAX_COMMENT)}`) ?? "");
  sendable(replyText(`b${SMILE.repeat(MAX_COMMENT)}`) ?? "");
  const t = target("a:1", { kind: "rect", text: `b${SMILE.repeat(MAX_ANNOTATION)}` } as unknown as Parameters<typeof target>[1], { x: 0, y: 0, w: 1, h: 1 });
  sendable(t.text);
  sendable(enqueue([], t, `b${SMILE.repeat(MAX_ANNOTATION)}`, "q1", 1)?.[0]?.text);
  const doc: Doc = new Map([["a:1", { kind: "sticky", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 160, h: 160, rot: 0, fill: "accent", stroke: "none", text: `b${SMILE.repeat(1500)}` }]]), l = new Layout(doc);
  sendable(notesOf(doc, l.tree, (id) => l.bounds(id), [])[0]?.text);
});
