// CodeMirror 6 setup: Mini colours through CSS variables (so light/dark follow the `dark` class without reconfiguring).
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, HighlightStyle, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { gotoLine, highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension, Prec, type Text } from "@codemirror/state";
import { crosshairCursor, drawSelection, dropCursor, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, rectangularSelection } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { placeLitExtension } from "./placeLitField";
import { rewindGhostExtension } from "./rewindGhostField";

export const langCompartment = new Compartment();
/** "Wrap long lines" (the Editor's `wrapLines` setting): reconfigured in place when the setting changes. */
export const wrapCompartment = new Compartment();
export const wrapExtension = (on: boolean): Extension => (on ? EditorView.lineWrapping : []);

/** Google Sans Code from @mini/kit's tokens, so the editor matches every other monospaced surface. */
const mono = "var(--mono)";

const theme = EditorView.theme({
  "&": { height: "100%", color: "var(--ink)", backgroundColor: "var(--ed-surface, var(--ground))", fontSize: "12.5px" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: mono, lineHeight: "1.7", overflow: "auto" },
  ".cm-content": { caretColor: "var(--ink)", padding: "8px 0" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--ink)" },
  ".cm-gutters": { backgroundColor: "transparent", color: "var(--faint)", border: "none", paddingLeft: "6px" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 10px 0 4px", minWidth: "30px" },
  ".cm-activeLine": { backgroundColor: "var(--hover)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--ink)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, .cm-content ::selection": { backgroundColor: "color-mix(in srgb, var(--accent) 22%, transparent) !important" },
  ".cm-selectionMatch": { backgroundColor: "var(--agent-wash)" },
  ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": { backgroundColor: "var(--fill2)", outline: "1px solid var(--hair2)" },
  ".cm-foldPlaceholder": { backgroundColor: "var(--fill2)", border: "none", color: "var(--muted)" },
  ".cm-panels": { backgroundColor: "var(--wash)", color: "var(--ink)", fontFamily: "inherit" },
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--hair)" },
  ".cm-panels.cm-panels-bottom": { borderTop: "1px solid var(--hair)" },
  ".cm-panel.cm-search": { padding: "8px 10px", fontSize: "12px", display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px" },
  ".cm-textfield": { height: "26px", boxSizing: "border-box", border: "0", borderRadius: "7px", background: "var(--field)", boxShadow: "var(--pill-shadow)", color: "var(--ink)", padding: "0 8px", fontSize: "12px", margin: "0" },
  ".cm-textfield:focus": { outline: "none", boxShadow: "0 0 0 2px var(--progress)" },
  ".cm-button": { height: "26px", border: "0", borderRadius: "7px", background: "var(--pill) !important", backgroundImage: "none !important", boxShadow: "var(--pill-shadow)", color: "var(--ink)", padding: "0 10px", fontSize: "12px", margin: "0" },
  // The replace field and its two buttons wrap onto a row of their own, so a field is never split from its buttons.
  ".cm-panel.cm-search:has([name=replace])::after": { content: '""', flexBasis: "100%", height: "0", order: "1" },
  ".cm-panel.cm-search [name=replace], .cm-panel.cm-search [name=replace] ~ .cm-button": { order: "2" },
  ".cm-panel.cm-search label": { display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "11.5px", color: "var(--muted)" },
  ".cm-panel.cm-search [name=close]": { color: "var(--muted)", fontSize: "16px", top: "6px", right: "8px", background: "transparent", border: "0" },
  // Go to line is a CodeMirror dialog: the same padding, type size and close button as the find bar.
  ".cm-panel.cm-dialog": { padding: "var(--sp-2) var(--sp-8) var(--sp-2) var(--sp-25)", fontSize: "var(--fs-sm)" },
  ".cm-panel.cm-dialog form": { display: "flex", alignItems: "center", gap: "var(--sp-15)" },
  ".cm-panel.cm-dialog label": { display: "inline-flex", alignItems: "center", gap: "var(--sp-15)", fontSize: "var(--fs-sm)", color: "var(--muted)" },
  ".cm-panel.cm-dialog .cm-dialog-close": { color: "var(--muted)", fontSize: "var(--fs-lg)", top: "50%", right: "var(--sp-2)", transform: "translateY(-50%)" },
  ".cm-searchMatch": { backgroundColor: "var(--agent-wash)", outline: "1px solid var(--agent-line)" },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "rgba(219,102,15,.28)" },
  ".cm-tooltip": { backgroundColor: "var(--pop)", color: "var(--ink)", border: "none", borderRadius: "10px", boxShadow: "var(--pop-shadow)", overflow: "hidden" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: mono, fontSize: "12.5px", padding: "4px" },
  ".cm-tooltip-autocomplete ul li": { padding: "3px 8px", borderRadius: "6px" },
  ".cm-tooltip-autocomplete ul li[aria-selected]": { backgroundColor: "var(--sel)", color: "var(--ink)" },
  ".cm-completionDetail": { color: "var(--muted)" },
});

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword], color: "var(--agent-ink)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], color: "var(--link)" },
  { tag: [t.string, t.special(t.string), t.regexp], color: "var(--ok-ink)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--private)" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "var(--faint)", fontStyle: "italic" },
  { tag: [t.typeName, t.className, t.namespace, t.macroName], color: "var(--progress-ink)" },
  { tag: [t.propertyName, t.attributeName], color: "var(--ink)" },
  { tag: [t.tagName], color: "var(--agent-ink)" },
  { tag: [t.heading], color: "var(--ink)", fontWeight: "650" },
  { tag: [t.emphasis], fontStyle: "italic" },
  { tag: [t.strong], fontWeight: "650" },
  { tag: [t.link, t.url], color: "var(--link)", textDecoration: "underline" },
  { tag: [t.invalid], color: "var(--danger-ink)" },
  { tag: [t.punctuation, t.separator, t.bracket, t.operator], color: "var(--muted)" },
]);

export interface EditorCallbacks {
  onChange(view: EditorView): void;
  /** Living seams: the document changed in the view, `edits` (in order) turning `from` into `to`. Called before `onChange`. */
  onEdits?(view: EditorView, edits: { at: number; removed: number; inserted: number }[], from: Text, to: Text): void;
  onSelection(view: EditorView): void;
  onSave(): void;
  onQuickOpen(): void;
  /** Tab was switched between leaving the code (`leaves`) and indenting, from the keyboard. */
  onTabOut?(leaves: boolean): void;
  /** Format document (Alt+Shift+F). */
  onFormat?(): void;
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

/** Everything except the language (a Compartment filled in once the language pack has loaded). `wrap`: wrap long lines. */
export function baseExtensions(cb: EditorCallbacks, opts: { wrap?: boolean } = {}): Extension[] {
  return [
    lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), history(), foldGutter({ openText: "▾", closedText: "▸" }), drawSelection(), dropCursor(),
    EditorState.allowMultipleSelections.of(true), indentOnInput(), syntaxHighlighting(highlight), bracketMatching(), closeBrackets(), autocompletion(),
    rectangularSelection(), crosshairCursor(), highlightActiveLine(), highlightSelectionMatches(), search({ top: true }), searchPhrases,
    EditorState.tabSize.of(2),
    theme,
    EditorView.contentAttributes.of({ "aria-description": "Tab indents. Press Escape, then Tab, to leave the code." }),
    placeLitExtension,
    rewindGhostExtension,
    langCompartment.of([]),
    wrapCompartment.of(wrapExtension(!!opts.wrap)),
    Prec.highest(keymap.of([
      { key: "Mod-s", run: () => { cb.onSave(); return true; }, preventDefault: true },
      { key: "Mod-p", run: () => { cb.onQuickOpen(); return true; }, preventDefault: true },
      { key: "Mod-g", run: gotoLine, preventDefault: true },
      { key: "Ctrl-m", mac: "Shift-Alt-m", run: (v) => { cb.onTabOut?.(toggleTabOut(v)); return true; }, preventDefault: true },
      { key: "Shift-Alt-f", run: () => { if (!cb.onFormat) return false; cb.onFormat(); return true; }, preventDefault: true },
    ])),
    keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, indentWithTab]),
    EditorView.updateListener.of((u) => {
      if (u.docChanged && cb.onEdits) {
        const edits: { at: number; removed: number; inserted: number }[] = [];
        // `fromB`: where the change starts once the earlier changes of this step are made, so the edits apply in order.
        u.changes.iterChanges((fromA, toA, fromB, toB) => { edits.push({ at: fromB, removed: toA - fromA, inserted: toB - fromB }); });
        cb.onEdits(u.view, edits, u.startState.doc, u.state.doc);
      }
      if (u.docChanged) cb.onChange(u.view);
      if (u.selectionSet || u.docChanged) cb.onSelection(u.view);
    }),
  ];
}
