// "3 of 24" in the find bar: how many times the text being looked for is in the file, and which of them is selected.
// CodeMirror's own bar has no count, so this adds one line of text to it and keeps it current while the bar is open.
import { getSearchQuery, searchPanelOpen } from "@codemirror/search";
import type { EditorState } from "@codemirror/state";
import { type EditorView, type ViewUpdate, ViewPlugin } from "@codemirror/view";

/** Counting stops here: a common letter in a long file is not worth reading the whole file for. */
export const MATCH_COUNT_MAX = 999;
/** Typing in a long file does not count again on every key. */
const SETTLE_MS = 120;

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
  if (!total) return "No matches";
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
    el.textContent = matchCountLabel(this.view.state);
  }
  destroy() { clearTimeout(this.timer); }
});
