import type { ComponentChild } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, IconButton, Kbd, LinkButton, ProjectSwatch, ago, deskName, formatShortcut, isApplePlatform, useExit, useFocusScope } from "@mini/kit";
import type { PastView } from "./desk/past";
import { failedThere, type PastRow, type Ran } from "./desk/ran";
import { folderWords } from "./openTerminal";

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

/** "2 h ago", or "Failed 2 h ago" when it did there the last time: in words, not by the colour alone. */
function RanAt({ ran, now }: { ran: Ran; now: number }) {
  const when = ago(ran.at, now), then = when === "Just now" ? "just now" : when === "Yesterday" ? "yesterday" : when;
  return failedThere(ran)
    ? <span class="ran-bad" title={`Exit code ${ran.exit}`}><span class="sr-only">, </span><Icon name="danger" size={11} /><span>Failed<span class="ran-when"> {then}</span></span></span>
    : <span class="ran-when"><span class="sr-only">, </span>{when}</span>;
}

/** Rows a Page Up or Page Down goes. */
const PAGE = 10;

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
  /** Labs, a project keeps its terminals: where each command ran (desk/past.ts). Absent: one list of commands and nothing else. */
  past?: PastView | null;
  /** Open a tab where it ran, with it at the prompt. Offered for one that ran in another folder. */
  onOpen?(command: string, ran: Ran): void;
  /** Run the picked line in several projects: opens the panel that asks where, and runs nothing yet. */
  onEverywhere?(command: string): void;
  /** Take a command out of the list (one mistyped, or that says too much). The shell's own history keeps it. */
  onForget?(command: string): void;
  /** Secrets are covered in this session (Labs): how a line reads here. What goes to the prompt is the command itself. */
  cover?: ((text: string) => string) | undefined;
}) {
  const [q, setQ] = useState("");
  const [i, renderSelection] = useState(0);
  const selection = useRef(0);
  const setI = (index: number) => {
    // The row's own button goes with the row: the keyboard it had is the field's again.
    if (list.current?.contains(document.activeElement)) input.current?.focus();
    selection.current = index; renderSelection(index);
  };
  const [forgot, setForgot] = useState(0);
  const settled = useRef(false);
  const composing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // One field over the terminal: Tab stays in it, so the picker is never left open behind a keyboard that went elsewhere.
  const root = useRef<HTMLDivElement>(null);
  useExit(root);
  useFocusScope(root, { trap: true, restore: false, autofocus: false });
  const { past } = props;
  const grouped = (query: string) => { const lines = props.search(query); return past ? past.groups(lines) : [{ title: "", rows: lines.map((command): PastRow => ({ command })) }]; };
  // Not again when a command ends elsewhere meanwhile: a row must not move away from under Enter.
  const groups = useMemo(() => grouped(q), [q, props.search, past?.here, forgot]);
  const results = useMemo(() => groups.flatMap((g) => g.rows), [groups]);
  const now = Date.now();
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
  const forget = (command: string | undefined) => {
    if (!command || !props.onForget || settled.current || composing.current) return;
    props.onForget(command);
    setForgot((n) => n + 1);
    input.current?.focus(); // the row's button goes with it; the row after takes its place
  };
  /** Where it ran, when "Open where it ran" goes somewhere else than the terminal in front. */
  const elsewhere = (row: PastRow | undefined): Ran | null => (row?.ran && !props.ended && props.onOpen && past?.away(row.ran) ? row.ran : null);
  const open = (row: PastRow | undefined) => {
    const ran = elsewhere(row);
    if (!row || !ran || settled.current || composing.current) return;
    settled.current = true;
    props.onOpen?.(row.command, ran);
  };
  const key = (e: KeyboardEvent) => {
    if (settled.current || composing.current || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!e.repeat) { settled.current = true; props.onClose(); } return; }
    const drop = e.key === "Delete" && e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey, by = { ArrowDown: 1, ArrowUp: -1, PageDown: PAGE, PageUp: -PAGE }[e.key];
    if (!drop && !by && e.key !== "Enter") return;
    if (e.key === "Enter" && e.target !== input.current) return; // the row's own button
    const query = input.current?.value ?? q;
    const currentResults = query === q ? results : grouped(query).flatMap((g) => g.rows);
    const index = indexOf(selection.current, currentResults.length);
    if (by) { e.preventDefault(); setI(indexOf(index + by, currentResults.length)); }
    else if (drop) { e.preventDefault(); if (!e.repeat) forget(currentResults[index]?.command); }
    else if (e.key === "Enter") {
      e.preventDefault();
      if (e.repeat || e.altKey || e.shiftKey) return;
      if (!e.ctrlKey && !e.metaKey) pick(currentResults[index]?.command);
      else if (isApplePlatform() ? !e.ctrlKey : !e.metaKey) open(currentResults[index]);
    }
  };
  const status = props.ended ? "This session has ended, so nothing can be typed into it." : historyStatus(results.length, q);

  const row = (r: PastRow) => {
    const c = r.command, shown = props.cover?.(c) ?? c, n = results.indexOf(r), project = past?.project(r.ran), away = n === active ? elsewhere(r) : null;
    return (
      // biome-ignore lint/a11y/useKeyWithClickEvents: the arrows and Enter work from the search field, which keeps the focus
      // biome-ignore lint/a11y/useFocusableInteractive: the same; the field names this row with aria-activedescendant
      <div key={c} id={`hist-o-${n}`} class="hrow" role="option" aria-selected={n === active} aria-disabled={props.ended} title={shown} onMouseMove={() => { if (input.current?.value === q) setI(n); }} onClick={() => { if (input.current?.value === q) pick(c); }}>
        <code class="cmd"><Marked text={shown} query={q} /></code>
        {past && r.ran && (
          <span class="ran">
            {/* The arrows pick a row; Tab then reaches that row's own button. */}
            {away && <LinkButton class="ran-go" tone="muted" icon="term" label="Open where it ran" title={`Opens a tab in ${folderWords(away.folder ?? "")} with this at the prompt. It runs only when you press Enter`} onClick={(e) => { e.stopPropagation(); if (input.current?.value === q) open(r); }}><span class="ran-go-words">Open where it ran</span></LinkButton>}
            {project && <span class="ran-in" title={deskName(project)}><span class="sr-only">, in </span><ProjectSwatch color={project.color || "var(--muted)"} /><span class="ran-name">{deskName(project)}</span></span>}
            <RanAt ran={r.ran} now={now} />
          </span>
        )}
        {props.onForget && n === active && (
          <span class="hrow-x"><IconButton icon="x" size={11} label="Remove from this list" shortcut="Shift+Delete" onClick={(e: MouseEvent) => { e.stopPropagation(); forget(c); }} /></span>
        )}
      </div>
    );
  };
  const goes = elsewhere(results[active]);

  return (
    <div ref={root} class="histpick" role="dialog" aria-label="Command history" onKeyDown={key} onClick={(e) => e.stopPropagation()}>
      <input
        ref={input} class="inp histq" type="text" role="combobox" aria-expanded="true" aria-controls="hist-list" aria-autocomplete="list" aria-describedby="hist-note"
        aria-activedescendant={results.length ? `hist-o-${active}` : undefined} aria-label="Search command history" placeholder="Search commands you ran"
        spellcheck={false} autocomplete="off" value={q} onInput={(e) => { setI(0); setQ(e.currentTarget.value); }}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(e) => { composing.current = false; setI(0); setQ(e.currentTarget.value); }}
      />
      {props.onEverywhere
        ? <div class="hist-top"><div class="histn" aria-live="polite">{status}</div>{results.length > 0 && !props.ended && <LinkButton tone="muted" title="The picked command, once you have said where" onClick={() => { const c = results[active]?.command; if (c && !settled.current) { settled.current = true; props.onEverywhere?.(c); } }}>Run in several projects…</LinkButton>}</div>
        : <div class="histn" aria-live="polite">{status}</div>}
      <div class="histlist" id="hist-list" ref={list} role="listbox" aria-label="Commands, newest first" data-past={past ? "" : undefined}>
        {groups.map((g) => (g.title
          // biome-ignore lint/a11y/useSemanticElements: a listbox holds its options in groups, which a fieldset is not
          ? <div key={g.title} role="group" aria-label={g.title}><div class="hist-of" aria-hidden="true">{g.title}</div>{g.rows.map(row)}</div>
          : g.rows.map(row)))}
      </div>
      <div class="histfoot" id="hist-note" title={HISTORY_NOTE}>{results.length > 0 && !props.ended && <><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> insert, not run {goes && <><Kbd>{formatShortcut("Mod+Enter")}</Kbd> open where it ran </>}</>}<Kbd>esc</Kbd> close<span class="sr-only"> {HISTORY_NOTE}</span></div>
    </div>
  );
}
