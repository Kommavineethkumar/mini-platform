// Two things to do with a second table: bring some of its columns here, or see what is different between the two. One dialog in two
// steps: which table, then a sentence that says how rows are matched and what came of it. The work is @mini/tables/match, done in
// small steps on this device, so the window goes on and closing the dialog stops it.
import { Button, Checkbox, Dialog, Icon, ProgressLine, Spinner, useDelayed } from "@mini/kit";
import type { FileSheet } from "@mini/tables";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { csvOf } from "./answerFile";
import type { Place } from "./api";
import type { OpenFile, SheetView } from "./desk";
import { FindFile } from "./FindFile";
import { useGoOn } from "./goOn";
import { fileNameOf } from "./made";
import { bestSheet, type Choice, likeScore, openOther, type Other, pairScore } from "./others";
import { type Compared, compareTables, CompareSentence, differenceRows, Differences, FewCells, foundWords, matchNotes, matchRows, MatchSentence, namesFor, type Older, type Pair, sharedColumns, type Steps, suggestKey, suggestPairs, unmatched } from "./parts";
import { basename, folderOf } from "./policy";
import { Row, useTables } from "./Start";
import { count } from "./words";

export type Bringing = "add" | "compare";
const stem = (name: string): string => name.replace(/\.[a-z]+$/i, "");

/** Work that is started again when `deps` change, and stopped when nobody waits for it. The last answer stays until the next one is there. */
function useWork<T>(go: ((o: Required<Steps>) => Promise<T>) | null, deps: readonly unknown[]): { value: T | undefined; busy: boolean; done: number; problem: string } {
  const [state, set] = useState<{ value: T | undefined; busy: boolean; done: number; problem: string }>({ value: undefined, busy: !!go, done: 0, problem: "" });
  useEffect(() => {
    if (!go) { set({ value: undefined, busy: false, done: 0, problem: "" }); return; }
    const stop = new AbortController();
    set((s) => ({ ...s, busy: true, done: 0, problem: "" }));
    go({ signal: stop.signal, onProgress: (done) => { if (!stop.signal.aborted) set((s) => (Math.abs(s.done - done) < 0.04 ? s : { ...s, done })); } }).then(
      (value) => { if (!stop.signal.aborted) set({ value, busy: false, done: 1, problem: "" }); },
      (e: unknown) => { if (!stop.signal.aborted) set({ value: undefined, busy: false, done: 0, problem: e instanceof Error ? e.message : String(e) }); },
    );
    return () => stop.abort();
  }, deps);
  return state;
}

export function Bring({ kind, place, file, view, taken, onClose, onDone }: { kind: Bringing; place: Place; file: OpenFile; view: SheetView; taken: boolean; onClose: () => void; /** Columns were added; the first of them stands here. */ onDone: (column: number) => void }) {
  const [choice, setChoice] = useState<Choice | null>(null), mine = view.shown;
  // The file stays readable for as long as it is the chosen one: the sheets of a workbook are read when they are asked for.
  const other = useWork(choice && ((o) => openOther(place, file, choice, o)), [choice]);
  const title = kind === "add" ? "Add columns from another table" : "Compare with another table";
  if (choice && other.value && !other.problem && !other.busy) {
    const Step = kind === "add" ? Add : Compare;
    return <Step key={file.id} title={title} place={place} file={file} mine={mine} rows={view.rows} other={other.value} canSave={!taken} onBack={() => setChoice(null)} onClose={onClose} onDone={onDone} />;
  }
  return <Chooser kind={kind} title={title} place={place} file={file} taken={taken} problem={other.problem} opening={choice && other.busy ? { done: other.done } : null} onChoose={setChoice} onStop={() => setChoice(null)} onClose={onClose}
    sub={kind === "add" ? `Choose the table that has what ${file.name} is missing.` : `Choose the table to compare ${file.name} with.`} />;
}

const FIRST = 8;
const wordsIn = (name: string): string[] => stem(name).toLowerCase().split(/[^\p{L}]+/u).filter((w) => w.length > 2);
function Chooser({ kind, title, sub, place, file, taken, problem, opening, onChoose, onStop, onClose }: { kind: Bringing; title: string; sub: string; place: Place; file: OpenFile; taken: boolean; problem: string; opening: { done: number } | null; onChoose: (c: Choice) => void; onStop: () => void; onClose: () => void }) {
  const { recent, look } = useTables(place, 0, taken), [words, setWords] = useState(""), [all, setAll] = useState(false), input = useRef<HTMLInputElement>(null), slow = useDelayed(!!opening, 250);
  const fits = (s: string): boolean => s.toLowerCase().includes(words.trim().toLowerCase());
  const open = place.desk.files.filter((f) => f !== file && f.status === "ready" && fits(f.name)), here = new Set(place.desk.files.map((f) => f.path).filter(Boolean)), sheets = (file.table?.sheets ?? []).map((s, index) => ({ index, name: s.name || `Sheet ${index + 1}` })).filter((s) => s.index !== file.sheet && fits(s.name));
  const lately = (recent ?? []).filter((r) => !here.has(r.path) && fits(r.path)), known = new Set((recent ?? []).map((r) => r.path));
  const rest = look.files.filter((f) => !known.has(f.path) && !here.has(f.path) && fits(f.path)), near = wordsIn(file.name), common = (f: { path: string }): number => wordsIn(basename(f.path)).filter((w) => near.includes(w)).length;
  // Two lists to compare are most often called alike: "Prices June" and "Prices July".
  const files = [...lately.map((r) => ({ path: r.path, unsaved: r.unsaved })), ...rest.map((f) => ({ path: f.path, unsaved: undefined }))].sort((a, b) => (kind === "compare" ? common(b) - common(a) : 0));
  const shown = all || words.trim() ? files : files.slice(0, FIRST), waiting = recent === null || (look.state === "looking" && !look.files.length), none = !open.length && !sheets.length && !files.length;
  // With a box to find one, typing is the quickest way: the keyboard starts there, and Down goes on to the files.
  const start = ".start-find .inp, .files-open", box = useStart(!none, start), many = files.length + open.length > FIRST || !!words, goOn = useGoOn(box, ".files-open");
  // The files of the workspace come a moment after the ones opened lately, and the box with them: from the first row, where nobody has moved yet, the keyboard goes up to it.
  useEffect(() => { if (many && document.activeElement && document.activeElement === box.current?.querySelector(".files-open")) box.current?.querySelector<HTMLElement>(".start-find .inp")?.focus({ preventScroll: true }); }, [many]);
  const computer = <><input ref={input} type="file" accept=".csv,.tsv,.xlsx" class="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => { const i = e.currentTarget, f = i.files?.[0]; i.value = ""; if (f) onChoose({ is: "computer", file: f }); }} /><Button onClick={() => input.current?.click()}>From this computer</Button></>;
  const body = () => opening ? <div class="bring bring-wait" role="status">{slow && <><Spinner size={18} label="" /><p>Opening the other table…</p>{opening.done > 0 && opening.done < 1 && <ProgressLine value={opening.done} color="var(--accent)" label="Opening the other table" style={{ width: 200 }} />}<Button onClick={onStop}>Stop</Button></>}</div> : (
    <div class="bring bring-choose" ref={box}>
      {problem && <p class="paste-error" role="alert">{problem}</p>}
      {many && <FindFile words={words} onWords={setWords} list=".bring" />}
      {sheets.length > 0 && <section aria-label="In this workbook"><h3>In this workbook</h3><ul class="files">{sheets.map((s) => <Pick key={s.index} name={s.name} note="Sheet" onPick={() => onChoose({ is: "sheet", index: s.index })} />)}</ul></section>}
      {open.length > 0 && <section aria-label="Open now"><h3>Open now</h3><ul class="files">{open.map((f) => <Pick key={f.id} name={f.name} note={f.made ? "Not saved yet" : folderOf(f.path)} onPick={() => onChoose({ is: "open", file: f })} />)}</ul></section>}
      {shown.length > 0 && <section aria-label="In this workspace"><h3>In this workspace</h3><ul class="files">{shown.map((f) => <Row key={f.path} path={f.path} time="" note={f.unsaved ? `${count(f.unsaved, "change")} not saved` : ""} onOpen={(path) => onChoose({ is: "file", path, unsaved: f.unsaved })} />)}</ul></section>}
      {files.length > shown.length && <button type="button" class="start-more" onClick={() => { goOn(); setAll(true); }}>Show {files.length - shown.length} more</button>}
      {none && !waiting && <p class="start-note" role="status">{words.trim() ? `No table has “${words.trim()}” in its name.` : "There is no other table in this workspace. Choose one from this computer."}</p>}
    </div>
  );
  return <Dialog title={title} sub={sub} width={720} first={start} onClose={onClose} footer={opening ? undefined : <>{computer}<span class="grow" /></>}>{body()}</Dialog>;
}
const Pick = ({ name, note, onPick }: { name: string; note: string; onPick: () => void }) => <li><button type="button" class="files-open" onClick={onPick} title={name}><Icon name="grid" size={15} /><span class="files-name">{name}</span><span class="files-folder">{note}</span></button></li>;

interface StepProps { title: string; place: Place; file: OpenFile; mine: FileSheet; rows: readonly number[]; other: Other; canSave: boolean; onBack: () => void; onClose: () => void; onDone: (column: number) => void }

/** Which sheet of the other table: the one that fits best, until the person chooses. */
function useSheet(p: StepProps, by: (signal: AbortSignal) => (theirs: FileSheet) => Promise<number>) {
  const [chosen, setChosen] = useState<number>();
  const sheet = useWork(({ signal }) => (chosen === undefined ? bestSheet(p.mine, p.other, by(signal), signal) : p.other.sheet(chosen).then((s) => ({ index: chosen, sheet: s }))), [p.mine, p.other, chosen]);
  // Of the workbook in front the sheet alone says which table it is.
  const { index } = sheet.value ?? {}, called = p.other.sheets.find((x) => x.index === index)?.name ?? "";
  return { ...sheet, called, name: p.other.own ? called : p.other.name, other: { name: p.other.own ? called : p.other.name, sheets: p.other.own ? [] : p.other.sheets, sheet: index, onSheet: setChosen } };
}
const Waiting = ({ words, done }: { words: string; done: number }) => { const slow = useDelayed(true, 250); return <div class="bring bring-wait" role="status">{slow && <><Spinner size={18} label="" /><p>{words}</p>{done > 0 && done < 1 && <ProgressLine value={done} color="var(--accent)" label={words} style={{ width: 200 }} />}</>}</div>; };
const Problem = ({ words }: { words: string }) => <div class="bring bring-wait" role="alert"><Icon name="warn" size={22} /><p>{words}</p></div>;
/** The other file has changes that are only kept here: what was read is what is on disk. */
const kept = (o: Other): ComponentChildren => (o.unsaved ? <p class="tb-notes">{o.name} has {count(o.unsaved, "change")} that {o.unsaved === 1 ? "is" : "are"} not saved. {o.unsaved === 1 ? "It is" : "They are"} left out here.</p> : null);

/** Once there is something to choose the keyboard goes to it, unless the person went somewhere meanwhile. */
function useStart(ready: boolean, to = ".tb-word") {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ready) return;
    const go = () => { const at = document.activeElement; if (!at || at === document.body || at.closest(".df") || at.matches(".mini-dialog")) box.current?.querySelector<HTMLElement>(to)?.focus({ preventScroll: true }); };
    go();
    // The dialog of the step before gives the keyboard back as it goes, which may be after this.
    const again = setTimeout(go, 80);
    return () => clearTimeout(again);
  }, [ready]);
  return box;
}

/** Columns ticked to begin with: all of a few, or the first two of many. */
const FEW = 3;
function Add(p: StepProps) {
  const { mine, other: o, place: { desk } } = p, s = useSheet(p, (signal) => pairScore(mine, o.name, signal)), theirs = s.value?.sheet;
  const [pair, setPair] = useState<Pair | null>(null), [ticked, setTicked] = useState<ReadonlySet<number>>(new Set()), [lost, setLost] = useState(false), [adding, setAdding] = useState(false);
  const best = useWork(theirs ? (w) => suggestPairs(mine, theirs, { ...w, file: o.sheets.length > 1 || o.own ? s.called : o.name }) : null, [mine, theirs]);
  const start = (at: Pair | null): void => {
    setPair(at); setLost(false);
    if (!theirs || !at) return;
    const have = new Set(mine.columns.map((c) => c.name.trim().toLowerCase())), rest = theirs.columns.flatMap((c, i) => (i === at.theirs || have.has(c.name.trim().toLowerCase()) ? [] : [i]));
    setTicked(new Set(rest.length > FEW ? rest.slice(0, 2) : rest));
  };
  useEffect(() => { if (best.value && theirs) start(best.value[0]?.pair ?? null); }, [best.value]);
  // Another column of this table goes with another one there: the best for it is looked up, and the one that was pressed stays.
  const choose = (next: Pair, pressed: "mine" | "theirs"): void => {
    setPair(next); setLost(false);
    if (pressed === "mine" && theirs) void suggestPairs(mine, theirs, { mine: next.mine }).then((l) => { const [b] = l; if (b && b.hits > 0) setPair((now) => (now === next ? b.pair : now)); }, () => { /* the pair stays as it was put */ });
  };
  const m = useWork(theirs && pair && theirs.columns[pair.theirs] ? (w) => matchRows(mine, theirs, pair, w) : null, [mine, theirs, pair]), found = m.value, without = useMemo(() => (found ? unmatched(found) : []), [found]);
  const box = useStart(!!found), problem = s.problem || best.problem || m.problem, columns = theirs ? [...ticked].filter((c) => c < theirs.columns.length).sort((a, b) => a - b) : [];
  const names = useMemo(() => (theirs ? namesFor(mine, theirs, columns, o.own ? s.called : stem(o.name)) : []), [theirs, ticked]);
  // A new column of a workbook has no format of its own yet, and only plain figures can do without one (ui/tables, xlsxCells.ts, store).
  const asText = p.file.table?.kind === "xlsx" && columns.some((c) => { const col = theirs?.columns[c]; return col?.kind === "date" || (col?.kind === "number" && !!(col.look.prefix || col.look.suffix)); });
  const add = async (): Promise<void> => {
    if (!theirs || !found || !columns.length || adding) return;
    setAdding(true);
    const said = columns.length < 3 ? names.join(" and ") : count(columns.length, "column");
    const at = await desk.bringColumns(names, (row, i) => { const r = found.to[row] ?? -1; return r < 0 ? "" : theirs.text(r, columns[i] ?? 0); }, { words: `Added ${said}`, lost: without.length });
    setAdding(false);
    if (at !== null) p.onDone(at);
    p.onClose();
  };
  const flip = (c: number, on: boolean): void => setTicked((t) => { const next = new Set(t); if (on) next.add(c); else next.delete(c); return next; });
  // The rows as the person sees them, or the ones without a match: enough to recognise them by, then what comes.
  const lead = pair ? [...new Set([0, pair.mine])] : [], few = lost ? without : p.rows.slice(0, 5);
  const body = () => {
    if (problem) return <Problem words={problem} />;
    if (!theirs || !pair || !found) return best.value && !best.value.length ? <Problem words={`${o.name} has no columns to add.`} /> : <Waiting words="Looking for the columns that go together…" done={theirs ? (pair ? m.done : best.done) : s.done} />;
    return (
      <div class="bring" ref={box}>
        <MatchSentence mine={mine} theirs={theirs} name={p.file.name} other={s.other} pair={pair} onPair={choose} />
        <div class="bring-found" aria-busy={m.busy}>
          <p role="status"><b class="num">{foundWords(found, mine.rows)}</b>{without.length > 0 && found.found > 0 && <button type="button" class="bring-link" aria-pressed={lost} onClick={() => setLost(!lost)}>{lost ? "Show the first rows" : without.length === 1 ? "Show the row without one" : `Show the ${without.length.toLocaleString("en-US")} without one`}</button>}</p>
          <p class="tb-notes">{matchNotes(mine, theirs, found, s.name).join(" ")}</p>
          {kept(o)}
        </div>
        {found.found > 0 && <div class="bring-two">
          <fieldset class="bring-ticks"><legend>Columns to add</legend>
            <div class={`bring-list${theirs.columns.length > 9 ? " long" : ""}`}>{theirs.columns.map((c, i) => i !== pair.theirs && <Checkbox key={i} checked={ticked.has(i)} onChange={(v) => flip(i, v)} label={c.name} />)}</div>
          </fieldset>
          <div class="bring-look"><h3>{lost ? `Without a match in ${s.name}` : "How it will look"}</h3>
            <FewCells label={lost ? "Rows without a match" : "The first rows with the new columns"} rows={few} columns={[...lead.map((c) => ({ name: mine.columns[c]?.name ?? "", kind: mine.columns[c]?.kind })), ...(lost ? mine.columns.map((c, i) => ({ c, i })).filter(({ i }) => !lead.includes(i)).slice(0, 3).map(({ c }) => ({ name: c.name, kind: c.kind })) : columns.map((c, i) => ({ name: names[i] ?? "", kind: theirs.columns[c]?.kind, fresh: true })))]}
              cell={(r, i) => { const own = lead[i]; if (own !== undefined) return mine.text(r, own); if (lost) { const others = mine.columns.map((_, c) => c).filter((c) => !lead.includes(c)); return mine.text(r, others[i - lead.length] ?? 0); } const at = found.to[r] ?? -1; return at < 0 ? "" : theirs.text(at, columns[i - lead.length] ?? 0); }} />
            {!lost && asText && <p class="tb-notes">In an Excel file, dates and amounts with a sign are added as text.</p>}
          </div>
        </div>}
      </div>
    );
  };
  return (
    <Dialog title={p.title} width={720} first=".tb-word" onClose={p.onClose} footer={<><Button kind="ghost" onClick={p.onBack}>Choose another table</Button><span class="grow" />
      <Button kind="primary" disabled={!found?.found || m.busy || !columns.length || !!problem} busy={adding} onClick={() => void add()}>{columns.length ? `Add ${count(columns.length, "column")}` : "Add columns"}</Button></>}>{body()}</Dialog>
  );
}

function Compare(p: StepProps) {
  const { mine, other: o, place: { desk }, file } = p, own = file.table?.sheets[file.sheet]?.name ?? "", s = useSheet(p, () => likeScore(mine, own)), theirs = s.value?.sheet;
  // A pair, null for whole rows, or undefined while the best way is looked for.
  const [key, setKey] = useState<Pair | null | undefined>(undefined), [turned, setTurned] = useState(false), [saving, setSaving] = useState(false);
  const best = useWork(theirs ? async (w) => ({ key: await suggestKey(mine, theirs, w) }) : null, [mine, theirs]);
  useEffect(() => { setKey(undefined); }, [theirs]);
  useEffect(() => { if (best.value) setKey(best.value.key); }, [best.value]);
  const c = useWork<Compared>(theirs && key !== undefined && (!key || theirs.columns[key.theirs]) ? (w) => compareTables(mine, theirs, key, w) : null, [mine, theirs, key]), found = c.value;
  const names = o.own ? { mine: own || file.name, theirs: s.called } : { mine: file.name, theirs: o.name };
  // The table in front is taken for the later one, unless the other file was changed after it, or its sheet stands further right.
  const later = o.own ? (s.value?.index ?? 0) > file.sheet : file.stamp.mtime > 0 && o.mtime > file.stamp.mtime, older: Older = later !== turned ? "mine" : "theirs", late = older === "mine" ? "theirs" : "mine";
  const box = useStart(!!found), problem = s.problem || best.problem || c.problem, any = !!found && found.shared.length > 0 && found.mine.length + found.theirs.length + found.changed.mine.length > 0;
  const save = async (): Promise<void> => {
    if (!theirs || !found || saving) return;
    setSaving(true);
    const lines = await differenceRows(mine, theirs, found, older).catch(() => null);
    if (lines) await desk.saveBeside(file, `${fileNameOf(`${stem(names[late])} compared with ${stem(names[older])}`)}.csv`, csvOf(lines), "files");
    setSaving(false);
  };
  const body = () => {
    if (problem) return <Problem words={problem} />;
    if (!theirs || key === undefined || !found) return <Waiting words="Comparing the two tables…" done={!theirs ? s.done : key === undefined ? best.done * 0.6 : 0.6 + c.done * 0.4} />;
    return (
      <div class="bring" ref={box} aria-busy={c.busy}>
        <CompareSentence mine={mine} theirs={theirs} shared={sharedColumns(mine, theirs).shared} from={names[older]} to={names[late]} other={s.other} pair={key} onPair={setKey} onSwap={() => setTurned(!turned)} />
        {kept(o)}
        <Differences mine={mine} theirs={theirs} found={found} older={older} names={names} />
      </div>
    );
  };
  return (
    <Dialog title={p.title} width={720} first=".tb-word" onClose={p.onClose} footer={<><Button kind="ghost" onClick={p.onBack}>Choose another table</Button><span class="grow" />{any && p.canSave && <Button busy={saving} disabled={c.busy} onClick={() => void save()}>Save the differences</Button>}<Button kind="primary" onClick={p.onClose}>Done</Button></>}>{body()}</Dialog>
  );
}
