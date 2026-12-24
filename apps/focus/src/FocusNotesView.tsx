// "Leave a note" (focusNotes.ts): the box that opens under someone's line in "In focus now", the notes the person left and who has read
// one, and the ones that waited for them, shown once no block of theirs runs.
import { Button, Checkbox, LinkButton, useListMotion } from "@mini/kit";
import type { RefObject } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { cleanNote, NOTE_MAX, NOTES_EACH, readId, type Note } from "./focusNotes";
import { people } from "./inFocus";
import type { FocusNotes } from "./useFocusNotes";

export interface Draft {
  /** Who it can be for: the others on the line it was opened from. */
  who: { id: string; name: string }[];
  /** The one it is for; "" until one of several is chosen. */
  to: string;
  text: string;
  /** It can't wait. Counts only while the one it is for lets the person reach them. */
  now?: boolean;
  problem?: string;
}

/** The rows of a list, without the copy of one that is on its way out. */
const rowsOf = (list: HTMLElement | null) => [...list?.querySelectorAll<HTMLElement>("li") ?? []].filter((l) => !l.closest("[data-exit]"));

const NEAR = 40;

/** Where a line for others is written: a note, or what one wants to finish (PromisesView.tsx). `onSend` gets the words as they stand in the field. */
export function NoteField({ input, label, placeholder, describedBy, text, composing, max = NOTE_MAX, near = NEAR, onChange, onSend }: {
  input: RefObject<HTMLInputElement>; label: string; placeholder?: string; describedBy: string; text: string;
  /** Kept outside, for the button beside it and for Escape. */
  composing: { current: boolean };
  max?: number; /** How many characters before the end it says what is left. */ near?: number;
  onChange: (text: string) => void; onSend: (() => void) | undefined;
}) {
  const spare = max - text.length;
  return <div class="intention note-field">
    <input ref={input} aria-label={label} aria-describedby={describedBy} placeholder={placeholder} dir="auto" enterkeyhint="send" autocomplete="off" maxLength={max} value={text}
      onInput={(e) => onChange(e.currentTarget.value)}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={(e) => { composing.current = false; onChange(e.currentTarget.value); }}
      onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); if (!e.repeat) onSend?.(); } }} />
    {spare <= near && <span class="note-spare">{spare} left</span>}
  </div>;
}

/** One line, in place. `here`: who of `draft.who` is still in focus; `reach`: who of them lets the person reach them now; `asked`: who
 *  has a note of theirs that can't wait and no answer to it yet. The words stay when any of that changes. */
export function NoteBox({ draft, here, reach, asked, place, full, onChange, onSend, onClose }: {
  draft: Draft; here: ReadonlySet<string>; reach: ReadonlySet<string>; asked: (id: string) => boolean; place: string; full: FocusNotes["full"];
  onChange: (d: Draft) => void; onSend: (to: { id: string; name: string }, now: boolean) => void; onClose: () => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null), pick = useRef<HTMLSelectElement>(null), composing = useRef(false);
  const several = draft.who.length > 1, choices = draft.who.filter((w) => here.has(w.id) || w.id === draft.to);
  const to = draft.who.find((w) => w.id === draft.to);
  useEffect(() => { (several && !draft.to ? pick.current : input.current)?.focus(); }, []);

  const mayAsk = !!to && reach.has(to.id), waits = mayAsk && !!to && asked(to.id), now = mayAsk && !waits && !!draft.now;
  const over = to ? !here.has(to.id) : !choices.length;
  const stop = over ? <>{to ? <><bdi>{to.name}</bdi> is</> : "They are"} not in focus any more, so you can say it now.</>
    : full === "mine" ? `${NOTES_EACH} of your notes are waiting, the most you can leave here. Take one back to leave another.`
    : full === "all" ? <>Too many notes are waiting in <bdi>{place}</bdi>. Try again later.</> : null;
  const send = () => {
    const text = input.current?.value ?? draft.text;
    if (stop || composing.current) return;
    if (!to) { onChange({ ...draft, text, problem: "Choose who it is for." }); pick.current?.focus(); return; }
    if (!cleanNote(text)) { input.current?.focus(); return; }
    onSend(to, now);
  };
  return <fieldset class="note-box" aria-label={to ? `Note for ${to.name}` : "Leave a note"}
    onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing && !composing.current) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
    {several && choices.length > 0 && <label class="note-for">For
      <select ref={pick} class="inp" value={draft.to} onChange={(e) => onChange({ who: draft.who, text: draft.text, now: draft.now ?? false, to: e.currentTarget.value })}>
        {!draft.to && <option value="">Choose who</option>}
        {choices.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>
    </label>}
    {(!stop || draft.text) && <NoteField input={input} label={to ? `Your note for ${to.name}` : "Your note"} placeholder={to && !several ? `Note for ${to.name}` : "Your note"} describedBy={`${id}-d`} text={draft.text} composing={composing}
      onChange={(text) => onChange({ who: draft.who, to: draft.to, now: draft.now ?? false, text })} onSend={send} />}
    {!stop && mayAsk && !waits && <Checkbox size="sm" checked={now} label="It can’t wait" onChange={(v) => onChange({ who: draft.who, to: draft.to, text: draft.text, now: v })} />}
    <p id={`${id}-d`} class="note-line">{stop ?? <>{now && to ? <><bdi>{to.name}</bdi> chose you to get through. It comes up at once if Focus is open there, and waits if it is not.</> : <>{to ? <bdi>{to.name}</bdi> : "The person you choose"} gets it when the block ends{waits && ", because your last one that can’t wait has no answer yet"}.</>} It is not private: others in <bdi>{place}</bdi> could read it too, so keep it short and light.</>}</p>
    {draft.problem && <p role="alert" class="note-line note-problem">{draft.problem}</p>}
    <div class="note-acts">
      {!stop && <Button size="sm" onClick={send}>Leave note</Button>}
      <LinkButton tone="muted" onClick={onClose}>{stop ? "Close" : "Cancel"}</LinkButton>
    </div>
  </fieldset>;
}

/** A note of the person's own that they are changing. `n`: as it was when they opened it. */
export interface Editing { n: Note; text: string; problem?: string }

/** The words of one that waits, in the place of its line. Read in the meantime, it says so and keeps what was written. */
function ChangeNote({ edit, there, readBy, onChange, onSave, onClose }: {
  edit: Editing; /** It still waits. */ there: boolean; /** Its reader has cleared it. */ readBy: boolean;
  onChange: (e: Editing) => void; onSave: (text: string) => void; onClose: () => void;
}) {
  const id = useId(), input = useRef<HTMLInputElement>(null), composing = useRef(false);
  const { n } = edit;
  // Before the button that opened it is missed.
  useLayoutEffect(() => { input.current?.focus(); }, []);
  const save = () => {
    const text = input.current?.value ?? edit.text;
    if (!there || composing.current) return;
    if (!cleanNote(text)) { input.current?.focus(); return; }
    onSave(text);
  };
  return <fieldset class="note-box" aria-label={`Change your note for ${n.who}`}
    onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing && !composing.current) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
    <NoteField input={input} label={`Your note for ${n.who}`} describedBy={`${id}-d`} text={edit.text} composing={composing} onChange={(text) => onChange({ n, text })} onSend={save} />
    <p id={`${id}-d`} class="note-line" role={there ? undefined : "status"}>{there ? <><bdi>{n.who}</bdi> gets the new words in place of the old ones.</>
      : readBy ? <><bdi>{n.who}</bdi> has read this note, so it cannot be changed any more.</> : "This note does not wait any more, so it cannot be changed."}</p>
    {edit.problem && there && <p role="alert" class="note-line note-problem">{edit.problem}</p>}
    <div class="note-acts">
      {there && <Button size="sm" onClick={save}>Save</Button>}
      <LinkButton tone="muted" onClick={onClose}>{there ? "Cancel" : "Close"}</LinkButton>
    </div>
  </fieldset>;
}

/** Where a note of the person's own stands: only what its reader's Focus has said, never a guess. */
function Where({ n, offline, here, reach, place }: { n: Note; offline: boolean; here: boolean; reach: boolean; place: string }) {
  const who = <bdi>{n.who}</bdi>;
  if (n.answer === "coming") return <>{who} is coming.</>;
  if (n.waiting && offline) return <>For {who}. It goes out when Mini can reach <bdi>{place}</bdi> again.</>;
  if (!here) return <>{who} sees it once the block is over and Focus is open.</>;
  if (n.answer === "after") return <>{who} answers after this block.</>;
  if (n.answer === "seen") return <>It came up on {who}’s screen. No answer yet.</>;
  return n.now && reach ? <>It has not come up on {who}’s screen yet. It waits until Focus is open there.</> : <>{who} gets it when the block ends.</>;
}

/** The person's own notes that nobody has cleared yet. One that is cleared leaves this list, and `NotesRead` says by whom. */
export function NotesLeft({ notes, here, reach, place, edit, onEdit, onSave, onTakeBack }: {
  notes: FocusNotes; here: ReadonlySet<string>; reach: ReadonlySet<string>; place: string;
  edit: Editing | undefined; onEdit: (e: Editing | undefined) => void; onSave: (text: string) => void; onTakeBack: (n: Note) => void;
}) {
  const id = useId();
  const list = useRef<HTMLUListElement>(null), next = useRef<number>(), opened = useRef<string>();
  // The row that goes takes the keyboard with it: the one in its place gets it. After the last one, the part round this looks after it.
  // A form that closes gives it back to the button that opened it.
  useLayoutEffect(() => {
    const at = next.current, was = opened.current;
    opened.current = edit?.n.id;
    if (at === undefined && (was === undefined || edit)) return;
    next.current = undefined;
    if (list.current?.contains(document.activeElement) || (at === undefined && document.activeElement !== document.body)) return;
    const rows = rowsOf(list.current);
    const row = at === undefined ? rows.find((l) => l.dataset.flipKey === was) ?? rows[0] : rows[Math.min(at, rows.length - 1)];
    row?.querySelector<HTMLElement>("button")?.focus();
  });
  // The one being changed keeps its place, also when it was read meanwhile.
  const there = !!edit && notes.left.some((n) => n.id === edit.n.id);
  const rows = edit && !there ? [...notes.left, edit.n].sort((a, b) => a.at - b.at) : notes.left;
  useListMotion(list, rows.map((n) => n.id), { layout: edit?.n.id ?? "" });
  if (!rows.length) return null;
  return <div class="notes-left">
    <h3 id={id}>Notes you left</h3>
    {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
    <ul ref={list} role="list" aria-labelledby={id}>
      {rows.map((n, i) => <li key={n.id} data-flip-key={n.id} class="note-left">
        {edit?.n.id === n.id
          ? <ChangeNote edit={edit} there={there} readBy={notes.read.some((r) => r.ids.includes(readId(n.id)))} onChange={onEdit} onSave={onSave} onClose={() => onEdit(undefined)} />
          : <>
            <p class="note-text">“<bdi>{n.text}</bdi>”</p>
            <p class="note-line"><Where n={n} offline={notes.offline} here={here.has(n.with)} reach={reach.has(n.with)} place={place} /></p>
            {notes.mayWrite && <div class="note-line note-acts">
              <LinkButton tone="muted" label={`Change your note for ${n.who}`} onClick={() => onEdit({ n, text: n.text })}>Change</LinkButton>
              <LinkButton tone="muted" label={`Take back your note for ${n.who}`} onClick={() => { next.current = i; onTakeBack(n); }}>Take it back</LinkButton>
            </div>}
          </>}
      </li>)}
    </ul>
  </div>;
}

/** One quiet line for whoever has read what the person left. It is not announced, and goes with OK, or after a week. */
export function NotesRead({ notes, onOk }: { notes: FocusNotes; onOk: () => void }) {
  const n = notes.read.reduce((sum, r) => sum + r.ids.length, 0);
  if (!n) return null;
  return <p class="note-line notes-read">{people({ me: false, names: notes.read.map((r) => r.name) }).map((p, i) => (p.name ? <bdi key={i}>{p.text}</bdi> : p.text))} {notes.read.length > 1 ? "have" : "has"} read your {n > 1 ? "notes" : "note"}. {notes.mayWrite && <LinkButton size="inline" tone="muted" label="OK, clear this message" onClick={onOk}>OK</LinkButton>}</p>;
}

const FEW = 5;

/** What came while the person was in focus. `show` is false while their block runs: then nothing is drawn, counted or said. */
export function NotesForMe({ notes, show, place, whenOf, onNext, onKeep, onLost }: {
  notes: FocusNotes; show: boolean; place: string; whenOf: (iso: string) => string;
  /** Make it what the next block is about. The note stays: the block may never begin. */
  onNext: (n: Note) => void;
  /** Keep it in the person's own list. Answers why it could not be, or nothing. */
  onKeep: (n: Note) => Promise<string | undefined>;
  /** The last note went, and the keyboard with it. */
  onLost: () => void;
}) {
  const id = useId();
  const [all, setAll] = useState(false), [problem, setProblem] = useState(""), [did, setDid] = useState("");
  const got = show ? notes.got : [], shown = all ? got : got.slice(0, FEW), more = got.length - shown.length;
  const box = useRef<HTMLElement>(null), list = useRef<HTMLUListElement>(null), going = useRef<{ ids: string[]; index: number; act: string }>(), busy = useRef(new Set<string>());
  useEffect(() => { if (!show) { setAll(false); setProblem(""); setDid(""); } }, [show]);
  useListMotion(list, shown.map((n) => n.id));
  // The keyboard is given on only when it was on what went: to the same button of the note in its place.
  useLayoutEffect(() => {
    const was = going.current;
    if (!was || got.some((n) => was.ids.includes(n.id))) return;
    going.current = undefined;
    if (document.activeElement && document.activeElement !== document.body) return;
    if (!got.length) { onLost(); return; }
    const rows = rowsOf(list.current), row = rows[Math.min(was.index, rows.length - 1)];
    (row?.querySelector<HTMLElement>(`[data-act="${was.act}"] button`) ?? row?.querySelector<HTMLElement>("button"))?.focus();
  });
  // Said once the empty line is there to say it, or a screen reader may miss it.
  const [say, setSay] = useState("");
  const n = got.length;
  useEffect(() => { setSay(n ? `${n} ${n === 1 ? "note" : "notes"} came while you were in focus.` : ""); }, [n > 0]);
  // "Show 3 more" goes with what it did: the keyboard goes on to the first note it showed, not to Done, which clears them all.
  const showedMore = useRef(false);
  useLayoutEffect(() => { if (!all || !showedMore.current) return; showedMore.current = false; list.current?.querySelectorAll<HTMLElement>("li")[FEW]?.focus(); }, [all]);

  /** `act`: the button of one note that was pressed; without it, the one for all of them. */
  const clear = async (read: Note[], act?: string): Promise<boolean> => {
    if (read.some((x) => busy.current.has(x.id))) return false;
    for (const x of read) busy.current.add(x.id);
    const index = shown.findIndex((x) => x.id === read[0]?.id);
    going.current = box.current?.contains(document.activeElement) ? { ids: read.map((x) => x.id), index, act: act ?? "none" } : undefined;
    const came = await notes.clear(read);
    for (const x of read) busy.current.delete(x.id);
    if (came === "done") return true;
    going.current = undefined;
    const one = read.length === 1;
    setProblem(came === "changed" ? `${one ? `${read[0]?.who} changed this note` : "One of these notes was changed"} just now. Read it again before you clear it.` : `${one ? "The note" : "The notes"} could not be cleared. Try again.`);
    return false;
  };
  const start = () => { setProblem(""); setDid(""); };
  const drop = async (x: Note) => { start(); if (await clear([x], "clear")) setDid(`The note from ${x.who} is cleared.`); };
  const keep = async (x: Note) => {
    if (busy.current.has(x.id)) return;
    start();
    const why = await onKeep(x);
    if (why) { setProblem(why); return; }
    if (await clear([x], "keep")) setDid(`The note from ${x.who} is kept for later.`);
  };
  return <>
    <p class="sr-only" role="status">{show && did ? did : say}</p>
    {n > 0 && <section ref={box} class="notes-for-me" aria-labelledby={id} data-mini-region="notes" data-mini-region-label="Notes for you">
      <h2 id={id}>While you were in focus</h2>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
      <ul ref={list} class="notes-got" role="list" aria-labelledby={id}>
        {shown.map((x, i) => { const act = (key: string, words: string, label: string, title: string, onClick: () => void) => <span data-act={key}><LinkButton tone="muted" label={label} describedBy={`${id}-${i}`} title={title} onClick={onClick}>{words}</LinkButton></span>; return <li key={x.id} data-flip-key={x.id} tabIndex={i === FEW ? -1 : undefined}>
          <p class="note-line"><bdi class="note-from">{x.who}</bdi> <time class="note-when" dateTime={new Date(x.at).toISOString()}>{whenOf(new Date(x.at).toISOString())}</time></p>
          <p id={`${id}-${i}`} class="note-text" dir="auto">{x.text}</p>
          <div class="note-line note-acts">
            {act("next", "Do it next", `Do it next, the note from ${x.who}`, "Makes it what your next block is about. The note stays here until you clear it.", () => { start(); onNext(x); })}
            {notes.mayWrite && act("keep", "Keep for later", `Keep the note from ${x.who} for later`, "Moves it to a list of your own on this computer, where it can become a task", () => void keep(x))}
            {notes.mayWrite && n > 1 && act("clear", "Clear", `Clear the note from ${x.who}`, "Clears this note for good", () => void drop(x))}
          </div>
        </li>; })}
      </ul>
      {notes.mayWrite
        ? <><p class="note-line note-acts"><Button size="sm" label={shown.length === 1 ? "Done with this note" : `Done with these ${shown.length} notes`} title="Clears what is shown here for good" onClick={() => { start(); void clear(shown); }}>Done</Button>{more > 0 && <LinkButton tone="muted" onClick={() => { showedMore.current = true; setAll(true); }}>Show {more} more</LinkButton>}</p>
          <p class="note-line">Whoever wrote a note can see that you have read it once it leaves this list.</p></>
        : <p class="note-line">You can only look in <bdi>{place}</bdi>, so these cannot be cleared from here. They go by themselves after a week.</p>}
      {problem && <p role="alert" class="note-line">{problem}</p>}
    </section>}
  </>;
}
