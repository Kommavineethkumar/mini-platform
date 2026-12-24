/** biome-ignore-all lint/a11y/useFocusableInteractive: a listbox with aria-activedescendant: the list keeps the focus, its rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the list, which has the focus */
/** biome-ignore-all lint/a11y/useSemanticElements: a group of options inside a listbox, not a set of form fields */
// Changes across files, as they are looked at before they are made: each place as it is and as it will be, with a tick, one
// button that says what it will do, how far it is, and then how it went, with Undo. Replace in every file (./ReplacePane) and a
// new name across files (../names/RenamePanel) are both this list with their own words around it.
import type { ComponentChild } from "preact";
import { useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { Button, type DeskProject, Icon, Kbd, ProgressLine } from "@mini/kit";
import { OfProject, otherWords } from "../desk/FindViews";
import { fileIcon } from "../fileIcon";
import { basename, dirname } from "../paths";
import type { ResultTarget } from "../search";
import { filesWord, type Match, outcomeWords, type PlanFile } from "./model";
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

const said = (m: Match, next: string) => `Line ${m.line}: ${m.old || "here"} ${m.old ? next ? `becomes ${next}` : "is removed" : `${next} is added`}, in ${`${m.pre}${m.old}${m.post}`.trim()}`;

/** Files under a heading of their own, or under none. `off`: not ticked until the person does. */
export interface SheetGroup { id: string; title?: string; files: PlanFile[]; off?: boolean }
type Row = { g: SheetGroup; f?: PlanFile; m?: Match };
const NONE: ReplaceState["end"] = null;

/** `reset`: ticks and the row are forgotten when this is another one. */
export function useSheet(host: ReplaceHost, groups: readonly SheetGroup[], reset: unknown) {
  const { busy, end } = useReplaceState(host);
  /** The places whose tick is not what their group begins with. */
  const [turned, setTurned] = useState<ReadonlySet<string>>(new Set()), [at, setAt] = useState(0);
  /** How the last job went takes the list's place until something is typed or looked for again. */
  const [showEnd, setShowEnd] = useState(false);
  const list = useRef<HTMLDivElement>(null), go = useRef<HTMLDivElement>(null), id = useId();
  // Before the list can be pressed: an effect that ran after it was drawn took back a tick made right away.
  useLayoutEffect(() => { setTurned(new Set()); setAt(0); }, [reset]);

  const rows = useMemo(() => groups.flatMap((g): Row[] => [...(g.title ? [{ g }] : []), ...g.files.flatMap((f): Row[] => [{ g, f }, ...f.matches.map((m) => ({ g, f, m }))])]), [groups]);
  const here = rows.length ? Math.min(at, rows.length - 1) : -1;
  const isOn = (g: SheetGroup, m: Match): boolean => turned.has(m.id) === !!g.off;
  const { ticked, n, total, whole } = useMemo(() => {
    // A file that stands under two headings is still changed once.
    const byPath = new Map<string, PlanFile>();
    let total = 0;
    for (const g of groups) for (const f of g.files) {
      total += f.matches.length;
      const on = f.matches.filter((m) => isOn(g, m)), had = byPath.get(f.path);
      if (on.length) byPath.set(f.path, { ...f, matches: had ? [...had.matches, ...on].sort((a, b) => a.line - b.line || a.from - b.from) : on });
    }
    const ticked = [...byPath.values()];
    return { ticked, n: ticked.reduce((sum, f) => sum + f.matches.length, 0), total, whole: new Set(groups.flatMap((g) => g.files.map((f) => f.path))).size };
  }, [groups, turned]);

  const flip = (g: SheetGroup, matches: readonly Match[]) => setTurned((old) => {
    const next = new Set(old), allOn = matches.every((m) => next.has(m.id) === !!g.off);
    for (const m of matches) if (allOn === !g.off) next.add(m.id); else next.delete(m.id);
    return next;
  });
  const flipAll = () => setTurned(n === total ? new Set(groups.flatMap((g) => (g.off ? [] : g.files.flatMap((f) => f.matches.map((m) => m.id))))) : new Set(groups.flatMap((g) => (g.off ? g.files.flatMap((f) => f.matches.map((m) => m.id)) : []))));
  const work = async (what: Promise<void>) => { setShowEnd(true); await what; };

  const ending = showEnd && !busy ? end : NONE, phase = busy ? "busy" : ending ? "end" : "list", was = useRef(phase);
  // The button that was pressed is gone: Stop takes the keyboard while it runs, and Done after it.
  useEffect(() => { if (was.current !== phase && phase !== "list") go.current?.querySelector<HTMLElement>(phase === "busy" ? "button" : ".rep-main")?.focus(); was.current = phase; }, [phase]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [here]);

  return {
    host, groups, busy, end, ending, showEnd, setShowEnd, rows, here, setAt, isOn, flip, flipAll, ticked, n, total, files: whole, list, go, id,
    run: (next: string, did?: { renamed?: boolean }) => { if (n && !busy) void work(host.run(ticked, next, did)); },
    undo: () => { if (!busy) void work(host.undo()); },
    focusMain: () => { go.current?.querySelector<HTMLElement>(".rep-main")?.focus(); },
  };
}
export type Sheet = ReturnType<typeof useSheet>;

/** The line that says what there is, with the button that ticks or unticks all of it. */
export function SheetSummary({ sheet, all, doing, children }: { sheet: Sheet; all: boolean; /** "Replacing" */ doing: string; children?: ComponentChild }) {
  const { busy, ending, total, n } = sheet;
  return (
    <div class="fif-status rep-sum" role="status" aria-live="polite">
      <span>{busy ? `${busy.undo ? "Putting back" : doing}: ${busy.done} of ${filesWord(busy.total)}` : ending ? ending.line : children}</span>
      {!busy && !ending && all && total > 1 && <Button size="sm" kind="ghost" onClick={sheet.flipAll}>{n === total ? "Untick all" : "Tick all"}</Button>}
    </div>
  );
}

/** The places, or how far the job is, or what became of each file. `next`: what a place without words of its own becomes. `otherOf`: the other project a file is in (../desk/finding.ts). */
export function SheetList({ sheet, next, doing, label, otherOf, onPick }: { sheet: Sheet; next: string; doing: string; label: string; otherOf?(path: string): DeskProject | null; onPick(target: ResultTarget): void }) {
  const { host, groups, busy, ending, rows, here, setAt, flip, isOn, list, id } = sheet;
  // How many letters of a line fit, so what changes is in sight in a narrow pane too: the words before it give way.
  const [letters, setLetters] = useState(Infinity), shown = !busy && !ending && rows.length > 0;
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !shown || typeof ResizeObserver === "undefined") return;
    const fit = () => { const row = el.querySelector<HTMLElement>(".rep-hit .tx"), size = row && parseFloat(getComputedStyle(row).fontSize) * 0.61; if (row && size) setLetters(Math.floor((el.getBoundingClientRect().right - row.getBoundingClientRect().left) / size) - 3); };
    const seen = new ResizeObserver(fit);
    seen.observe(el);
    return () => seen.disconnect();
  }, [shown]);
  const before = (m: Match, words: string) => { const room = Math.max(4, letters - m.old.length - words.length - 2); return m.pre.length > room ? `…${m.pre.slice(1 - room)}` : m.pre; };
  const open = (r: Row | undefined) => { const f = r?.f, m = r?.m ?? f?.matches[0]; if (f && m) onPick({ path: f.path, line: m.line, column: m.from + 1 }); };
  const all = (r: Row): readonly Match[] => (r.m ? [r.m] : r.f ? r.f.matches : r.g.files.flatMap((f) => f.matches));
  const keys = (e: KeyboardEvent) => {
    const row = rows[here];
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
      e.preventDefault(); e.stopPropagation();
      setAt(e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, here + (e.key === "ArrowDown" ? 1 : -1))));
    } else if (e.key === " " && row) { e.preventDefault(); e.stopPropagation(); flip(row.g, all(row)); }
    else if (e.key === "Enter" && row) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) open(row); }
  };
  const fileRow = (path: string, note: ComponentChild, right: ComponentChild) => {
    const name = host.nameOf(path) ?? basename(path), dir = path.startsWith("draft:") ? "" : dirname(path);
    return <><Icon name={fileIcon(name)} size={14} /><span class="n">{name}</span><span class="d">{dir}</span><OfProject of={otherOf?.(path)} />{note}<span class="c">{right}</span></>;
  };
  if (busy) return <div class="rep-run"><ProgressLine color="var(--accent)" value={busy.total ? busy.done / busy.total : 0} label={busy.undo ? "Putting back" : doing} /></div>;
  if (ending) return (
    <ul class="qo-list rep-end">
      {ending.files.map((o) => <li key={o.path} class="fif-file">{fileRow(o.path, null, <span class={o.state === "done" ? undefined : "odd"}>{outcomeWords(o, ending.undo)}</span>)}</li>)}
    </ul>
  );
  if (!rows.length) return null;
  let i = 0;
  /** What a row that stands for several says of its ticks. */
  const ticks = (g: SheetGroup, matches: readonly Match[]) => { const on = matches.filter((m) => isOn(g, m)).length; return { on, checked: on === matches.length ? "true" as const : on ? "mixed" as const : "false" as const, tick: <Tick on={on === matches.length} part={on > 0 && on < matches.length} /> }; };
  return (
    // The rows are read and moved through from here (aria-activedescendant), so the list is one Tab stop however long it is.
    <div ref={list} class="qo-list rep-list" id={id} role="listbox" aria-multiselectable="true" aria-label={label} tabIndex={0} aria-activedescendant={here < 0 ? undefined : `${id}-${here}`} onKeyDown={keys}>
      {groups.map((g) => {
        const inner = g.files.flatMap((f) => f.matches), t = ticks(g, inner), top = g.title ? i++ : -1;
        return (
          <div key={g.id} class="rep-group" role="group" aria-label={g.title ?? label}>
            {g.title && (
              <div id={`${id}-${top}`} class="fif-file rep-title" role="option" aria-selected={top === here} aria-checked={t.checked} aria-label={`${g.title}, ${t.on} of ${inner.length} ticked`} onClick={() => { setAt(top); flip(g, inner); }}>
                {t.tick}<span class="t">{g.title}</span>
              </div>
            )}
            {g.files.map((f) => {
              const k = i++, own = ticks(g, f.matches), { on } = own;
              return (
                <div key={f.path} role="group" aria-label={`${f.path}${otherWords(otherOf?.(f.path))}`}>
                  <div id={`${id}-${k}`} class="fif-file" role="option" aria-selected={k === here} aria-checked={own.checked} aria-label={`${f.path}${otherWords(otherOf?.(f.path))}, ${on} of ${f.matches.length} ticked${host.unsaved(f.path) ? ", has unsaved edits, will not be saved" : ""}`} onClick={() => { setAt(k); flip(g, f.matches); }}>
                    {own.tick}
                    {fileRow(f.path, host.unsaved(f.path) && <span class="odd" title="This file has edits you have not saved. It is changed in its tab, and saving stays with you.">unsaved edits, won’t be saved</span>, on === f.matches.length ? on : `${on} of ${f.matches.length}`)}
                  </div>
                  {f.matches.map((m) => {
                    const r = i++, yes = isOn(g, m), words = m.next ?? next;
                    return (
                      <div key={m.id} id={`${id}-${r}`} class={`fif-hit rep-hit${yes ? "" : " off"}`} role="option" aria-selected={r === here} aria-checked={yes} aria-label={said(m, words)} onClick={() => { setAt(r); flip(g, [m]); }} onDblClick={() => onPick({ path: f.path, line: m.line, column: m.from + 1 })}>
                        <Tick on={yes} /><span class="ln">{m.line}</span>
                        <span class="tx">{before(m, words)}{m.old && <del>{m.old}</del>}{yes && words && <ins>{words}</ins>}{m.post}</span>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

/** The foot: Stop while it runs, Undo and Done after it, and before it the one button that does it. `after`: what else can be done once it is over. */
export function SheetFoot({ sheet, label, primary, after, hint, onRun, onClose }: { sheet: Sheet; label: string; primary: boolean; after?: ComponentChild; hint?: string; onRun(): void; onClose(): void }) {
  const { busy, ending, host, undo, n, go } = sheet;
  return (
    <div class="qo-foot rep-foot" ref={go}>
      {busy ? <><span class="hint">You can stop at any time. What is done stays done, and can be undone.</span><Button onClick={() => host.stop()}>Stop</Button></>
        : ending ? <><span class="hint">{hint ?? (ending.canUndo ? "Undo works on every file that still reads as it was left." : "")}</span>{after}{ending.canUndo && <Button onClick={undo}>Undo</Button>}<Button kind="primary" class="rep-main" onClick={onClose}>Done</Button></>
        : <><span class="hint keys"><Kbd>space</Kbd> tick <Kbd>↵</Kbd> open at line <Kbd>esc</Kbd> close</span><Button class="rep-main" kind={primary ? "primary" : ""} disabled={!n} onClick={onRun}>{label}</Button></>}
    </div>
  );
}
