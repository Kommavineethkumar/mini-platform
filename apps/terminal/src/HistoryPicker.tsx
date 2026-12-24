import type { ComponentChild } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Kbd, useExit, useFocusScope, formatShortcut } from "@mini/kit";

/** The parts of `text` that match any search term, as [start, end) ranges in order, merged where they touch or overlap. */
export function matchRanges(text: string, query: string): [number, number][] {
  const hay = text.toLowerCase();
  // A lowercase expansion (for example İ → i + combining dot) shifts later offsets.
  const original: [number, number][] = [];
  if (hay.length !== text.length) {
    let offset = 0;
    for (const char of text) {
      const end = offset + char.length;
      for (let i = 0; i < char.toLowerCase().length; i++) original.push([offset, end]);
      offset = end;
    }
  }
  const found: [number, number][] = [];
  for (const term of query.toLowerCase().split(/\s+/).filter(Boolean)) {
    for (let at = hay.indexOf(term); at >= 0; at = hay.indexOf(term, at + term.length)) {
      const end = at + term.length;
      found.push([original[at]?.[0] ?? at, original[end - 1]?.[1] ?? end]);
    }
  }
  found.sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const r of found) { const last = out[out.length - 1]; if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else out.push([r[0], r[1]]); }
  return out;
}

/** "12 commands", "1 command", or why the list is empty. */
export function historyStatus(count: number, query: string): string {
  if (count > 0) return `${count} command${count === 1 ? "" : "s"}`;
  if (query.trim()) return `No commands match “${query.trim()}”.`;
  return "Nothing recorded yet. Commands you run here are listed for this session; lines that start with a space or look like secrets are never kept.";
}

function Marked({ text, query }: { text: string; query: string }) {
  const out: ComponentChild[] = [];
  let at = 0;
  for (const [a, b] of matchRanges(text, query)) { if (a > at) out.push(text.slice(at, a)); out.push(<b>{text.slice(a, b)}</b>); at = b; }
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

/** The safety note: the footer's tooltip and, for screen readers, the search field's description. */
const HISTORY_NOTE = "Review before pressing Enter; input may go to a running program.";

export function HistoryPicker(props: {
  /** Past commands for a query, newest first. */
  search(query: string): string[];
  /** The active shell has ended: nothing can be typed into it. */
  ended: boolean;
  /** Insert the command at the current terminal cursor. */
  onPick(command: string): void;
  onClose(): void;
}) {
  const [q, setQ] = useState("");
  const [i, renderSelection] = useState(0);
  const selection = useRef(0);
  const setI = (index: number) => { selection.current = index; renderSelection(index); };
  const settled = useRef(false);
  const composing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // One field over the terminal: Tab stays in it, so the picker is never left open behind a keyboard that went elsewhere.
  const root = useRef<HTMLDivElement>(null);
  useExit(root);
  useFocusScope(root, { trap: true, restore: false, autofocus: false });
  const results = useMemo(() => props.search(q), [q, props.search]);
  // Focus while committing, not after paint: an Enter pressed right after opening must reach the search box.
  useLayoutEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [i]);

  const indexOf = (index: number, count = results.length) => Math.max(0, Math.min(index, count - 1));
  const active = indexOf(i);
  const pick = (command: string | undefined) => {
    if (!command || props.ended || settled.current || composing.current) return;
    settled.current = true;
    props.onPick(command);
  };
  const key = (e: KeyboardEvent) => {
    if (settled.current || composing.current || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!e.repeat) { settled.current = true; props.onClose(); } return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Enter") return;
    const query = input.current?.value ?? q;
    const currentResults = query === q ? results : props.search(query);
    const index = indexOf(selection.current, currentResults.length);
    if (e.key === "ArrowDown") { e.preventDefault(); setI(indexOf(index + 1, currentResults.length)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setI(indexOf(index - 1, currentResults.length)); }
    else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) pick(currentResults[index]); }
  };
  const status = props.ended ? "This session has ended, so nothing can be typed into it." : historyStatus(results.length, q);

  return (
    <div ref={root} class="histpick" role="dialog" aria-label="Command history" onKeyDown={key} onClick={(e) => e.stopPropagation()}>
      <input
        ref={input} class="inp histq" type="text" role="combobox" aria-expanded="true" aria-controls="hist-list" aria-autocomplete="list" aria-describedby="hist-note"
        aria-activedescendant={results.length ? `hist-o-${active}` : undefined} aria-label="Search command history" placeholder="Search commands you ran"
        spellcheck={false} autocomplete="off" value={q} onInput={(e) => { setI(0); setQ(e.currentTarget.value); }}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(e) => { composing.current = false; setI(0); setQ(e.currentTarget.value); }}
      />
      <div class="histn" aria-live="polite">{status}</div>
      <div class="histlist" id="hist-list" ref={list} role="listbox" aria-label="Commands, newest first">
        {results.map((c, n) => (
          <div key={c} id={`hist-o-${n}`} class="hrow" role="option" aria-selected={n === active} aria-disabled={props.ended} title={c} onMouseMove={() => { if (input.current?.value === q) setI(n); }} onClick={() => { if (input.current?.value === q) pick(c); }}>
            <code class="cmd"><Marked text={c} query={q} /></code>
          </div>
        ))}
      </div>
      <div class="histfoot" id="hist-note" title={HISTORY_NOTE}>{results.length > 0 && !props.ended && <><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> insert, not run </>}<Kbd>esc</Kbd> close<span class="sr-only"> {HISTORY_NOTE}</span></div>
    </div>
  );
}
