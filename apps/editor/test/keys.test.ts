// @vitest-environment happy-dom
// Every key in "Keyboard shortcuts" does what the list says, through CodeMirror's own key handling, on a Mac and elsewhere.
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { forceParsing } from "@codemirror/language";
import { EditorSelection, EditorState } from "@codemirror/state";
import { undo } from "@codemirror/commands";
import { afterEach, expect, it, vi } from "vitest";
import { shellKeyOf } from "@mini/types/shellKeys";
import { baseExtensions, langCompartment } from "../src/cm";
import { indentExtension } from "../src/indent/indentField";
import { EDIT_KEYS } from "../src/keys/list";
import { runEdit } from "../src/keys/run";
import { loadColours } from "../src/langs/load";
import type { Lang } from "../src/paths";

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));
const views: EditorView[] = [];
const calls = { onChange: vi.fn(), onSelection: vi.fn(), onSave: vi.fn(), onQuickOpen: vi.fn(), onNoComment: vi.fn(), onTabOut: vi.fn(), onFilled: vi.fn(), onTurned: vi.fn() };
afterEach(() => { for (const v of views.splice(0)) v.destroy(); document.body.innerHTML = ""; for (const f of Object.values(calls)) f.mockClear(); });

const make = async (doc: string, lang: Lang = "javascript", at = 0, tabs = false, size = 2): Promise<EditorView> => {
  const v = new EditorView({ parent: document.body, state: EditorState.create({ doc, selection: { anchor: at }, extensions: baseExtensions(calls, { indent: indentExtension({ indent: { tabs, size }, lang }) }) }) });
  v.dispatch({ effects: langCompartment.reconfigure((await loadColours(lang)) ?? []) });
  views.push(v);
  return v;
};
const CODES: Record<string, [key: string, code: number]> = { Up: ["ArrowUp", 38], Down: ["ArrowDown", 40], Tab: ["Tab", 9], Enter: ["Enter", 13], Esc: ["Escape", 27], F2: ["F2", 113], "/": ["/", 191], "\\": ["|", 220], "[": ["{", 219], "]": ["}", 221] };
/** A chord as a keyboard sends it here (not a Mac: `Mod` is Ctrl). */
const press = (v: EditorView, chord: string): { taken: boolean; event: KeyboardEvent } => {
  const parts = chord.split("+"), k = parts[parts.length - 1] ?? "", shift = parts.includes("Shift"), [key, keyCode] = CODES[k] ?? [shift ? k : k.toLowerCase(), k.charCodeAt(0)];
  const event = new KeyboardEvent("keydown", { key, keyCode, shiftKey: shift, altKey: parts.includes("Alt"), ctrlKey: parts.includes("Mod") || parts.includes("Ctrl"), bubbles: true, cancelable: true });
  return { taken: runScopeHandlers(v, event, "editor"), event };
};
const DOC = "one two\n  two(three)\none two\n";

it("moves, copies, deletes and adds lines", async () => {
  const v = await make(DOC, "javascript", 2);
  const now = () => v.state.doc.toString();
  const back = () => v.dispatch({ selection: { anchor: 2 } });
  press(v, "Alt+Down"); expect(now()).toBe("  two(three)\none two\none two\n");
  press(v, "Alt+Up"); expect(now()).toBe(DOC);
  press(v, "Shift+Alt+Down"); expect(now()).toBe(`one two\n${DOC}`);
  press(v, "Mod+Shift+K"); expect(now()).toBe(DOC);
  back(); press(v, "Shift+Alt+Up"); expect(now()).toBe(`one two\n${DOC}`);
  undo(v); expect(now()).toBe(DOC);
  back();
  press(v, "Mod+Enter"); expect(now()).toBe("one two\n\n  two(three)\none two\n");
  expect(v.state.selection.main.head).toBe(8);
});

it("a comment goes on and off, says so where there is none, and leaves the key alone in plain text", async () => {
  const py = await make("def f():\n    pass\n", "python", 12);
  press(py, "Mod+/"); expect(py.state.doc.toString()).toBe("def f():\n    # pass\n");
  press(py, "Mod+/"); expect(py.state.doc.toString()).toBe("def f():\n    pass\n");
  const json = await make('{ "a": 1 }', "json");
  expect(press(json, "Mod+/").taken).toBe(true);
  expect(calls.onNoComment).toHaveBeenCalledOnce();
  const plain = await make("hello", null), pressed = press(plain, "Mod+/");
  expect(pressed.taken).toBe(false);
  expect(shellKeyOf(pressed.event, false)).toBe("Mod+/"); // and Mini's own list opens
});

it("selects the next one, every one, and types in several lines", async () => {
  const v = await make(DOC, "javascript", 1);
  press(v, "Mod+D"); expect(v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to)).toBe("one");
  press(v, "Mod+D"); expect(v.state.selection.ranges.length).toBe(2);
  press(v, "Esc"); expect(v.state.selection.ranges.length).toBe(1);
  v.dispatch({ selection: { anchor: 5 } }); // in "two", nothing selected
  press(v, "Mod+F2");
  expect(v.state.selection.ranges.map((r) => v.state.sliceDoc(r.from, r.to))).toEqual(["two", "two", "two"]);
  expect(v.state.selection.main.from).toBe(4);
  v.dispatch(v.state.replaceSelection("2")); expect(v.state.doc.toString()).toBe("one 2\n  2(three)\none 2\n");
  const many = await make("a ".repeat(1_500), "javascript", 0);
  press(many, "Mod+F2"); expect(many.state.selection.ranges.length).toBe(1); // more than the editor can hold: none, not some
});

it("goes to the matching bracket", async () => {
  const v = await make("f(a, b)", "javascript", 1);
  press(v, "Mod+Shift+\\"); expect(v.state.selection.main.head).toBe(7);
});

it("no key in the list is one that only Mini's window would get", async () => {
  const text = "x\nf({\n  a\n})\nx\nx\n", v = await make(text, "javascript", 4), own = new Set(["Mod+Shift+F", "Mod+Alt+Up", "Mod+Alt+Down", "Alt+Left", "Alt+Right"]);
  for (const a of EDIT_KEYS) for (const chord of a.keys.split(" ")) if (!own.has(chord) && chord !== "Esc") {
    if (!chord.endsWith("]") && a.name !== "Redo") v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text }, selection: { anchor: 4 } });
    expect(press(v, chord).taken, `${a.name}: ${chord}`).toBe(true);
  }
});

it("Tab and Enter write the file's own indentation", async () => {
  const go = await make("func f() {\n", "go", 11, true, 4);
  press(go, "Tab"); expect(go.state.doc.toString()).toBe("func f() {\n\t");
  const py = await make("def f():", "python", 8, false, 4);
  press(py, "Enter"); expect(py.state.doc.toString()).toBe("def f():\n    ");
});

it("an action does what its key does, picked by name instead", async () => {
  const text = "one\none two\n  three(one)\n";
  for (const a of EDIT_KEYS) {
    // Find opens a panel whose field takes the text's own; Undo and Redo need something done first.
    if (["edit.find", "edit.undo", "edit.redo"].includes(a.id)) continue;
    const byKey = await make(text, "javascript", 12), byName = await make(text, "javascript", 12), chord = a.keys.split(" ")[0]!;
    for (const v of [byKey, byName]) forceParsing(v, text.length, 5000); // how deep a new line stands is read from the parsed text
    if (a.id === "edit.one") for (const v of [byKey, byName]) v.dispatch({ selection: EditorSelection.create([EditorSelection.range(0, 3), EditorSelection.range(4, 7)]) });
    if (a.id === "edit.out") for (const v of [byKey, byName]) v.dispatch({ selection: { anchor: 18 } });
    press(byKey, chord); runEdit(byName, a.id);
    const now = (v: EditorView) => ({ doc: v.state.doc.toString(), at: v.state.selection.toJSON() });
    expect(now(byName), a.name).toEqual(now(byKey));
  }
  const v = await make(text, "javascript", 0);
  v.dispatch({ changes: { from: 0, insert: "x" }, userEvent: "input" });
  expect(runEdit(v, "edit.undo")).toBe(true); expect(v.state.doc.toString()).toBe(text);
  expect(runEdit(v, "edit.redo")).toBe(true); expect(v.state.doc.toString()).toBe(`x${text}`);
  expect(runEdit(v, "edit.nothing")).toBe(false);
});
