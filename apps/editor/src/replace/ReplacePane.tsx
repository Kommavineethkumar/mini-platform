/** biome-ignore-all lint/a11y/useFocusableInteractive: a listbox with aria-activedescendant: the list keeps the focus, its rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the list, which has the focus */
/** biome-ignore-all lint/a11y/useSemanticElements: a group of options inside a listbox, not a set of form fields */
// Replace in every file (Labs, `labsReplaceFiles`), what Find in files shows while its Replace part is open: the field, each
// match as it is and as it will be with a tick, and one button that says what it will do; then how it went, with Undo.
import { useEffect, useId, useMemo, useReducer, useRef, useState } from "preact/hooks";
import type { ComponentChild } from "preact";
import { Button, type DeskProject, Icon, Kbd, ProgressLine } from "@mini/kit";
import { OfProject, otherWords } from "../desk/FindViews";
import { fileIcon } from "../fileIcon";
import { basename, dirname } from "../paths";
import type { ResultTarget, SearchResult } from "../search";
import { changing, doLabel, filesWord, type Match, outcomeWords, type PlanFile, planFiles } from "./model";
import type { ReplaceHost, ReplaceState } from "./useReplaceFiles";

/** The host's state, followed. */
export function useReplaceState(host: ReplaceHost | undefined): ReplaceState {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { again(undefined); return host?.subscribe(() => again(undefined)); }, [host]); // again at once: it may have moved on since the first render
  return host?.state() ?? { busy: null, end: null };
}

function Tick({ on, part }: { on: boolean; part?: boolean }) {
  return <span class="mini-check rep-tick" aria-hidden="true"><span class="box" data-checked={on || part ? "" : undefined}>{part ? <Icon name="minus" size={11} /> : on ? <Icon name="check" size={11} /> : null}</span></span>;
}

const said = (m: Match, next: string) => `Line ${m.line}: ${m.old} ${next ? `becomes ${next}` : "is removed"}, in ${`${m.pre}${m.old}${m.post}`.trim()}`;

/**
 * `res`: what the search found with the files' texts, or null while it looks. `onAgain`: search once more, after a job.
 * `focusList`: a count that goes up when the arrow keys in the search field ask for the list.
 */
export function ReplacePane({ host, res, query, caseSensitive, otherOf, focusList, onPick, onAgain, onClose, children }: {
  host: ReplaceHost;
  res: SearchResult | null;
  query: string;
  caseSensitive: boolean;
  /** The other project a file is in (./desk/finding.ts). */
  otherOf?(path: string): DeskProject | null;
  focusList: number;
  onPick(target: ResultTarget): void;
  onAgain(): void;
  onClose(): void;
  /** The search's own lines (still looking, nothing found, a failure), under the field. */
  children?: ComponentChild;
}) {
  const [text, setText] = useState(host.memory.text);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [at, setAt] = useState(0);
  const { busy, end } = useReplaceState(host);
  /** How the last job went takes the list's place until something is typed or looked for again. */
  const [showEnd, setShowEnd] = useState(false);
  const field = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null), go = useRef<HTMLDivElement>(null);
  const id = useId();

  const plan = useMemo(() => (res ? planFiles(res.groups, res.texts ?? new Map(), query, { caseSensitive }) : null), [res, query, caseSensitive]);
  const files = useMemo(() => (plan ? changing(plan.files, text) : []), [plan, text]);
  useEffect(() => { setOff(new Set()); setAt(0); }, [res]);
  const rows = useMemo(() => files.flatMap((f) => [{ f, m: null as Match | null }, ...f.matches.map((m) => ({ f, m: m as Match | null }))]), [files]);
  const here = rows.length ? Math.min(at, rows.length - 1) : -1;
  const ticked = useMemo(() => files.map((f) => ({ ...f, matches: f.matches.filter((m) => !off.has(m.id)) })).filter((f) => f.matches.length), [files, off]);
  const n = ticked.reduce((sum, f) => sum + f.matches.length, 0), total = files.reduce((sum, f) => sum + f.matches.length, 0);
  const cut = !!res?.truncated || !!plan?.cut;
  const ending = showEnd && !busy ? end : null;

  const type = (next: string) => { setText(next); host.memory.text = next; };
  const flip = (f: PlanFile, m: Match | null) => setOff((old) => {
    const next = new Set(old), ids = m ? [m.id] : f.matches.map((x) => x.id), allOn = ids.every((x) => !next.has(x));
    for (const x of ids) if (allOn) next.add(x); else next.delete(x);
    return next;
  });
  const flipAll = () => setOff(n === total ? new Set(files.flatMap((f) => f.matches.map((m) => m.id))) : new Set());
  const work = async (what: Promise<void>) => { setShowEnd(true); await what; };
  const run = () => { if (n && !busy) void work(host.run(ticked, text)); };
  const undo = () => { if (!busy) void work(host.undo()); };

  // Opened from the button, the field is next; opened with the panel, the search field takes the keyboard after this.
  useEffect(() => { field.current?.focus(); }, []);
  useEffect(() => { if (focusList) list.current?.focus(); }, [focusList]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [here]);
  // The button that was pressed is gone: Stop takes the keyboard while it runs, and Done after it.
  const phase = busy ? "busy" : ending ? "end" : "list", was = useRef(phase);
  useEffect(() => { if (was.current !== phase && phase !== "list") go.current?.querySelector<HTMLElement>(phase === "busy" ? "button" : ".rep-main")?.focus(); was.current = phase; }, [phase]);
  // Another search: its results are what matters now.
  useEffect(() => { if (res) setShowEnd(false); }, [res]);

  const keys = (e: KeyboardEvent) => {
    const row = rows[here];
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
      e.preventDefault(); e.stopPropagation();
      setAt(e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, here + (e.key === "ArrowDown" ? 1 : -1))));
    } else if (e.key === " " && row) { e.preventDefault(); e.stopPropagation(); flip(row.f, row.m); }
    else if (e.key === "Enter" && row) { e.preventDefault(); e.stopPropagation(); const m = row.m ?? row.f.matches[0]; if (m && !e.repeat) onPick({ path: row.f.path, line: m.line, column: m.from + 1 }); }
  };
  const fieldKeys = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    // Enter does not replace by itself: it goes to the button, which says what would happen.
    if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); go.current?.querySelector<HTMLElement>(".rep-main")?.focus(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); e.stopPropagation(); list.current?.focus(); }
  };
  const fileRow = (path: string, note: ComponentChild, right: ComponentChild) => {
    const name = host.nameOf(path) ?? basename(path), dir = path.startsWith("draft:") ? "" : dirname(path);
    return <><Icon name={fileIcon(name)} size={14} /><span class="n">{name}</span><span class="d">{dir}</span><OfProject of={otherOf?.(path)} />{note}<span class="c">{right}</span></>;
  };

  const summary = busy ? `${busy.undo ? "Putting back" : "Replacing"}: ${busy.done} of ${filesWord(busy.total)}`
    : ending ? ending.line
    : !res?.groups.length || !plan ? ""
    : !plan.total ? "Only file names match, and those are not changed here."
    : !total ? "Every match already reads like this, so nothing would change."
    : `${total.toLocaleString("en-US")} ${total === 1 ? "match" : "matches"} in ${filesWord(files.length)}${n < total ? `, ${n.toLocaleString("en-US")} ticked` : ""}.${cut ? " Some files or matches couldn’t be included: only what is listed here is replaced." : ""}`;

  let i = 0;
  return (
    <>
      <div class="qo-in rep-in">
        <Icon name="edit" size={14} />
        <input ref={field} aria-label="Replace with" placeholder="Replace with (empty removes it)" value={text} spellcheck={false} autocomplete="off" disabled={!!busy} onKeyDown={fieldKeys} onInput={(e) => { type(e.currentTarget.value); if (showEnd) { setShowEnd(false); onAgain(); } }} />
      </div>
      {!busy && !ending && children}
      <div class="fif-status rep-sum" role="status" aria-live="polite">
        <span>{summary}</span>
        {!busy && !ending && total > 1 && <Button size="sm" kind="ghost" onClick={flipAll}>{n === total ? "Untick all" : "Tick all"}</Button>}
      </div>
      {busy ? <div class="rep-run"><ProgressLine color="var(--accent)" value={busy.total ? busy.done / busy.total : 0} label={busy.undo ? "Putting back" : "Replacing"} /></div>
        : ending ? (
          <ul class="qo-list rep-end">
            {ending.files.map((o) => <li key={o.path} class="fif-file">{fileRow(o.path, null, <span class={o.state === "done" ? undefined : "odd"}>{outcomeWords(o, ending.undo)}</span>)}</li>)}
          </ul>
        ) : rows.length > 0 && (
          // The rows are read and moved through from here (aria-activedescendant), so the list is one Tab stop however long it is.
          <div ref={list} class="qo-list rep-list" id={id} role="listbox" aria-multiselectable="true" aria-label="What will be replaced" tabIndex={0} aria-activedescendant={here < 0 ? undefined : `${id}-${here}`} onKeyDown={keys}>
            {files.map((f) => {
              const on = f.matches.filter((m) => !off.has(m.id)).length, k = i++;
              return (
                <div key={f.path} role="group" aria-label={`${f.path}${otherWords(otherOf?.(f.path))}`}>
                  <div id={`${id}-${k}`} class="fif-file" role="option" aria-selected={k === here} aria-checked={on === f.matches.length ? "true" : on ? "mixed" : "false"} aria-label={`${f.path}${otherWords(otherOf?.(f.path))}, ${on} of ${f.matches.length} ticked${host.unsaved(f.path) ? ", has unsaved edits, will not be saved" : ""}`} onClick={() => { setAt(k); flip(f, null); }}>
                    <Tick on={on === f.matches.length} part={on > 0 && on < f.matches.length} />
                    {fileRow(f.path, host.unsaved(f.path) && <span class="odd" title="This file has edits you have not saved. It is changed in its tab, and saving stays with you.">unsaved edits, won’t be saved</span>, on === f.matches.length ? on : `${on} of ${f.matches.length}`)}
                  </div>
                  {f.matches.map((m) => {
                    const r = i++, yes = !off.has(m.id);
                    return (
                      <div key={m.id} id={`${id}-${r}`} class={`fif-hit rep-hit${yes ? "" : " off"}`} role="option" aria-selected={r === here} aria-checked={yes} aria-label={said(m, text)} onClick={() => { setAt(r); flip(f, m); }} onDblClick={() => onPick({ path: f.path, line: m.line, column: m.from + 1 })}>
                        <Tick on={yes} /><span class="ln">{m.line}</span>
                        <span class="tx">{m.pre}<del>{m.old}</del>{yes && text && <ins>{text}</ins>}{m.post}</span>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      {!busy && !ending && end?.canUndo && <div class="rep-last"><span>{end.line}</span><Button size="sm" kind="ghost" onClick={undo}>Undo</Button></div>}
      <div class="qo-foot rep-foot" ref={go}>
        {busy ? <><span class="hint">You can stop at any time. What is done stays done, and can be undone.</span><Button onClick={() => host.stop()}>Stop</Button></>
          : ending ? <><span class="hint">{ending.canUndo ? "Undo works on every file that still reads as it was left." : ""}</span>{ending.canUndo && <Button onClick={undo}>Undo</Button>}<Button kind="primary" class="rep-main" onClick={onClose}>Done</Button></>
          : <><span class="hint keys"><Kbd>space</Kbd> tick <Kbd>↵</Kbd> open at line <Kbd>esc</Kbd> close</span><Button class="rep-main" kind={text ? "primary" : ""} disabled={!n} onClick={run}>{doLabel(n, ticked.length, text)}</Button></>}
      </div>
    </>
  );
}
