import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChild } from "preact";
import { Button, EmptyPanel, Icon, Kbd, Spinner, useFocusScope, formatShortcut, useExit } from "@mini/kit";
import { fileIcon } from "./fileIcon";
import { LookEverywhere, nothingWords, OfProject, otherWords, WhereToLook } from "./desk/FindViews";
import { type Finding, inScope, withinOf } from "./desk/finding";
import { useGiveBack } from "./keyboard";
import { basename, dirname } from "./paths";
import { memoryFor, rowOf, type FindMemory } from "./findMemory";
import { fileStep, MIN_QUERY, flatten, matchInSight, type ResultTarget, type SearchOptions, type SearchResult } from "./search";
import { patternProblem } from "./pattern/model";
import { PatternStop } from "./pattern/run";
import { ReplacePane } from "./replace/ReplacePane";
import { useReplaceState } from "./replace/Sheet";
import type { ReplaceHost } from "./replace/useReplaceFiles";

/** `text` with the matched ranges marked. Built from text nodes only. */
export function Marked({ text, ranges }: { text: string; ranges: [number, number][] }) {
  const out: ComponentChild[] = [];
  let at = 0;
  for (const [s, e] of ranges) { if (s > at) out.push(text.slice(at, s)); out.push(<mark>{text.slice(s, e)}</mark>); at = e; }
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
/** Where the results came from: a technical detail, so it waits in the status line's tooltip. */
const sourceNote = (source: SearchResult["source"], within?: string) => source === "files" ? "Searched by Files, unsaved edits included" : `Scanned ${within ? "the project’s folder" : "the workspace folder"}, unsaved edits included`;
/** What was found. Files found by their name alone are not "0 matching lines". */
const linesIn = (r: SearchResult) => !r.total && r.groups.length ? `${plural(r.groups.length, "file", "files")} by name` : `${plural(r.total, "matching line", "matching lines")} in ${plural(r.groups.length, "file", "files")}`;
/** How long nothing being found stands before the rest of the workspace is counted. */
const ELSE_MS = 400;
/** Rows a Page Up or Page Down goes. */
export const PAGE = 10;

/**
 * `held`: the folder was taken back on Mini's map (accessTaken.ts `folderTakenLine`). Nothing is searched, an answer begun
 * before is dropped, and the results show that one calm line with Open in Library (`onLibrary`). Once it is put back, the
 * search runs again for what is typed.
 * `memory`: where the person was in the last list (findMemory.ts), so opening the panel again with the same search goes back there.
 * `desk`: the projects of the workspace (Labs, ./desk/finding.ts): where to look, and which project a file found is in.
 * `folder`: look in this folder only (its own menu in the file list); `onFolder` is the way out of it.
 * `replace`: Replace in every file (Labs, ./replace), only while its switch is on.
 */
export function FindInFiles({ initial = "", memory, run, folder, onFolder, replace, desk, held, onLibrary, onQuery, onPick, onClose }: {
  initial?: string;
  memory?: { current: FindMemory | null };
  folder?: string;
  onFolder?(): void;
  replace?: ReplaceHost;
  desk?: Finding;
  held?: string;
  onLibrary?(): void;
  run(query: string, opts: SearchOptions, cancelled: () => boolean): Promise<SearchResult | null>;
  onQuery?(query: string): void;
  onPick(target: ResultTarget): void;
  onClose(): void;
}) {
  const back = useRef(memoryFor(memory?.current, initial));
  const [criteria, paintCriteria] = useState({ q: initial, caseSensitive: back.current?.caseSensitive ?? false, wholeWord: back.current?.wholeWord ?? false, regex: back.current?.regex ?? false });
  const currentCriteria = useRef(criteria);
  const { q, caseSensitive, wholeWord, regex } = criteria;
  /** What is wrong with the pattern as it stands: said under the field, and nothing is looked for. */
  const wrong = regex && q.trim().length >= MIN_QUERY ? patternProblem(q) : null;
  const [composition, setComposition] = useState<string | null>(null);
  const composing = useRef(false);
  const deferredSearch = useRef(false);
  const [answer, setAnswer] = useState<{ seq: number; within: string | undefined; result: SearchResult } | null>(null);
  const scope = folder ? null : desk?.scope, within = folder || withinOf(scope);
  /** Files whose lines are put away, by a press on their name, until another search. */
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null), [again, setAgain] = useState(true);
  const [i, renderSelection] = useState(0);
  const selection = useRef(0);
  const setI = (next: number) => { selection.current = next; renderSelection(next); };
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  // Tab goes round the field, Match case and Retry, never on into the page behind the panel.
  const root = useRef<HTMLDivElement>(null);
  useExit(root);
  useFocusScope(root, { trap: true, autofocus: false, restore: false });
  useGiveBack(root);
  const retired = useRef(false);
  const seq = useRef(0);
  const renderedSeq = seq.current;
  /** Whether the list is of what is asked for now, and of where it is asked for: Replace works on nothing else. */
  const current = answer?.seq === seq.current && answer.within === within;
  const res = composition === null && current ? answer.result : null;
  const fold = (path: string, shut = !closed.has(path)) => {
    if (closed.has(path) === shut || !res) return;
    const next = new Set(closed), on = targets[selected];
    if (shut) next.add(path); else next.delete(path);
    setClosed(next);
    setI(rowOf(flatten(res.groups, next), on)); // the row the person was on, or the file it went into
  };
  const invalidate = () => { seq.current++; setErr(null); };
  const changeCriteria = (change: Partial<typeof criteria>) => {
    invalidate();
    back.current = null;
    currentCriteria.current = { ...currentCriteria.current, ...change };
    paintCriteria(currentCriteria.current);
  };
  const changeQuery = (next: string) => { if (next !== currentCriteria.current.q) changeCriteria({ q: next }); };
  const pick = (target: ResultTarget) => {
    if (retired.current || composing.current || answer?.seq !== seq.current || answer.within !== within) return;
    retired.current = true;
    onPick(target);
  };

  const [replaceOpen, setReplaceOpen] = useState(replace?.memory.open ?? false);
  const replaceBusy = !!useReplaceState(replace).busy;
  const [listAsked, askList] = useState(0);
  const replacing = !!replace && replaceOpen && !held;

  const retry = () => {
    if (!err || retired.current || composing.current || seq.current !== renderedSeq) return;
    changeCriteria({});
    input.current?.focus({ preventScroll: true });
  };

  const dismiss = () => {
    if (retired.current || replace?.state().busy) return;
    retired.current = true;
    seq.current++;
    onClose();
  };

  useEffect(() => { input.current?.focus(); input.current?.select(); return () => { seq.current++; }; }, []);

  const heldNow = !!held, withTexts = !!replace;
  useEffect(() => {
    const mine = ++seq.current;
    onQuery?.(q);
    if (heldNow || q.trim().length < MIN_QUERY || wrong) { setAnswer(null); setBusy(false); setErr(null); return; }
    setBusy(true);
    const id = setTimeout(() => {
      if (retired.current || seq.current !== mine) return;
      if (composing.current) { deferredSearch.current = true; return; }
      run(q, { caseSensitive, ...(wholeWord ? { wholeWord } : {}), ...(regex ? { regex } : {}), ...(withTexts ? { keepTexts: true } : {}), ...(within === undefined ? {} : { within }) }, () => seq.current !== mine)
        .then((r) => { if (seq.current !== mine || !r) return; setAnswer({ seq: mine, within, result: r }); setClosed(new Set()); setI(rowOf(flatten(r.groups), back.current?.at)); back.current = null; setErr(null); setBusy(false); })
        .catch((e) => { if (seq.current !== mine) return; setErr(e instanceof Error ? e.message : String(e)); setAgain(!(e instanceof PatternStop)); setBusy(false); });
    }, 250);
    return () => clearTimeout(id);
  }, [criteria, heldNow, withTexts, within, scope?.project.id]);

  // Nothing in the project: how much there is elsewhere, once the typing has stopped. Only while Files does the finding: without it
  // that is a read of the whole workspace, which is for the person to ask for.
  const [elsewhere, setElsewhere] = useState<{ of: SearchResult; words: string } | null>(null);
  useEffect(() => {
    if (within === undefined || !res || res.groups.length || res.source !== "files" || q.trim().length < MIN_QUERY) return;
    let here = true;
    const id = setTimeout(() => { run(q, { caseSensitive, ...(wholeWord ? { wholeWord } : {}), ...(regex ? { regex } : {}) }, () => !here).then((r) => {
      if (here && r) setElsewhere({ of: res, words: r.groups.length ? linesIn(r) : r.truncated ? "" : "Nothing elsewhere either" });
    }).catch(() => {}); }, ELSE_MS);
    return () => { here = false; clearTimeout(id); };
  }, [res]);

  const targets = useMemo(() => (res ? flatten(res.groups, closed) : []), [res, closed]);
  const indexOf = (index: number) => targets.length ? Math.max(0, Math.min(index, targets.length - 1)) : -1;
  const selected = indexOf(i);
  const activeId = selected < 0 ? undefined : `${listId}-${selected}`;
  useEffect(() => { const at = targets[selected]; if (memory && at) memory.current = { query: q, caseSensitive, ...(wholeWord ? { wholeWord } : {}), ...(regex ? { regex } : {}), ...(folder ? { folder } : {}), at }; }, [targets, selected]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [activeId, res]);

  // How many letters of a line fit beside its number, so the text found is in sight in a narrow window too.
  const [room, setRoom] = useState(Infinity);
  useLayoutEffect(() => {
    const row = list.current?.querySelector<HTMLElement>(".fif-hit .tx"), letter = row && parseFloat(getComputedStyle(row).fontSize) * 0.61;
    if (row && letter && list.current) setRoom(Math.max(12, Math.floor((list.current.getBoundingClientRect().right - row.getBoundingClientRect().left) / letter) - 3));
  }, [res]);

  const key = (e: KeyboardEvent) => {
    if (retired.current || e.defaultPrevented || composing.current || e.isComposing || e.keyCode === 229) return;
    const index = indexOf(selection.current);
    if (e.key === "Escape") { e.preventDefault(); if (e.repeat) return; if (replace?.state().busy) replace.stop(); else dismiss(); }
    else if (replacing) { if (e.target === input.current && (e.key === "ArrowDown" || e.key === "Enter")) { e.preventDefault(); askList((n) => n + 1); } }
    else if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); if (index >= 0) setI(fileStep(targets, index, e.key === "ArrowDown" ? 1 : -1)); }
    else if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); const at = targets[index]; if (at) fold(at.path, e.key === "ArrowLeft"); }
    else if (e.key === "PageDown" || e.key === "PageUp") { e.preventDefault(); if (index >= 0) setI(indexOf(index + (e.key === "PageDown" ? PAGE : -PAGE))); }
    else if (e.key === "ArrowDown") { e.preventDefault(); if (index >= 0) setI(indexOf(index + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); if (index >= 0) setI(indexOf(index - 1)); }
    else if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") { e.preventDefault(); if (e.repeat) return; const t = targets[index]; if (t) pick(t); }
  };

  const short = q.trim().length < MIN_QUERY;
  const status = composition !== null || held ? "" : short ? `Type at least ${MIN_QUERY} characters.`
    : wrong ?? err ? wrong ?? err
    : busy && !res ? "Searching…"
    : !res ? ""
    : !res.groups.length ? (res.truncated ? "No matches in the files searched. Some files weren’t searched." : `No results for ${nothingWords(q, scope, caseSensitive, wholeWord, folder, regex)}`)
    : `${linesIn(res)}${res.truncated ? ". There may be more. Type more to narrow it down." : ""}`;

  const toField = () => input.current?.focus({ preventScroll: true });
  const offerAll = scope && !scope.everywhere && res && !res.groups.length && !short && !held && !err
    ? <LookEverywhere scope={scope} found={elsewhere?.of === res ? elsewhere.words : null} onLook={toField} /> : null;
  const statusLine = <div id={`${listId}-says`} class={`fif-status${(err || wrong) && !short && !held ? " err" : ""}`} role="status" aria-live="polite" title={res && !short ? sourceNote(res.source, within) : undefined}>{status}</div>;

  let row = 0;
  return (
    <>
      <div class="qo-scrim" aria-hidden="true" onClick={dismiss} />
      <div ref={root} class="qo fif" role="dialog" aria-label="Find in files" onKeyDown={key}>
        <div class="qo-in">
          {busy ? <Spinner size={14} color="var(--muted)" /> : <Icon name="search" size={14} />}
          <input ref={input} role="combobox" aria-expanded={!replacing} aria-controls={listId} aria-activedescendant={replacing ? undefined : activeId} aria-label="Find in files" placeholder={folder ? `Find text in ${folder}` : scope && within !== undefined ? `Find text ${inScope(scope.project)}` : "Find text in the workspace folder"} disabled={replaceBusy} value={composition ?? q} aria-invalid={wrong ? true : undefined} aria-describedby={wrong ? `${listId}-says` : undefined} spellcheck={false} autocomplete="off"
            onCompositionStart={(e) => { composing.current = true; setComposition(e.currentTarget.value); }}
            onCompositionEnd={(e) => {
              const next = e.currentTarget.value;
              const deferred = deferredSearch.current;
              composing.current = false; deferredSearch.current = false; setComposition(null);
              if (next !== currentCriteria.current.q) changeQuery(next);
              else if (deferred) changeCriteria({});
            }}
            onInput={(e) => { const next = e.currentTarget.value; if (composing.current) setComposition(next); else changeQuery(next); }} />
          <Button size="sm" kind="ghost" pressed={caseSensitive} title="Match case" label="Match case" disabled={composition !== null || replaceBusy} onClick={() => { if (!composing.current) changeCriteria({ caseSensitive: !currentCriteria.current.caseSensitive }); }}>Aa</Button>
          <Button size="sm" kind="ghost" class="fif-word" pressed={wholeWord} title="Whole word" label="Whole word" disabled={composition !== null || replaceBusy} onClick={() => { if (!composing.current) changeCriteria({ wholeWord: !currentCriteria.current.wholeWord }); }}><span>ab</span></Button>
          <Button size="sm" kind="ghost" pressed={regex} title="Regex: find by a pattern" label="Regex" disabled={composition !== null || replaceBusy} onClick={() => { if (!composing.current) changeCriteria({ regex: !currentCriteria.current.regex }); }}>.*</Button>
          {replace && !held && <Button size="sm" kind="ghost" disabled={replaceBusy} expanded={replacing} icon={replacing ? "down" : "right"} title={replacing ? "Hide Replace" : "Replace what is found, in every file"} onClick={() => { replace.memory.open = !replaceOpen; setReplaceOpen(!replaceOpen); }}>Replace</Button>}
        </div>
        {scope && !held && <WhereToLook scope={scope} disabled={composition !== null || replaceBusy} onLook={toField} />}
        {folder && !held && <div class="fif-in"><Icon name="folder" size={13} /><span>In <bdi>{folder}</bdi></span>{onFolder && <Button size="sm" kind="ghost" disabled={composition !== null || replaceBusy} onClick={() => { onFolder(); toField(); }}>Look everywhere</Button>}</div>}
        {!replacing && <>{statusLine}{offerAll}</>}
        {held && <EmptyPanel size="compact" icon="lock" title={held} attrs={{ "data-access-taken": "find-in-files" }} action={onLibrary ? { label: "Open in Library", onClick: onLibrary } : undefined} />}
        {!held && err && again && !short && composition === null && <div class="fif-status"><Button size="sm" onClick={retry}>Retry search</Button></div>}
        {!held && !err && !short && !replacing && (caseSensitive || wholeWord || regex) && res && !res.groups.length && <div class="fif-status"><Button size="sm" onClick={() => { input.current?.focus({ preventScroll: true }); changeCriteria({ caseSensitive: false, wholeWord: false, regex: false }); }}>{`Search without ${+caseSensitive + +wholeWord + +regex > 1 ? "them" : regex ? "Regex" : wholeWord ? "Whole word" : "Match case"}`}</Button></div>}
        {!held && !err && !wrong && !short && !replacing && q !== q.trim() && res && !res.groups.length && <div class="fif-status"><Button size="sm" onClick={() => { input.current?.focus({ preventScroll: true }); changeCriteria({ q: q.trim() }); }}>Search without the space around it</Button></div>}
        {replacing ? <ReplacePane host={replace} res={short || !res?.texts ? null : res} query={q} caseSensitive={caseSensitive} wholeWord={wholeWord} regex={regex} otherOf={desk?.otherOf} focusList={listAsked} onPick={pick} onAgain={() => changeCriteria({})} onClose={dismiss}>{!res?.groups.length && <>{statusLine}{offerAll}</>}</ReplacePane> : <>
        <div ref={list} class="qo-list" id={listId} role="listbox" aria-label="Results">
          {!short && res?.groups.map((g) => {
            const name = basename(g.path), dir = dirname(g.path), of = desk?.otherOf(g.path);
            if (g.nameOnly) {
              const n = row++;
              return (
                <div key={g.path} id={`${listId}-${n}`} class="fif-file pick" role="option" aria-selected={n === selected} onMouseMove={() => setI(n)} onClick={() => pick({ path: g.path, line: 1, column: 1 })}>
                  <Icon name={fileIcon(name)} size={14} /><span class="n">{name}</span><span class="d">{dir}</span><OfProject of={of} /><span class="c">name matches</span>
                </div>
              );
            }
            const shut = closed.has(g.path), lines = `${g.hits.length}${g.more ? "+" : ""}`;
            if (shut) {
              const n = row++;
              return (
                <div key={g.path} id={`${listId}-${n}`} class="fif-file head shut" role="option" aria-selected={n === selected} aria-label={`${g.path}${otherWords(of)}, ${lines} matching ${g.hits.length === 1 ? "line" : "lines"} put away`} title="Show its lines" onMouseMove={() => setI(n)} onClick={() => fold(g.path)}>
                  <Icon name="right" size={10} /><Icon name={fileIcon(name)} size={14} /><span class="n">{name}</span><span class="d">{dir}</span><OfProject of={of} /><span class="c">{lines}</span>
                </div>
              );
            }
            return (
              <div key={g.path} role="group" aria-label={`${g.path}${otherWords(of)}`}>
                <div class="fif-file head" aria-hidden="true" title="Put its lines away" onClick={() => fold(g.path)}><Icon name="down" size={10} /><Icon name={fileIcon(name)} size={14} /><span class="n">{name}</span><span class="d">{dir}</span><OfProject of={of} /><span class="c">{lines}</span></div>
                {g.hits.map((h) => {
                  const n = row++;
                  return (
                    <div key={h.line} id={`${listId}-${n}`} class="fif-hit" role="option" aria-selected={n === selected} aria-label={`${g.path}${otherWords(of)} line ${h.line}: ${h.text}`} onMouseMove={() => setI(n)} onClick={() => pick({ path: g.path, line: h.line, column: h.col })}>
                      <span class="ln">{h.line}</span><span class="tx"><Marked {...matchInSight(h.text, h.ranges, room)} /></span>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
        <div class="qo-foot" title={`${formatShortcut("Alt+Down")} next file · ${formatShortcut("Alt+Left")} put its lines away · ${formatShortcut("Alt+Right")} show them`}><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> open at line <Kbd>esc</Kbd> close</div></>}
      </div>
    </>
  );
}
