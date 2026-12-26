// Find on the board: the bar at the top middle of the board while finding. One field, how many shapes match and
// which one is in view, the frame it sits in, Previous and Next, Select all, and Close. Enter and Shift+Enter step
// through the matches, Alt+Enter selects them all, Mod+Enter closes the bar with the match in view selected, so you can
// start working on it at once, and Escape goes back to where you were. Everything comes from what the app hands it; it keeps nothing but the field's focus.
import { frameHidden, Icon, useLeaving } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { FIND_MAX, countWords } from "./find";

export interface FindBarProps {
  query: string;
  /** Which match is in view (-1: none yet), and how many there are. */
  index: number;
  count: number;
  /** The frame the match in view sits in, by name. */
  where: string | null;
  /** Changes each time the bar is asked for again (Mod+F while open): the field takes the focus and its text is selected. */
  ask: number;
  onQuery(query: string): void;
  onStep(dir: 1 | -1): void;
  onSelectAll(): void;
  /** `back`: Escape, which shows what was in view before. `select`: Mod+Enter, which stays and selects the match in view. `keep`: the close button, which only closes. */
  onClose(how: "back" | "select" | "keep"): void;
}

export function FindBar({ query, index, count, where, ask, onQuery, onStep, onSelectAll, onClose }: FindBarProps) {
  const bar = useRef<HTMLElement>(null), leaves = useLeaving(bar), field = useRef<HTMLInputElement>(null);
  const before = bar.current, doc = before?.ownerDocument;
  const active = doc?.hasFocus() ? doc.activeElement : null;
  const pressed = active instanceof HTMLButtonElement && before?.contains(active) ? active : null;
  // A teammate can remove the match a focused control needs. Recover the search field, not the old action.
  useLayoutEffect(() => {
    const input = field.current;
    if (!pressed || pressed.isConnected || before !== bar.current || !doc?.hasFocus() || frameHidden(doc)) return;
    if (doc.activeElement !== doc.body && doc.activeElement !== pressed) return;
    if (input?.isConnected && input.ownerDocument === doc && !input.closest("[inert]")) input.focus({ preventScroll: true });
  });
  useEffect(() => { field.current?.focus(); field.current?.select(); }, [ask]);
  const typed = query.trim().length > 0, many = count > 1;
  const onKey = (e: KeyboardEvent) => {
    // An input method takes these keys for the word it is making.
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose("back"); return; }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (count) onClose("select"); return; }
    if (e.key === "Enter" && e.altKey) { e.preventDefault(); if (count) onSelectAll(); return; }
    if (e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (count) onStep(e.key === "ArrowUp" || (e.key === "Enter" && e.shiftKey) ? -1 : 1);
    }
  };
  const words = countWords(index, count, typed);
  return (
    <search ref={leaves} class="find-bar" aria-label="Find on the board" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onClose("back"); } }}>
      <span class="find-icon" aria-hidden="true"><Icon name="search" size={14} /></span>
      <input
        ref={field} class="find-field" type="search" value={query} maxLength={FIND_MAX} placeholder="Find on the board"
        aria-label="Find on the board" aria-describedby="canvas-find-count" spellcheck={false} autoComplete="off"
        onInput={(e) => onQuery((e.currentTarget as HTMLInputElement).value)} onKeyDown={onKey}
      />
      <span id="canvas-find-count" class="find-count" role="status" data-none={typed && !count ? "" : undefined}>{words}{where && count ? <span class="find-where"> in {where}</span> : null}</span>
      {many ? (
        <>
          <button type="button" class="ib find-step" aria-label="Previous match" title="Previous match (Shift+Enter)" onClick={() => onStep(-1)}><Icon name="up" size={14} /></button>
          <button type="button" class="ib find-step" aria-label="Next match" title="Next match (Enter)" onClick={() => onStep(1)}><Icon name="down" size={14} /></button>
        </>
      ) : null}
      {count ? <button type="button" class="find-all" title="Select every match (Alt+Enter)" onClick={onSelectAll}>{many ? `Select all ${count}` : "Select"}</button> : null}
      <button type="button" class="ib find-close" aria-label="Close find" title="Close and stay here (Escape goes back to where you were)" onClick={() => onClose("keep")}><Icon name="x" size={14} /></button>
    </search>
  );
}
