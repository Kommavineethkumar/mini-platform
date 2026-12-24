// @vitest-environment happy-dom
// Code help beside what else speaks in the text: the marks of a run (src/run) and the card at a name (src/names).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import type { Problem } from "../../src/problems/list";
import { codeInto } from "../../src/code/docs";
import { type CodeText, codeExtension } from "../../src/code/codeField";
import { fillCodeSlot } from "../../src/code/codeSlot";
import { baseExtensions } from "../../src/cm";
import { namesCardUp, namesIn, showNamesCard } from "../../src/names/namesField";
import { type ProblemsCallbacks, showProblems } from "../../src/problems/problemsField";
import { type RunError, sameMistake } from "../../src/run/model";
import { openRunError, showRun } from "../../src/run/runField";
import { nextStop, putCardsAway, stopsNow } from "../../src/run/stops";
import { goToRunError, type RunMark, runPlace, showRunErrors } from "../../src/runerrors/runErrorsField";

const TEXT = "const n: number = greet();\nn.toFixd(2);\nconst c = 3;\n";
const calls: ProblemsCallbacks = { onShow: () => {}, onFixed: () => {}, onStep: () => {}, onNothing: () => {}, key: "Ctrl+.", buttonsKey: "Alt+Enter", onAsk: () => {} };
const found: Problem[] = [
  { from: 6, to: 7, program: true, grade: "error", words: "This is `string`, but `number` is needed here.", exact: "Type 'string' is not assignable to type 'number'.", name: "typescript 2322" },
  { from: 46, to: 47, program: true, grade: "hint", words: "Nothing uses `c`.", unused: true, name: "typescript 6133" },
];
const error = (id: number, line: number, message: string, col?: number): RunError => ({ id, path: "a.ts", line, kind: "error", message, ...(col ? { col } : {}) });
const ERRORS = [error(0, 1, "Type 'string' is not assignable to type 'number'. (TS2322)", 7), error(1, 2, "expected 1 to be 2", 1)];
let view: EditorView;
const cards = () => [...view.dom.querySelectorAll(".ed-problem")].map((e) => [e.classList.contains("ed-run-says") ? "run" : "code", e.querySelector("p")?.textContent]);
const press = (key: string, more: KeyboardEventInit = {}) => runScopeHandlers(view, new KeyboardEvent("keydown", { key, ...more }), "editor");

beforeEach(() => {
  vi.spyOn(EditorView.prototype, "focus").mockImplementation(() => {});
  view = new EditorView({ doc: TEXT, parent: document.body, extensions: baseExtensions({ onChange: () => {}, onSelection: () => {}, onSave: () => {} } as unknown as Parameters<typeof baseExtensions>[0]) });
});
afterEach(() => { view.destroy(); vi.restoreAllMocks(); });

it("a mistake that the run and Code help both name is shown once, with Code help's words and repairs", () => {
  const run = () => showRun(view, { run: 1, errors: ERRORS }, { onShow: () => {}, onAsk: () => {} });
  run();
  expect(view.dom.querySelectorAll(".cm-run-said").length).toBe(2);
  showProblems(view, found, calls);
  expect([...view.dom.querySelectorAll(".cm-run-said")].map((e) => e.textContent)).toEqual(["n"]);
  expect(stopsNow(view).map((s) => s.from)).toEqual([6, 27]); // in the text's order, a hint is no stop
  openRunError(view, 0); // from the list under the text
  expect(cards()).toEqual([["code", "This is string, but number is needed here."]]);
  stopsNow(view)[1]?.go();
  expect(cards()).toEqual([["run", "expected 1 to be 2"]]);
  // Moved with the text, and one card at a time also on one line.
  view.dispatch({ changes: { from: 0, insert: "// new\n" } });
  expect(stopsNow(view).map((s) => s.from)).toEqual([13, 34]);
  showProblems(view, [{ from: 36, to: 42, program: true, grade: "error", words: "`number` has nothing called `toFixd`.", exact: "x", name: "typescript 2551" }], calls);
  const stops = stopsNow(view);
  expect(stops.map((s) => s.from)).toEqual([13, 34, 36]); // Code help no longer says the first one, so the run's shows again
  stops[1]?.go();
  expect(cards().map(([k]) => k)).toEqual(["run"]);
  stopsNow(view)[2]?.go();
  expect(cards().map(([k]) => k)).toEqual(["code"]);
  openRunError(view, 1);
  expect(cards().map(([k]) => k)).toEqual(["run"]);
  expect(press("Enter", { altKey: true })).toBe(true);
  expect(document.activeElement?.textContent).toBe("Ask the agent to fix");
  showProblems(view, null, calls);
  expect(stopsNow(view).map((s) => s.from)).toEqual([13, 34]);
});

it("the last run in Terminal is a part of the same walk: a mistake that Code help or a run here also names is shown once, one card at a time", () => {
  const mark = (i: number, line: number, words: string, column?: number, more: Partial<RunMark> = {}): RunMark => ({ i, file: "a.ts", line, words, warning: false, ...(column ? { column } : {}), ...more });
  showRunErrors(view, { id: "r", marks: [mark(0, 1, "Type 'string' is not assignable to type 'number'. (TS2322)", 7), mark(1, 2, "expected 1 to be 2", 1), mark(2, 3, "'c' is never used", 7, { warning: true, pass: true })] }, { onGone: () => {}, onShow: () => {} });
  const under = () => [...view.dom.querySelectorAll(".cm-lastrun-mark")].map((e) => e.textContent), last = () => stopsNow(view).map((s) => [s.from, s.last]);
  expect(under()).toEqual(["n", "n", "c"]);
  expect(last()).toEqual([[6, 0], [27, 1]]);
  showProblems(view, found, calls);
  expect(under()).toEqual(["n", "c"]);
  expect(last()).toEqual([[6, undefined], [27, 1]]);
  goToRunError(view, 0); // from its list: Code help's own card, and it is known where the person is
  expect(cards()).toEqual([["code", "This is string, but number is needed here."]]);
  expect(runPlace(view)?.open).toBe(0);
  nextStop(view, stopsNow(view), 1)?.go();
  expect(cards()).toEqual([["code", "expected 1 to be 2"]]);
  expect(nextStop(view, stopsNow(view), 1)).toBeUndefined();
  nextStop(view, stopsNow(view), -1)?.go();
  expect(cards()).toEqual([["code", "This is string, but number is needed here."]]);
  // A run started here says the second one too.
  showRun(view, { run: 1, errors: ERRORS }, { onShow: () => {}, onAsk: () => {} });
  expect(under()).toEqual(["c"]);
  expect(last()).toEqual([[6, undefined], [27, undefined]]);
  goToRunError(view, 1);
  expect(cards()).toEqual([["run", "expected 1 to be 2"]]);
  goToRunError(view, 2);
  expect(cards()).toEqual([["code", "'c' is never used"]]);
  putCardsAway(view);
  expect(cards()).toEqual([]);
});

it("tells the same mistake by its words or its number, and by the exact place only for rustc", () => {
  const p = (exact: string, name: string, grade: Problem["grade"] = "error"): Problem => ({ from: 0, to: 1, program: true, grade, words: exact, name });
  const e = (message: string, path = "a.ts", kind: RunError["kind"] = "error") => ({ kind, message, path });
  expect(sameMistake(e("undefined: foo", "a.go"), p("undefined: foo", "compiler UndeclaredName"), false)).toBe(true);
  expect(sameMistake(e("Type 'A' is not assignable to type 'B'. (TS2322)"), p("Type 'A' is not assignable to type 'B'.\n  More.", "typescript 2322"), false)).toBe(true);
  expect(sameMistake(e("Unexpected any (no-explicit-any)"), p("Type 'A' is not assignable to type 'B'.", "typescript 2322"), true)).toBe(false);
  expect(sameMistake(e("mismatched types", "a.rs"), p("expected i32, found &str", "rust-analyzer E0308"), true)).toBe(true);
  expect(sameMistake(e("mismatched types", "a.rs"), p("expected i32, found &str", "rust-analyzer E0308"), false)).toBe(false);
  expect(sameMistake(e("undefined: foo", "a.go", "warning"), p("undefined: foo", "compiler"), true)).toBe(false);
  expect(sameMistake(e("There is a comma too many"), { from: 0, to: 1, words: "There is a comma too many" }, true)).toBe(false);
});

it("one card at a name: F1 takes the place of the names card, and a names card that of F1", async () => {
  const hover = vi.fn(async () => ({ hover: { parts: [{ kind: "text" as const, text: "a number" }] }, from: 27, to: 28 }));
  const ask = { hover, suggests: () => false, signs: () => ({ complete: [], signature: [] }), file: () => "a.ts", say: () => {}, onLink: () => {} } as unknown as CodeText;
  fillCodeSlot(view, codeExtension(ask));
  namesIn(view, { held: () => false, onGo: () => {}, onPeek: () => {}, onPutAway: () => {} });
  const card = () => { const el = document.createElement("div"); el.className = "ed-name-card"; return el; };
  const up = () => [!!view.dom.querySelector(".ed-code-hover"), namesCardUp(view)];
  view.dispatch({ selection: { anchor: 27 } });
  showNamesCard(view, { pos: 27, end: 28, dom: card });
  expect(up()).toEqual([false, true]);
  press("F1");
  await vi.waitFor(() => expect(up()).toEqual([true, false]));
  showNamesCard(view, { pos: 27, end: 28, dom: card });
  expect(up()).toEqual([false, true]);
});

it("colours what a program says in Python and Go too", async () => {
  for (const [lang, code] of [["python", "def total(xs: list[int]) -> int"], ["go", "func Total(xs []int) int"], ["typescriptreact", "const a: string"]] as const) {
    const el = document.createElement("pre");
    codeInto(el, code, lang);
    await vi.waitFor(() => expect(el.querySelectorAll("span").length).toBeGreaterThan(0), { timeout: 5000 });
    expect(el.textContent).toBe(code);
  }
});
