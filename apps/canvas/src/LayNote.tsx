// "Lay out a note" (Labs, `labsOutAndBack`; useLayNote.tsx): choose one of the person's notes, see what would come, put it on the board.
//
// Two steps in one dialog. First a search field over the newest notes: the keyboard stays in the field and the list's row is named by
// `aria-activedescendant`, as in the command menu. An answer that comes after another word was typed is dropped, and Enter waits for the
// answer to what the field says. Then two papers behind a bar, as in "Bring both up to date" (CopySheet.tsx): the note, the board, what
// pressing the one button does, and what stays in the note. Nothing is written before that press. A note that is on this board already is
// shown there and never put on it twice.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Select, Spinner } from "@mini/kit";
import { capacity } from "./collab";
import { agoWords } from "./copyWords";
import { layBlocked, layCount, layStays, lookWords, REST_STAYS } from "./layWords";
import type { ShapeId } from "./model";
import type { NoteRow, NotesFound } from "./noteList";
import type { NoteLook, NoteNow } from "./notesLink";
import { headingsOf, planEmpty, planNote, planSize, readForBoard, type NotePlan } from "./noteToBoard";
import "./copies.css";
import "./layNote.css";

/** Where a note is on this board already: its frame, or null for the whole board. */
export interface HereAt { frame: ShapeId | null }
export interface LayNoteProps {
  readOnly: boolean;
  /** Other people can open this board. */
  shared: boolean;
  /** How many shapes are on it. */
  shapes: number;
  find(query: string): Promise<NotesFound>;
  look(id: string): Promise<NoteLook>;
  here(id: string): Promise<HereAt | null>;
  /** Null when it is on the board. */
  put(note: NoteNow, plan: NotePlan): Promise<{ problem?: string; here?: HereAt } | null>;
  show(at: HereAt): void;
  openNotes(): void;
  onClose(): void;
}

/** Typing rests this long before Notes is asked. */
export const TYPING_MS = 200;
const ALL = "";

export function LayNote(p: LayNoteProps) {
  const [picked, setPicked] = useState<NoteRow | null>(null), [query, setQuery] = useState("");
  return (
    <Dialog class="copy-sheet lay-note" title="Lay out a note" sub={picked ? "Each heading becomes a frame, and each line a sticky note." : "Choose a note to put on this board."} width={600} onClose={p.onClose} first=".canvas-cmd-input">
      {picked ? <Preview key={picked.id} {...p} row={picked} back={() => setPicked(null)} /> : <Choose find={p.find} openNotes={p.openNotes} query={query} setQuery={setQuery} pick={setPicked} />}
    </Dialog>
  );
}

function Choose({ find, openNotes, query, setQuery, pick }: { query: string; setQuery(q: string): void; pick(row: NoteRow): void } & Pick<LayNoteProps, "find" | "openNotes">) {
  const [answer, setAnswer] = useState<{ q: string; found: NotesFound } | null>(null), [at, setAt] = useState(0), [tries, setTries] = useState(0);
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
  const failed = found?.is === "failed" && !waiting, none = found?.is === "found" && !rows.length && !waiting, now = Date.now();
  return (
    <>
      <input ref={field} class="canvas-cmd-input" type="text" role="combobox" autocomplete="off" autocapitalize="off" spellcheck={false} aria-label="Search your notes" placeholder="Search your notes"
        aria-expanded={rows.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={rows[at] ? `${id}-${at}` : undefined} value={query} onInput={(e) => setQuery(e.currentTarget.value)} onKeyDown={onKey} />
      <div ref={list} id={`${id}-list`} class="canvas-cmd-list lay-list" role="listbox" aria-label={answer?.q ? "Notes found" : "Recent notes"} aria-busy={waiting}>
        {rows.map((row, i) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard stays in the field, whose Enter picks the row it is on
          <div key={row.id} id={`${id}-${i}`} role="option" tabIndex={-1} aria-selected={i === at ? "true" : "false"} class="canvas-cmd-row" onMouseDown={(e) => e.preventDefault()} onMouseMove={() => { if (i !== at) setAt(i); }} onClick={() => choose(i)}>
            <span class="canvas-cmd-label"><span class="lay-name">{row.title}</span>{row.words && <span class="lay-first">{row.words}</span>}</span>
            <span class="canvas-cmd-recent">{agoWords(row.at, now)}</span>
          </div>
        ))}
      </div>
      <div class="lay-says" role="status">
        {!answer ? <span class="lay-wait"><Spinner size={12} label="" /> Reading your notes…</span>
          : failed ? found.why
            : none ? (answer.q ? `No note has “${answer.q}”. Try another word.` : "There are no notes yet. Write one in Notes, then lay it out here.")
              : found?.is === "found" && found.more && answer.q ? "More notes match. Add a word to find the one you mean."
                : <span class="sr-only">{rows.length === 1 ? "1 note" : `${rows.length} notes`}</span>}
      </div>
      {failed && <div><Button size="sm" onClick={() => { setTries(tries + 1); setAnswer(null); field.current?.focus(); }}>Try again</Button></div>}
      {none && !answer?.q && <div><Button size="sm" onClick={openNotes}>Open Notes</Button></div>}
    </>
  );
}

function Preview({ row, back, readOnly, shared, shapes, look, here, put, show, onClose }: LayNoteProps & { row: NoteRow; back(): void }) {
  const [state, setState] = useState<{ look: NoteLook; here: HereAt | null } | null>(null), [tries, setTries] = useState(0), [only, setOnly] = useState(ALL);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null), working = useRef(false), box = useRef<HTMLElement>(null);
  useEffect(() => {
    let live = true;
    void Promise.all([look(row.id), here(row.id)]).then(([l, h]) => { if (live) setState({ look: l, here: h }); });
    return () => { live = false; };
  }, [tries]);
  // The field that had the keyboard is gone: the preview has it while the note is read, then the button.
  useLayoutEffect(() => { (box.current?.querySelector<HTMLElement>(".btn.primary:not(:disabled)") ?? box.current)?.focus({ preventScroll: true }); }, [!state]);

  const note = state?.look.is === "read" ? state.look.note : null, read = useMemo(() => (note ? readForBoard(note) : null), [note]), heads = useMemo(() => (read ? headingsOf(read) : []), [read]);
  const plan = useMemo(() => (read && note ? planNote(read, note.title, only === ALL ? null : only) : null), [read, only]);
  const full = !!plan && capacity(shapes + planSize(plan) - 1).state === "full", blocked = plan && layBlocked({ readOnly, full, empty: planEmpty(plan), size: planSize(plan), choose: heads.length > 1 });
  const go = async () => {
    if (working.current || !note || !plan || blocked) return;
    working.current = true;
    setBusy(true); setProblem(null);
    const answer = await put(note, plan);
    working.current = false;
    if (!answer) { onClose(); return; }
    setBusy(false);
    setProblem(answer.problem ?? null);
    if (answer.here) setState({ look: { is: "read", note }, here: answer.here });
  };
  const at = state?.here, title = plan?.title ?? row.title, says = !state ? "Reading the note…" : at ? "This note is on this board already." : plan ? blocked ?? layCount(plan) : lookWords(state.look);
  return (
    <section ref={box} class="lay-preview" tabIndex={-1} aria-label={title}>
      <div class="copy-papers" aria-hidden="true">
        <div class="copy-paper copy-paper-board"><b>{title}</b>{[...(plan?.top.lines ?? []), ...(plan?.groups.flatMap((g) => [g.title, ...g.lines]) ?? [])].slice(0, 4).map((w, i) => <span key={i}>{w.split("\n", 1)[0]}</span>)}</div>
        <div class="copy-paper copy-paper-note"><b>{title}</b><span class="copy-notes">{[...(plan?.top.lines ?? []), ...(plan?.groups.flatMap((g) => g.lines) ?? [])].slice(0, 4).map((w, i) => <i key={i}>{w.split("\n", 1)[0]}</i>)}</span></div>
      </div>
      <div class="copy-bar">
        <span class="copy-bar-words"><strong>{title}</strong><span role="status">{says}{shared && plan && !at && !blocked && <span class="copy-bar-tell">Everyone on this board will see them.</span>}</span></span>
        {at ? <Button kind="primary" onClick={() => { onClose(); show(at); }}>Show it</Button>
          : state && !plan ? !(state.look.is === "gone" && !state.look.trash) && <Button kind="primary" onClick={() => { setState(null); setTries(tries + 1); }}>Try again</Button>
            : <Button kind="primary" busy={busy} disabled={busy || !plan || !!blocked} onClick={() => void go()}>{busy ? "Putting on the board…" : "Put on the board"}</Button>}
      </div>
      <ErrorNote error={problem} />
      {plan && !at && !readOnly && heads.length > 1 && <Select label="What to put on the board" value={only} disabled={busy} onChange={setOnly} options={[{ value: ALL, label: "All of it" }, ...heads.map((h) => ({ value: h.key, label: h.title }))]} />}
      {plan && !at && !readOnly && !planEmpty(plan) && <ul class="lay-stays">{[...layStays(plan, heads.length > 1), ...(only === ALL ? [] : [REST_STAYS])].map((s) => <li key={s}>{s}</li>)}</ul>}
      <div><Button kind="ghost" size="sm" disabled={busy} onClick={back}>Choose another note</Button></div>
    </section>
  );
}
