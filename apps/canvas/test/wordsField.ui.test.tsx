// @vitest-environment happy-dom
// Words with looks of their own typed on a shape (WordsField.tsx, wordDraft.ts, WordsBar.tsx): from the plain field to the one that
// shows each look, with the words and the caret kept, the bar over it, a list that goes on, and steps back; written as one step.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { useState } from "preact/hooks";
import { typedMarks, useWordDraft, type WordDraft } from "../src/wordDraft";
import { layWords } from "../src/wordLayout";
import { lettersBefore, pastSign, pickIn, wordsIn, WordsField } from "../src/WordsField";
import { looksOf } from "../src/wordStyle";
import type { BoxShape, ShapeId } from "../src/model";

const A = "a:1" as ShapeId;
const box = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "sticky", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 160, h: 160, rot: 0, fill: "progress", stroke: "none", text: "", ...o });
const el = document.createElement("div");
let now: WordDraft, words = "", done: string | null = null;
const field = () => el.querySelector<HTMLElement>(".words-field");
const measure = (t: string) => t.length * 8;

function Typing({ shape }: { shape: BoxShape }) {
  const [draft, setDraft] = useState(shape.text ?? "");
  const w = useWordDraft(A, shape, draft, setDraft);
  now = w; words = w.text();
  return w.rich
    ? <WordsField id={A} kind={shape.kind} text={w.text()} words={w} laid={layWords(shape.kind, w.text(), 160, 160, { chars: w.chars }, measure, 16)} zoom={1} style={{}} placeholder="Type here" hold={() => {}} first={() => null} onDone={(t) => { done = t; }} onKey={() => {}} />
    : <textarea value={draft} onInput={(e) => setDraft(e.currentTarget.value)} />;
}
const open = (shape: BoxShape) => act(() => { render(<Typing shape={shape} />, el); });
const press = (type: string, data?: string) => act(() => { field()?.dispatchEvent(Object.assign(new Event("beforeinput", { bubbles: true, cancelable: true }), { inputType: type, data: data ?? null })); });
const spans = () => [...(field()?.querySelectorAll("span") ?? [])].map((s) => [s.textContent, s.style.fontWeight || s.style.fontStyle]);
beforeEach(() => { done = null; document.body.append(el); });
afterEach(() => { act(() => render(null, el)); el.remove(); });

describe("typing words with looks", () => {
  it("stays the plain field for plain words, and shows the looks as soon as one is chosen, with the words kept", () => {
    open(box({ text: "Plan it" }));
    expect(now.rich).toBe(false);
    act(() => now.picked(0, 4));
    act(() => now.change({ mark: "b" }));
    expect([now.rich, words, wordsIn(field() as HTMLElement)]).toEqual([true, "Plan it", "Plan it"]);
    expect(spans()).toEqual([["Plan", "700"], [" it", ""]]);
    expect(typedMarks(A, "Plan it", "Plan it", box({ text: "Plan it" }))).toEqual({ textMarks: ["words", "Plan it", [0, 4, "b"]] });
    // A second press takes it off; the field stays, and there is nothing to write.
    act(() => now.change({ mark: "b" }));
    expect(now.now.marks.b).toBe(false);
    expect(typedMarks(A, "Plan it", "Plan it", box({ text: "Plan it" }))).toBeNull();
  });

  it("gives a look chosen with nothing picked to the letters typed next", () => {
    open(box({ text: "ab" }));
    act(() => now.picked(2, 2));
    act(() => now.change({ mark: "i" }));
    expect(now.now.marks.i).toBe(true);
    act(() => now.edit(2, 2, "c"));
    act(() => now.edit(3, 3, "d"));
    expect([words, spans()]).toEqual(["abcd", [["ab", ""], ["cd", "italic"]]]);
  });

  it("takes a whole emoji with one Backspace or Delete, also where the browser does not say what it would take", () => {
    const family = "👩‍👩‍👧‍👦";
    open(box({ text: `ab${family}` }));
    act(() => now.picked(0, 1));
    act(() => now.change({ mark: "b" }));
    pickIn(field() as HTMLElement, 2 + family.length, 2 + family.length);
    press("deleteContentBackward");
    expect(words).toBe("ab");
    act(() => now.edit(0, 0, family));
    pickIn(field() as HTMLElement, 0, 0);
    press("deleteContentForward");
    expect(words).toBe("ab");
  });

  it("goes back and on again, words and looks together", () => {
    open(box({ text: "ab" }));
    act(() => now.picked(0, 2));
    act(() => now.change({ ink: "danger" }));
    act(() => now.edit(2, 2, " more words"));
    expect(words).toBe("ab more words");
    act(() => now.back());
    expect([words, looksOf({ text: "ab", ...typedMarks(A, "ab", "ab", box({ text: "ab" })) })]).toEqual(["ab", ["|danger", "|danger"]]);
    act(() => now.back());
    expect(now.now.ink).toBeNull();
    act(() => now.again()); act(() => now.again());
    expect(words).toBe("ab more words");
  });

  it("makes the picked lines a list, shows its dots, and takes a dot off with one Backspace", () => {
    open(box({ text: "milk\neggs" }));
    act(() => now.picked(0, 9));
    act(() => now.change({ list: "bullet" }));
    expect([words, now.now.list]).toEqual(["- milk\n- eggs", "bullet"]);
    expect([...(field()?.querySelectorAll(".word-sign") ?? [])].map((s) => s.getAttribute("data-sign"))).toEqual(["•", "•"]);
    expect(pastSign("sticky", words, 8)).toEqual({ line: 1, start: 7, end: 9 });
    act(() => now.picked(9, 9));
    act(() => now.edit(7, 9, ""));
    expect(words).toBe("- milk\neggs");
    act(() => now.picked(0, 11));
    act(() => now.change({ list: "bullet" }));
    act(() => now.change({ list: "bullet" }));
    expect(words).toBe("milk\neggs");
  });

  it("keeps the looks of words the app changes under it, and hands over the last words when it closes", () => {
    open(box({ text: "ab cd", textMarks: ["words", "ab cd", [3, 5, "b"]] }));
    expect(now.rich).toBe(true);
    press("insertText", "!");
    expect(words).toHaveLength(6);
    act(() => { field()?.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
    expect(done).toBe(words);
    const f = field() as HTMLElement;
    expect(lettersBefore(f, f, f.childNodes.length)).toBe(6);
  });
});
