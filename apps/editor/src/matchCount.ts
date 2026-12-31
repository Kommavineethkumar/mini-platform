// "3 of 24" in the find bar: how many times the text being looked for is in the file, and which of them is selected.
// CodeMirror's own bar has no count, so this adds one line of text to it and keeps it current while the bar is open. With none in
// this file, a button beside it looks in all of them.
import { getSearchQuery, searchPanelOpen } from "@codemirror/search";
import { type EditorState, Facet } from "@codemirror/state";
import { type EditorView, type ViewUpdate, ViewPlugin } from "@codemirror/view";

/** Counting stops here: a common letter in a long file is not worth reading the whole file for. */
export const MATCH_COUNT_MAX = 999;
const NONE = "No matches";
/** Typing in a long file does not count again on every key. */
const SETTLE_MS = 120;

/** Looks for a text, or a pattern, in every file of the folder. Without one, the bar only says that there is none here. */
export const lookInAllFiles = Facet.define<(text: string, pattern?: { caseSensitive: boolean }) => void>();
/** What to look for in all files: nothing for less than Find in files takes. */
export function lookFor(state: EditorState): string {
  const q = getSearchQuery(state), text = q.regexp ? q.search : q.search.trim();
  return q.valid && text.length > 1 && state.facet(lookInAllFiles).length ? text : "";
}

export function matchCountLabel(state: EditorState, max = MATCH_COUNT_MAX): string {
  const query = getSearchQuery(state);
  if (!query.search || !query.valid) return "";
  const { from, to } = state.selection.main;
  const cursor = query.getCursor(state);
  let total = 0, at = 0;
  for (let r = cursor.next(); !r.done; r = cursor.next()) {
    if (total === max) return at ? `${at} of ${max}+` : `${max}+ matches`;
    total++;
    if (r.value.from === from && r.value.to === to) at = total;
  }
  if (!total) return NONE;
  return at ? `${at} of ${total}` : `${total} ${total === 1 ? "match" : "matches"}`;
}

export const matchCount = ViewPlugin.fromClass(class {
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(private view: EditorView) {}
  update(u: ViewUpdate) {
    if (!searchPanelOpen(u.state)) { clearTimeout(this.timer); return; }
    const opened = !searchPanelOpen(u.startState), asked = getSearchQuery(u.state) !== getSearchQuery(u.startState);
    if (!opened && !asked && !u.docChanged && !u.selectionSet) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.draw(), opened ? 0 : SETTLE_MS);
  }
  private draw() {
    const bar = this.view.dom.querySelector(".cm-search");
    if (!bar) return;
    let el = bar.querySelector<HTMLElement>(".cm-match-count");
    if (!el) {
      el = document.createElement("span");
      el.className = "cm-match-count";
      bar.querySelector("[name=search]")?.after(el);
    }
    const said = matchCountLabel(this.view.state);
    el.textContent = said;
    this.offer(el, said === NONE && !!lookFor(this.view.state));
  }
  private offer(count: HTMLElement, on: boolean) {
    const had = count.parentElement?.querySelector<HTMLElement>(".cm-look-all");
    if (!on) {
      if (had && had === had.ownerDocument.activeElement) count.parentElement?.querySelector<HTMLElement>("[name=search]")?.focus();
      had?.remove();
      return;
    }
    if (had) return;
    const b = document.createElement("button");
    b.type = "button"; b.className = "cm-button cm-look-all"; b.textContent = "Look in all files";
    b.addEventListener("click", () => {
      const { state } = this.view, text = lookFor(state), { regexp, caseSensitive } = getSearchQuery(state), look = state.facet(lookInAllFiles)[0];
      if (text) { if (regexp) look?.(text, { caseSensitive }); else look?.(text); }
    });
    count.after(b);
  }
  destroy() { clearTimeout(this.timer); }
});
