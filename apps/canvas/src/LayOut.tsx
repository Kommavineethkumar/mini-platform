// "Lay out a note or table" (Labs, `labsOutAndBack`; useLayOut.tsx): choose one of the person's notes or a table of the workspace, see what
// would come, put it on the board.
//
// Two steps in one dialog. First a search field over the newest of both: the keyboard stays in the field and the list's row is named by
// `aria-activedescendant`, as in the command menu. An answer that comes after another word was typed is dropped, and Enter waits for the
// answer to what the field says. Then two papers behind a bar, as in "Bring both up to date" (CopySheet.tsx): the note or the table, the
// board, what pressing the one button does, and what stays where it is. Nothing is written before that press. A note or a table that is on
// this board already is shown there and never put on it twice. What each kind is made of is laySource.ts.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Icon, Select, Spinner } from "@mini/kit";
import { capacity } from "./collab";
import type { KeptKind } from "./copies";
import type { OtherLook } from "./copyWay";
import { agoWords, NOTE_WORDS, TABLE_WORDS } from "./copyWords";
import type { LayFound, LayKind, LayRow } from "./layList";
import { planEmpty, planSize } from "./layPlan";
import { noteSource, tableSource, type Chosen, type Laying } from "./laySource";
import { BOOK_WORDS, layBlocked, layCount, lookWords } from "./layWords";
import type { ShapeId } from "./model";
import "./copies.css";
import "./layOut.css";

/** Where a note or a table is on this board already: its frame, or null for the whole board. */
export interface HereAt { frame: ShapeId | null }
export interface LayOutProps {
  /** The note or table another app asked for (layAsk.ts): shown at once, in place of the list. */
  start?: { kind: KeptKind; id: string } | null;
  /** The board's name, said when the person came from another app and has more than one board; else "". */
  on?: string;
  readOnly: boolean;
  /** Other people can open this board. */
  shared: boolean;
  /** How many shapes are on it. */
  shapes: number;
  find(query: string): Promise<LayFound>;
  look(kind: KeptKind, id: string): Promise<OtherLook>;
  here(kind: KeptKind, id: string): Promise<HereAt | null>;
  /** Null when it is on the board. */
  put(laying: Laying): Promise<{ problem?: string; here?: HereAt } | null>;
  show(at: HereAt): void;
  openNotes(): void;
  /** Shows a file in Tables. */
  openTable(path: string): void;
  onClose(): void;
}

/** Typing rests this long before the other apps are asked. */
export const TYPING_MS = 200;
const KIND: Record<LayKind, { icon: "note" | "grid"; says: string }> = { note: { icon: NOTE_WORDS.icon, says: "Note" }, table: { icon: TABLE_WORDS.icon, says: "Table" }, book: { icon: TABLE_WORDS.icon, says: "Excel file" } };
const SUB: Record<LayKind, string> = { note: "Each heading becomes a frame, and each line a sticky note.", table: "Each row becomes a sticky note, in a frame with the others of its kind.", book: "" };

/** What it is called until it is read: a file by its name, a note only then. */
const startTitle = ({ kind, id }: { kind: KeptKind; id: string }): string => (kind === "table" ? (id.split("/").at(-1) ?? id).replace(/\.(?:csv|tsv)$/i, "") : "Your note");

export function LayOut(p: LayOutProps) {
  const [picked, setPicked] = useState<LayRow | null>(() => p.start ? { ...p.start, title: startTitle(p.start), words: "", at: 0 } : null), [query, setQuery] = useState(""), back = () => setPicked(null);
  return (
    <Dialog class="copy-sheet lay-out" title="Lay out a note or table" sub={picked ? SUB[picked.kind] || undefined : "Choose a note or a table to put on this board."} width={600} onClose={p.onClose} first=".canvas-cmd-input">
      {!picked ? <Choose find={p.find} openNotes={p.openNotes} query={query} setQuery={setQuery} pick={setPicked} />
        : picked.kind === "book" ? <Book key={picked.id} row={picked} openTable={p.openTable} back={back} />
          : <Preview key={`${picked.kind}:${picked.id}`} {...p} row={picked} kind={picked.kind} back={back} />}
    </Dialog>
  );
}

function Choose({ find, openNotes, query, setQuery, pick }: { query: string; setQuery(q: string): void; pick(row: LayRow): void } & Pick<LayOutProps, "find" | "openNotes">) {
  const [answer, setAnswer] = useState<{ q: string; found: LayFound } | null>(null), [at, setAt] = useState(0), [tries, setTries] = useState(0);
  const field = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null), id = useId(), asking = useRef(find);
  asking.current = find;
  const typed = query.trim(), waiting = answer?.q !== typed;
  useLayoutEffect(() => { field.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    let here = true;
    const ask = () => { void asking.current(typed).then((found) => { if (here) { setAnswer({ q: typed, found }); setAt(0); } }); };
    const t = typed ? setTimeout(ask, TYPING_MS) : void ask();
    return () => { here = false; clearTimeout(t); };
  }, [typed, tries]);
  // The rows before stay while the next answer is on its way, so the list does not blink with each letter.
  const found = answer?.found, rows = found?.is === "found" ? found.rows : [];
  useLayoutEffect(() => { const el = list.current?.children[at]; if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "nearest" }); }, [at, rows.length]);
  const choose = (i: number) => { const row = rows[i]; if (row) pick(row); };
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    const n = rows.length, to = { ArrowDown: at + 1, ArrowUp: at - 1 + n, Home: 0, End: n - 1 }[e.key];
    if (to !== undefined && n) { e.preventDefault(); setAt(to % n); }
    else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat && !waiting) choose(at); }
  };
  const failed = found?.is === "failed" && !waiting, none = found?.is === "found" && !rows.length && !waiting, but = found?.is === "found" ? found.but : undefined, now = Date.now();
  return (
    <>
      <input ref={field} class="canvas-cmd-input" type="text" role="combobox" autocomplete="off" autocapitalize="off" spellcheck={false} aria-label="Search your notes and tables" placeholder="Search your notes and tables"
        aria-expanded={rows.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={rows[at] ? `${id}-${at}` : undefined} value={query} onInput={(e) => setQuery(e.currentTarget.value)} onKeyDown={onKey} />
      <div ref={list} id={`${id}-list`} class="canvas-cmd-list lay-list" role="listbox" aria-label={answer?.q ? "Notes and tables found" : "Recent notes and tables"} aria-busy={waiting}>
        {rows.map((row, i) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard stays in the field, whose Enter picks the row it is on
          <div key={`${row.kind}:${row.id}`} id={`${id}-${i}`} role="option" tabIndex={-1} aria-selected={i === at ? "true" : "false"} class="canvas-cmd-row" onMouseDown={(e) => e.preventDefault()} onMouseMove={() => { if (i !== at) setAt(i); }} onClick={() => choose(i)}>
            <span class="lay-icon"><Icon name={KIND[row.kind].icon} size={14} /></span>
            <span class="canvas-cmd-label"><span class="lay-name">{row.title}</span>{row.words && <span class="lay-first">{row.words}</span>}</span>
            <span class="canvas-cmd-recent">{KIND[row.kind].says}{row.at > 0 && ` · ${agoWords(row.at, now)}`}</span>
          </div>
        ))}
      </div>
      <div class="lay-says" role="status">
        {!answer ? <span class="lay-wait"><Spinner size={12} label="" /> Looking for your notes and tables…</span>
          : failed ? found.why
            : none ? (answer.q ? `No note or table has “${answer.q}”. Try another word.${but ? ` ${but}` : ""}` : but ?? "There are no notes or tables yet. Write a note in Notes, or save a CSV file in this workspace’s folder.")
              : but || (found?.is === "found" && found.more && answer.q ? "More match. Add a word to find the one you mean."
                : <span class="sr-only">{rows.length === 1 ? "1 found" : `${rows.length} found`}</span>)}
      </div>
      {(failed || (none && but)) && <div><Button size="sm" onClick={() => { setTries(tries + 1); setAnswer(null); field.current?.focus(); }}>Try again</Button></div>}
      {none && !answer?.q && !but && <div><Button size="sm" onClick={openNotes}>Open Notes</Button></div>}
    </>
  );
}

/** An Excel file, found by its name: what to do with it. */
function Book({ row, openTable, back }: { row: LayRow; openTable(path: string): void; back(): void }) {
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => { box.current?.querySelector<HTMLElement>(".btn.primary")?.focus({ preventScroll: true }); }, []);
  return (
    <section ref={box} class="lay-preview" aria-label={row.title}>
      <div class="copy-bar">
        <span class="copy-bar-words"><strong>{row.title}</strong><span role="status">{BOOK_WORDS}</span></span>
        <Button kind="primary" onClick={() => openTable(row.id)}>Open in Tables</Button>
      </div>
      <div><Button kind="ghost" size="sm" onClick={back}>Choose another one</Button></div>
    </section>
  );
}

const first = (words: string): string => words.split("\n", 1)[0] ?? "";
function Preview({ row, kind, back, on, readOnly, shared, shapes, look, here, put, show, onClose }: LayOutProps & { row: LayRow; kind: KeptKind; back(): void }) {
  const [state, setState] = useState<{ look: OtherLook; here: HereAt | null } | null>(null), [tries, setTries] = useState(0), [chosen, setChosen] = useState<Chosen | null>(null);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null), working = useRef(false), box = useRef<HTMLElement>(null);
  useEffect(() => {
    let live = true;
    void Promise.all([look(kind, row.id), here(kind, row.id)]).then(([l, h]) => { if (live) setState({ look: l, here: h }); });
    return () => { live = false; };
  }, [tries]);
  // The field that had the keyboard is gone: the preview has it while the note or the table is read, then the button.
  useLayoutEffect(() => { (box.current?.querySelector<HTMLElement>(".btn.primary:not(:disabled)") ?? box.current)?.focus({ preventScroll: true }); }, [!state]);

  const now = state?.look.is === "read" ? state.look.now : null, source = useMemo(() => (now ? (kind === "note" ? noteSource(now) : tableSource(now)) : null), [now]);
  const laid = useMemo(() => (!source ? null : "trouble" in source ? source : source.plan(chosen ?? source.start)), [source, chosen]);
  const laying = laid && !("trouble" in laid) ? laid : null, trouble = laid && "trouble" in laid ? laid.trouble : null, plan = laying?.plan;
  const full = !!plan && capacity(shapes + planSize(plan) - 1).state === "full", blocked = plan ? layBlocked({ kind, readOnly, full, empty: planEmpty(plan), size: planSize(plan), choose: kind === "note" && (laying?.choices.length ?? 0) > 0 }) : trouble;
  const go = async () => {
    if (working.current || !laying || blocked) return;
    working.current = true;
    setBusy(true); setProblem(null);
    const answer = await put(laying);
    working.current = false;
    if (!answer) { onClose(); return; }
    setBusy(false);
    setProblem(answer.problem ?? null);
    if (answer.here && now) setState({ look: { is: "read", now }, here: answer.here });
  };
  const at = state?.here, title = plan?.title ?? row.title, choices = laid && !at && !readOnly ? laid.choices : [];
  const says = !state ? `Reading the ${kind}…` : at ? `This ${kind} is on this board already.` : laid ? blocked ?? (plan ? layCount(plan) : "") : state.look.is === "read" ? "" : lookWords(kind, state.look);
  const lines = plan ? [...plan.top.lines, ...plan.groups.flatMap((g) => [g.title, ...g.lines])] : [], notes = plan ? [...plan.top.lines, ...plan.groups.flatMap((g) => g.lines)] : [], cells = laying?.cells;
  /** A thing that is gone for good is not there on another try either. */
  const again = state && !laid && !(state.look.is === "gone" && !state.look.trash);
  return (
    <section ref={box} class="lay-preview" tabIndex={-1} aria-label={title}>
      <div class="copy-papers" aria-hidden="true">
        <div class="copy-paper copy-paper-board"><b>{title}</b>
          {cells ? <span class="copy-cells" style={{ gridTemplateColumns: `repeat(${Math.max(1, cells[0]?.length ?? 1)}, minmax(0, 1fr))` }}>{cells.flatMap((r, y) => r.map((c, x) => <i key={`${y}:${x}`} data-head={y ? undefined : ""}>{c}</i>))}</span>
            : lines.slice(0, 4).map((w, i) => <span key={i}>{first(w)}</span>)}
        </div>
        <div class="copy-paper copy-paper-other"><b>{title}</b><span class="copy-notes">{notes.slice(0, 4).map((w, i) => <i key={i}>{first(w)}</i>)}</span></div>
      </div>
      <div class="copy-bar">
        <span class="copy-bar-words"><strong>{title}</strong><span role="status">{says}{on && plan && !at && !blocked && <span class="copy-bar-tell">On the board “{on}”.</span>}{shared && plan && !at && !blocked && <span class="copy-bar-tell">Everyone on this board will see them.</span>}</span></span>
        {at ? <Button kind="primary" onClick={() => { onClose(); show(at); }}>Show it</Button>
          : state && !laid ? again && <Button kind="primary" onClick={() => { setState(null); setTries(tries + 1); }}>Try again</Button>
            : <Button kind="primary" busy={busy} disabled={busy || !plan || !!blocked} onClick={() => void go()}>{busy ? "Putting on the board…" : "Put on the board"}</Button>}
      </div>
      <ErrorNote error={problem} />
      {choices.length > 0 && (
        <div class="lay-choices">
          {choices.map((c, i) => <Select key={c.label} label={c.label} value={c.value} disabled={busy} onChange={(v) => setChosen(choices.map((x, k) => (k === i ? v : x.value)))} options={c.options} />)}
        </div>
      )}
      {laying && !at && !readOnly && laying.stays.length > 0 && <ul class="lay-stays">{laying.stays.map((s) => <li key={s}>{s}</li>)}</ul>}
      <div><Button kind="ghost" size="sm" disabled={busy} onClick={back}>Choose another one</Button></div>
    </section>
  );
}
