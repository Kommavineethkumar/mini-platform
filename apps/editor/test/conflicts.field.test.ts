// @vitest-environment happy-dom
// Settle conflicts, in a real CodeMirror view: what a press leaves, one Undo each,
// marked lines that can't be broken, and edits that move the conflicts along.
import { undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { baseExtensions, newText } from "../src/cm";
import { choose, chooseSame, conflictsExtension, conflictsIn, conflictsTold, goToConflict, stepConflict, tellConflicts } from "../src/conflicts/conflictsField";
import { linesOf } from "../src/conflicts/find";
import { sideNames } from "../src/conflicts/words";

const views: EditorView[] = [], onTold = vi.fn(), onChosen = vi.fn();
const calls = { onChange: vi.fn(), onSelection: vi.fn(), onSave: vi.fn(), onQuickOpen: vi.fn(), onNoComment: vi.fn(), onTabOut: vi.fn(), onFilled: vi.fn(), onTurned: vi.fn() };
beforeEach(() => { document.body.innerHTML = ""; onTold.mockClear(); onChosen.mockClear(); });
afterEach(() => { for (const v of views.splice(0)) v.destroy(); });
const make = (doc: string): EditorView => { const v = new EditorView({ parent: document.body, state: EditorState.create({ doc, extensions: [...baseExtensions(calls), conflictsExtension({ onTold, onChosen, onMarks: vi.fn() })] }) }); views.push(v); return v; };
const now = (v: EditorView) => v.state.doc.toString();
const type = (v: EditorView, at: number, insert: string) => v.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length }, userEvent: "input.type" });
const cut = (v: EditorView, from: number, to: number) => v.dispatch({ changes: { from, to }, userEvent: "delete.backward" });
const TWO = "top\n<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> main\nmid\n<<<<<<< HEAD\nx  y\n=======\nx y\n>>>>>>> main\n";

it("shows each conflict as two named sides without the marks", () => {
  const v = make(TWO);
  tellConflicts(v, { names: (l) => sideNames({ state: "merge", branch: "rota-fix", incoming: { sha: "a", short: "a", name: "main", subject: "x" } } as never, true, l), versions: { base: linesOf("top\nwas\nmid\nx\n"), first: linesOf("top\nmine\nmid\nx  y\n"), second: linesOf("top\ntheirs\nmid\nx y\n") }, size: 7, raw: false, marks: false });
  expect([...v.contentDOM.querySelectorAll(".cm-cf-who")].map((x) => x.textContent)).toEqual(["Yours, on rota-fix", "Theirs, from main", "Yours, on rota-fix", "Theirs, from main"]);
  expect([...v.contentDOM.querySelectorAll(".cm-cf-did")].map((x) => x.textContent)).toEqual(["changed 1 line", "changed 1 line", "the same words on both sides"]);
  expect(v.contentDOM.querySelector(".cm-cf-top")?.getAttribute("aria-label")).toBe("Conflict 1 of 2. Yours on rota-fix, changed 1 line. Theirs from main.");
  expect([...v.contentDOM.querySelectorAll(".cm-line")].map((x) => x.textContent)).toEqual(["top", "mine", "theirs", "mid", "x  y", "x y", ""]);
  expect(conflictsTold(v.state)).toMatchObject({ left: 2, same: 1, labels: { first: "HEAD", second: "main" } });
  const was = v.contentDOM.querySelector<HTMLElement>(".cm-cf-was");
  expect(was?.hidden).toBe(true); expect(was?.textContent).toBe("was");
  tellConflicts(v, { names: () => sideNames(null, false, { first: "", second: "" }), versions: null, size: 7, raw: true, marks: false });
  expect(v.contentDOM.textContent).toContain("<<<<<<< HEAD");
});

it("keeps one side or both, with one Undo for each choice", () => {
  const v = make(TWO);
  type(v, 0, "a "); // typing before is an Undo of its own
  choose(v, 0, "both");
  expect(now(v)).toBe(`a top\nmine\ntheirs\nmid\n${TWO.slice(TWO.indexOf("mid\n") + 4)}`);
  choose(v, 0, "second");
  expect(now(v)).toBe("a top\nmine\ntheirs\nmid\nx y\n");
  expect(onChosen).toHaveBeenCalledTimes(2);
  undo(v); expect(conflictsTold(v.state).left).toBe(1);
  undo(v); expect(now(v)).toBe(`a ${TWO}`);
  undo(v); expect(now(v)).toBe(TWO);
  expect(chooseSame(v)).toBe(1);
  expect(now(v)).toBe("top\n<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> main\nmid\nx  y\n");
  undo(v); expect(now(v)).toBe(TWO);
});

it("a side with nothing in it leaves no empty line, also at the ends of the text", () => {
  for (const [doc, left] of [["a\n<<<<<<< x\n=======\nb\n>>>>>>> y\nc", "a\nc"], ["<<<<<<< x\n=======\nb\n>>>>>>> y", ""], ["a\n<<<<<<< x\n=======\nb\n>>>>>>> y", "a"], ["<<<<<<< x\n=======\nb\n>>>>>>> y\nc", "c"]] as const) {
    const v = make(doc);
    expect(v.contentDOM.querySelector(".cm-cf-top .cm-cf-none")?.textContent).toBe("No lines on this side");
    choose(v, 0, "first");
    expect(now(v)).toBe(left);
  }
});

it("typing never breaks a marked line, a side can be edited, and a whole conflict can be typed over", () => {
  const v = make(TWO), mine = TWO.indexOf("mine"), mark = TWO.indexOf("<<<<<<<");
  cut(v, mine - 1, mine); cut(v, mine + 4, mine + 5); type(v, mark + 3, "x"); type(v, mark, "x"); cut(v, 2, mark + 2); cut(v, mine, mine + 8);
  expect(now(v)).toBe(TWO);
  type(v, mine + 4, "\nand more");
  expect(conflictsIn(v.state)?.list[0]?.sides.first).toEqual(["mine", "and more"]);
  type(v, 0, "one\ntwo\n");
  choose(v, 0, "first");
  expect(now(v)).toMatch(/^one\ntwo\ntop\nmine\nand more\nmid\n/);
  v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: "all new" }, userEvent: "input.paste" });
  expect(now(v)).toBe("all new"); expect(conflictsTold(v.state).left).toBe(0);
});

it("finds what comes in later: a file read again, a paste, a mark typed by hand", () => {
  const v = make("a\nb\n");
  v.dispatch(newText(v.state, TWO));
  expect(conflictsTold(v.state).left).toBe(2);
  v.dispatch(newText(v.state, "a\n"));
  expect(conflictsTold(v.state).left).toBe(0);
  for (const c of "<<<<<<<") type(v, v.state.doc.length, c);
  expect(conflictsTold(v.state).stray).toBe(2);
});

it("steps from one to the next and round, with the keyboard on the first button", async () => {
  const v = make(TWO), here = () => document.activeElement?.closest(".cm-cf")?.getAttribute("aria-label")?.slice(0, 15);
  goToConflict(v, 0); await vi.waitFor(() => expect(here()).toBe("Conflict 1 of 2"));
  stepConflict(v, 1); await vi.waitFor(() => expect(here()).toBe("Conflict 2 of 2"));
  stepConflict(v, 1); await vi.waitFor(() => expect(here()).toBe("Conflict 1 of 2"));
  stepConflict(v, -1); await vi.waitFor(() => expect(here()).toBe("Conflict 2 of 2"));
  document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  expect(document.activeElement?.textContent).toBe("Keep incoming");
  document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(document.activeElement).toBe(v.contentDOM);
});

it("the caret and the lines that did not change stay when a file is read again", () => {
  const v = make("one\ntwo\nthree\nfour\nfive");
  v.dispatch({ selection: { anchor: 14 + 2 } }); // in "four"
  v.dispatch(newText(v.state, "zero\none\n2\nthree\nfour\nfive\nsix"));
  expect(now(v)).toBe("zero\none\n2\nthree\nfour\nfive\nsix");
  expect(v.state.doc.lineAt(v.state.selection.main.head)).toMatchObject({ text: "four" });
  v.dispatch({ selection: { anchor: v.state.doc.line(3).to } });
  v.dispatch(newText(v.state, "zero\none\ntwo again\nthree\nfour\nfive\nsix"));
  expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(3);
  for (const [a, b] of [["", "x"], ["x", ""], ["a\nb", "a"], ["a", "a\nb"], ["a\nb\n", "b\n"], ["a\r\nb".replace("\r", ""), "c"], ["a\nb\nc", "a\nc"], ["\n\n", "\n"]] as const) { const w = make(a); w.dispatch(newText(w.state, b)); expect(now(w)).toBe(b); }
});
