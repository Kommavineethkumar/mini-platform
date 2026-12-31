// CodeMirror 6 setup: Mini colours through CSS variables (so light/dark follow the `dark` class without reconfiguring).
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, HighlightStyle, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { gotoLine, highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension, Prec, type Text } from "@codemirror/state";
import { crosshairCursor, drawSelection, dropCursor, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, rectangularSelection, tooltips, ViewPlugin } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { changesSlot } from "./changes/changesField";
import { codeSlot } from "./code/codeSlot";
import { conflictsSlot } from "./conflicts/slot";
import { guidesSlot } from "./guides/slot";
import { type IndentCallbacks, indentCompartment, indentExtension, indentListener } from "./indent/indentField";
import { editKeys } from "./keys/editKeys";
import { findBar } from "./findNear";
import { lookInAllFiles, matchCount } from "./matchCount";
import { namesSlot } from "./names/namesField";
import { orderMark } from "./orderMark";
import { placeLitExtension } from "./placeLitField";
import { problemsSlot } from "./problems/problemsField";
import { runErrorsSlot } from "./runerrors/runErrorsField";
import { siteErrorsSlot } from "./site/siteField";
import { rewindGhostExtension } from "./rewindGhostField";
import { saySlot } from "./sayedit/slot";
import { type TextMark, toggleMark } from "./textMarks";
import { runMarksSlot } from "./run/marksSlot";
import { runSlot } from "./run/runField";
import { valuesSlot } from "./seevalue/slot";
import { writingSlot } from "./writing/slot";
import { colourSlot } from "./colours/slot";
import { waySlot } from "./wayfinding/slot";

export const langCompartment = new Compartment();
/** "Wrap long lines" (the Editor's `wrapLines` setting): reconfigured in place when the setting changes. */
export const wrapCompartment = new Compartment();
export const wrapExtension = (on: boolean): Extension => (on ? EditorView.lineWrapping : []);

/** Google Sans Code from @mini/kit's tokens, so the editor matches every other monospaced surface. */
const mono = "var(--code-font, var(--mono))";

const theme = EditorView.theme({
  "&": { height: "100%", color: "var(--code-ink, var(--ink))", backgroundColor: "var(--ed-surface, var(--ground))", fontSize: "calc(var(--code-size, 12.5px) * var(--text-scale))" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: mono, lineHeight: "var(--code-lines, 1.7)", overflow: "auto" },
  ".cm-content": { caretColor: "var(--ink)", // Room under the last line, so it can be scrolled clear of the bar that comes up over the corner for a selection.
    padding: "8px 0 calc(56px * var(--text-scale))" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--ink)" },
  ".cm-gutters": { backgroundColor: "transparent", color: "var(--faint)", border: "none" },
  // Code scrolled sideways goes under the numbers; they had no ground of their own, so the two were drawn over each other.
  ".cm-side-scrolled > .cm-gutters": { backgroundColor: "var(--ed-surface, var(--cover))", boxShadow: "var(--bw) 0 0 var(--hair)" },
  // Wrapped words stop short of the scrollbar.
  ".cm-lineWrapping .cm-line": { paddingRight: "var(--sp-4)" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 var(--sp-1) 0 var(--sp-25)", minWidth: "36px" },
  ".cm-activeLine": { backgroundColor: "var(--hover)" },
  // The band of the current line runs on under its number.
  ".cm-activeLineGutter": { backgroundColor: "var(--hover)", color: "var(--ink)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, .cm-content ::selection": { backgroundColor: "color-mix(in srgb, var(--accent) 22%, transparent) !important" },
  ".cm-selectionMatch": { backgroundColor: "var(--fill2)" },
  ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": { backgroundColor: "var(--fill2)", outline: "1px solid var(--hair2)" },
  ".cm-foldPlaceholder": { backgroundColor: "var(--fill2)", border: "none", color: "var(--muted)" },
  // Over the text and no higher: CodeMirror's own 300 drew the find bar and Go to line over Mini's dialogs.
  ".cm-panels": { zIndex: "1", backgroundColor: "var(--wash)", color: "var(--ink)", fontFamily: "inherit" }, /* style-ok: inside the text's own pane, over its first line */
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--hair)" },
  ".cm-panels.cm-panels-bottom": { borderTop: "1px solid var(--hair)" },
  ".cm-panel.cm-search": { padding: "var(--sp-2) var(--sp-10) var(--sp-2) var(--sp-25)", fontSize: "var(--fs-sm)", display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-15)" },
  // CodeMirror gives each control a margin of its own on top of the gap, which spread the two rows apart.
  ".cm-panel.cm-search input, .cm-panel.cm-search button, .cm-panel.cm-search label": { margin: "0" },
  ".cm-panel.cm-search > .cm-textfield": { flex: "0 1 190px", minWidth: "0" },
  ".cm-textfield": { minHeight: "26px", boxSizing: "border-box", border: "0", borderRadius: "var(--r-sm)", background: "var(--field)", boxShadow: "var(--pill-shadow)", color: "var(--ink)", padding: "0 var(--sp-2)", fontSize: "var(--fs-sm)", margin: "0" },
  ".cm-textfield:focus": { outline: "2px solid var(--focus-ring)", outlineOffset: "0" },
  ".cm-button": { minHeight: "26px", border: "0", borderRadius: "var(--c-btn-r, var(--r-sm))", background: "var(--pill) !important", backgroundImage: "none !important", boxShadow: "var(--pill-shadow)", color: "var(--ink)", padding: "0 var(--sp-25)", fontSize: "var(--fs-sm)", margin: "0" },
  ".cm-button:hover": { boxShadow: "var(--hover-shadow)" },
  // The replace field and its two buttons wrap onto a row of their own, so a field is never split from its buttons.
  ".cm-panel.cm-search:has([name=replace])::after": { content: '""', flexBasis: "100%", height: "0", order: "1" },
  ".cm-panel.cm-search [name=replace], .cm-panel.cm-search [name=replace] ~ .cm-button": { order: "2" },
  ".cm-panel.cm-search label": { marginRight: "var(--sp-1)", display: "inline-flex", alignItems: "center", gap: "var(--sp-1)", fontSize: "var(--fs-sm)", color: "var(--muted)" },
  ".cm-panel.cm-search .cm-button + label": { marginLeft: "var(--sp-1)" },
  ".cm-panel.cm-search .cm-match-count": { minWidth: "7ch", padding: "0 var(--sp-05)", color: "var(--muted)", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" },
  // Level with the first row, and big enough to press.
  ".cm-panel.cm-search [name=close], .cm-panel.cm-dialog .cm-dialog-close": { width: "var(--hit-sm)", height: "var(--hit-sm)", lineHeight: "1", borderRadius: "var(--c-btn-r, var(--r-sm))", color: "var(--muted)", fontSize: "var(--fs-lg)", background: "transparent", border: "0" },
  ".cm-panel.cm-search [name=close]": { top: "calc(var(--sp-2) + 1px)", right: "var(--sp-2)" },
  ".cm-panel.cm-search [name=close]:hover, .cm-panel.cm-dialog .cm-dialog-close:hover": { background: "var(--fill2)", color: "var(--ink)" },
  // Go to line is a CodeMirror dialog: the same padding, type size and close button as the find bar.
  ".cm-panel.cm-dialog": { padding: "var(--sp-2) var(--sp-8) var(--sp-2) var(--sp-25)", fontSize: "var(--fs-sm)" },
  ".cm-panel.cm-dialog form": { display: "flex", alignItems: "center", gap: "var(--sp-15)" },
  ".cm-panel.cm-dialog label": { display: "inline-flex", alignItems: "center", gap: "var(--sp-15)", fontSize: "var(--fs-sm)", color: "var(--muted)", whiteSpace: "nowrap" },
  // Room for a line number. As wide as it liked, it pushed Go under the close button in a narrow window.
  ".cm-panel.cm-dialog .cm-textfield": { width: "12ch", minWidth: "0" },
  ".cm-panel.cm-dialog .of": { fontVariantNumeric: "tabular-nums" },
  ".cm-panel.cm-dialog .cm-dialog-close": { top: "50%", right: "var(--sp-2)", transform: "translateY(-50%)" },
  // Found text is marked in the notice yellow: orange means the AI is acting. The current one is solid, so the blue of the
  // selection under it does not turn it grey.
  ".cm-searchMatch": { backgroundColor: "var(--warn-wash)", outline: "1px solid color-mix(in srgb, var(--warn) 40%, transparent)" },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "color-mix(in srgb, var(--warn) 45%, var(--ground-solid))", outlineColor: "var(--warn)" },
  ".cm-tooltip": { backgroundColor: "var(--pop)", color: "var(--ink)", border: "none", borderRadius: "10px", boxShadow: "var(--pop-shadow)", overflow: "hidden" },
  // The list has a panel of its own beside it for what the chosen one is.
  ".cm-tooltip.cm-tooltip-autocomplete": { overflow: "visible" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: mono, fontSize: "calc(12.5px * var(--text-scale))", padding: "var(--sp-1)" },
  // Named like CodeMirror's own rule for these rows, or that one (tighter, square) wins.
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": { padding: "var(--sp-05) var(--sp-2)", lineHeight: "1.55", borderRadius: "var(--r-sm)" },
  ".cm-completionMatchedText": { textDecoration: "none", fontWeight: "var(--fw-semibold)" },
  ".cm-tooltip-autocomplete ul li[aria-selected]": { backgroundColor: "var(--sel)", color: "var(--ink)" },
  ".cm-completionDetail": { color: "var(--muted)" },
});

export const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword], color: "var(--code-word, var(--agent-ink))" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], color: "var(--code-name, var(--link))" },
  { tag: [t.string, t.special(t.string), t.regexp], color: "var(--code-text, var(--ok-ink))" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--code-value, var(--private))" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "var(--code-note, var(--faint))", fontStyle: "italic" },
  { tag: [t.typeName, t.className, t.namespace, t.macroName], color: "var(--code-type, var(--progress-ink))" },
  { tag: [t.propertyName, t.attributeName], color: "var(--code-ink, var(--ink))" },
  { tag: [t.tagName], color: "var(--code-word, var(--agent-ink))" },
  { tag: [t.heading], color: "var(--code-ink, var(--ink))", fontWeight: "650" },
  { tag: [t.emphasis], fontStyle: "italic" },
  { tag: [t.strong], fontWeight: "650" },
  { tag: [t.link, t.url], color: "var(--code-name, var(--link))", textDecoration: "underline" },
  { tag: [t.invalid], color: "var(--danger-ink)" },
  { tag: [t.punctuation, t.separator, t.bracket, t.operator], color: "var(--code-sign, var(--muted))" },
]);

export interface EditorCallbacks extends IndentCallbacks {
  /** Toggle comment was pressed in a language that has none. */
  onNoComment?(): void;
  /** The find bar found nothing in this file: the same words in all of them. */
  onFindAll?(text: string, pattern?: { caseSensitive: boolean }): void;
  onChange(view: EditorView): void;
  /** Living seams: the document changed in the view, `edits` (in order) turning `from` into `to`. Called before `onChange`. */
  onEdits?(view: EditorView, edits: { at: number; removed: number; inserted: number }[], from: Text, to: Text): void;
  onSelection(view: EditorView): void;
  /** What the code area is called for a screen reader ("Contents of notes.md"); asked again at every change, so a renamed file reads right. */
  label?(): string;
  onSave(): void;
  onQuickOpen(): void;
  /** Tab was switched between leaving the code (`leaves`) and indenting, from the keyboard. */
  onTabOut?(leaves: boolean): void;
  /** Format document (Alt+Shift+F). */
  onFormat?(): void;
  /** The caret was put on another line by a jump (Go to line, a part, a problem), not by the arrows, the mouse or an edit. */
  onJump?(from: { line: number; column: number; text: string }): void;
  /** Whether the file takes Markdown's marks (Mod+B, Mod+I); elsewhere the keys do what they did. */
  marks?(): boolean;
}

/**
 * Put `text` in place of the whole document as one undo step of its own (Format document): one Undo brings back exactly
 * what was there, and it never joins the typing before or after it. Only the part that differs is replaced, so the
 * cursor and the scroll position stay where they can.
 */
export function replaceDocOnce(view: EditorView, text: string): void {
  const old = view.state.doc.toString();
  const max = Math.min(old.length, text.length);
  let head = 0;
  while (head < max && old.charCodeAt(head) === text.charCodeAt(head)) head++;
  let tail = 0;
  while (tail < max - head && old.charCodeAt(old.length - 1 - tail) === text.charCodeAt(text.length - 1 - tail)) tail++;
  if (head === old.length && head === text.length) return;
  view.dispatch({ changes: { from: head, to: old.length - tail, insert: text.slice(head, text.length - tail) }, annotations: isolateHistory.of("full"), userEvent: "format" });
}

/** CodeMirror's find and go-to-line panels speak in lower case; these give their labels the sentence case the rest of Mini uses. */
const searchPhrases = EditorState.phrases.of({
  Find: "Find", Replace: "Replace", next: "Next", previous: "Previous", all: "All", "match case": "Match case",
  regexp: "Regex", "by word": "Whole word", replace: "Replace", "replace all": "Replace all", close: "Close",
  "Go to line": "Go to line", go: "Go",
});

/** Go to line, with how many lines there are said beside the number. */
export function goToLine(view: EditorView): boolean {
  const done = gotoLine(view), field = view.dom.querySelector(".cm-goto-line input");
  if (field && !field.parentElement?.querySelector(".of")) {
    const of = document.createElement("span");
    of.className = "of";
    of.textContent = `of ${view.state.doc.lines.toLocaleString()}`;
    field.after(of);
  }
  return done;
}

/** The views where Tab leaves the code (`toggleTabOut`) instead of indenting. */
const tabOut = new WeakSet<EditorView>();
export const tabLeaves = (view: EditorView): boolean => tabOut.has(view);
/** Switch Tab between indenting and leaving the code. Escape and then Tab leaves it once either way (CodeMirror's own rule). */
export function toggleTabOut(view: EditorView): boolean {
  const on = !tabOut.has(view);
  if (on) tabOut.add(view); else tabOut.delete(view);
  view.setTabFocusMode(on);
  return on;
}

/**
 * A text that is only read, beside the one being edited (Labs, twofiles/): the same look, find and go-to-line, and no edits.
 * It takes the focus, so it scrolls, selects and copies from the keyboard.
 */
export function readExtensions(label: string, opts: { wrap?: boolean; indent?: Extension } = {}): Extension[] {
  return [
    lineNumbers(), highlightSpecialChars(), foldGutter({ markerDOM: foldMarker }), drawSelection(), EditorState.allowMultipleSelections.of(true),
    syntaxHighlighting(highlight), highlightSelectionMatches(), findBar, searchPhrases, matchCount, opts.indent ?? EditorState.tabSize.of(2), theme,
    EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.contentAttributes.of({ tabindex: "0", "aria-label": label, "aria-readonly": "true" }),
    langCompartment.of([]), wrapCompartment.of(wrapExtension(!!opts.wrap)),
    Prec.highest(keymap.of([{ key: "Mod-g", run: goToLine, preventDefault: true }])),
    keymap.of([...defaultKeymap, ...searchKeymap, ...foldKeymap]),
  ];
}

/** The fold arrow, drawn as the kit's chevron: the font's own ▾ and ▸ came out small and soft at 1x. */
function foldMarker(open: boolean): HTMLElement {
  const el = document.createElement("span");
  el.className = `cm-fold-arrow${open ? "" : " folded"}`;
  el.title = open ? "Fold these lines" : "Show the folded lines";
  el.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${open ? "m6 9 6 6 6-6" : "m9 6 6 6-6 6"}"/></svg>`;
  return el;
}

/** Marks the editor while its code is scrolled sideways (the numbers then get a ground and an edge, in the theme above). */
const sideScrolled = ViewPlugin.define((view) => {
  const look = () => { view.scrollDOM.classList.toggle("cm-side-scrolled", view.scrollDOM.scrollLeft > 0); };
  view.scrollDOM.addEventListener("scroll", look, { passive: true });
  return { destroy: () => { view.scrollDOM.removeEventListener("scroll", look); } };
});

const mark = (cb: EditorCallbacks, which: TextMark) => (view: EditorView): boolean => { if (!cb.marks?.()) return false; toggleMark(which)(view); return true; };

/** Cards keep a little off the pane's edges. */
const EDGE = 8;
const roomForCards = (view: EditorView) => { const { clientWidth, clientHeight } = view.dom.ownerDocument.documentElement; return { top: 0, left: EDGE, right: clientWidth - EDGE, bottom: clientHeight - EDGE }; };

/** Everything except the language (a Compartment filled in once the language pack has loaded). `wrap`: wrap long lines. `indent`: how this file is indented (indent/). */
export function baseExtensions(cb: EditorCallbacks, opts: { wrap?: boolean; indent?: Extension } = {}): Extension[] {
  return [
    waySlot.of([]), // first, so a bookmark stands before the line's number
    lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), history(), foldGutter({ markerDOM: foldMarker }), drawSelection(), dropCursor(),
    EditorState.allowMultipleSelections.of(true), indentOnInput(), syntaxHighlighting(highlight), bracketMatching(), closeBrackets(), autocompletion(),
    rectangularSelection(), crosshairCursor(), highlightActiveLine(), highlightSelectionMatches(), findBar, searchPhrases, matchCount, cb.onFindAll ? lookInAllFiles.of((text, pattern) => cb.onFindAll?.(text, pattern)) : [],
    indentCompartment.of(opts.indent ?? indentExtension({ indent: { tabs: false, size: 2 }, lang: null })),
    theme, sideScrolled, tooltips({ tooltipSpace: roomForCards }),
    EditorView.contentAttributes.of(() => ({ "aria-label": cb.label?.() || "File contents", "aria-description": "Tab indents. Press Escape, then Tab, to leave the code." })),
    orderMark,
    placeLitExtension,
    rewindGhostExtension,
    changesSlot.of([]),
    problemsSlot.of([]),
    codeSlot.of([]),
    runErrorsSlot.of([]),
    siteErrorsSlot.of([]),
    guidesSlot.of([]),
    conflictsSlot.of([]),
    runSlot.of([]),
    runMarksSlot.of([]),
    namesSlot.of([]),
    saySlot.of([]),
    valuesSlot.of([]),
    writingSlot.of([]),
    colourSlot.of([]),
    langCompartment.of([]),
    wrapCompartment.of(wrapExtension(!!opts.wrap)),
    Prec.highest(keymap.of([
      { key: "Mod-s", run: () => { cb.onSave(); return true; }, preventDefault: true },
      { key: "Mod-p", run: () => { cb.onQuickOpen(); return true; }, preventDefault: true },
      { key: "Mod-g", run: goToLine, preventDefault: true },
      { key: "Ctrl-m", mac: "Shift-Alt-m", run: (v) => { cb.onTabOut?.(toggleTabOut(v)); return true; }, preventDefault: true },
      { key: "Shift-Alt-f", run: () => { if (!cb.onFormat) return false; cb.onFormat(); return true; }, preventDefault: true },
      { key: "Mod-b", run: mark(cb, "bold") },
      { key: "Mod-i", run: mark(cb, "italic") },
    ])),
    keymap.of([...editKeys(cb), ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, indentWithTab]),
    EditorView.updateListener.of((u) => {
      if (u.docChanged && cb.onEdits) {
        const edits: { at: number; removed: number; inserted: number }[] = [];
        // `fromB`: where the change starts once the earlier changes of this step are made, so the edits apply in order.
        u.changes.iterChanges((fromA, toA, fromB, toB) => { edits.push({ at: fromB, removed: toA - fromA, inserted: toB - fromB }); });
        cb.onEdits(u.view, edits, u.startState.doc, u.state.doc);
      }
      if (u.docChanged) cb.onChange(u.view);
      if (cb.onJump && u.selectionSet && !u.docChanged && u.transactions.some((tr) => tr.selection && !tr.isUserEvent("select"))) {
        const at = u.startState.selection.main.head, line = u.startState.doc.lineAt(at);
        if (line.number !== u.state.doc.lineAt(u.state.selection.main.head).number) cb.onJump({ line: line.number, column: at - line.from + 1, text: line.text.trim() });
      }
      if (u.selectionSet || u.docChanged) cb.onSelection(u.view);
    }),
    indentListener(cb),
  ];
}
