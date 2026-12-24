// "Leave a note" (focusNotes.ts): the box that opens under someone's line in "In focus now", the notes the person left, and the ones
// that waited for them, shown once no block of theirs runs.
import { Button, LinkButton } from "@mini/kit";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { cleanNote, NOTE_MAX, NOTES_EACH, type Note } from "./focusNotes";
import type { FocusNotes } from "./useFocusNotes";

export interface Draft {
  /** Who it can be for: the others on the line it was opened from. */
  who: { id: string; name: string }[];
  /** The one it is for; "" until one of several is chosen. */
  to: string;
  text: string;
  problem?: string;
}

/** How many characters before the end it says what is left. */
const NEAR = 40;

/** One line, in place. `here`: who of `draft.who` is still in focus. The words stay when that changes. */
export function NoteBox({ draft, here, place, full, onChange, onSend, onClose }: {
  draft: Draft; here: ReadonlySet<string>; place: string; full: FocusNotes["full"];
  onChange: (d: Draft) => void; onSend: (to: { id: string; name: string }) => void; onClose: () => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null), pick = useRef<HTMLSelectElement>(null), composing = useRef(false);
  const several = draft.who.length > 1, choices = draft.who.filter((w) => here.has(w.id) || w.id === draft.to);
  const to = draft.who.find((w) => w.id === draft.to);
  useEffect(() => { (several && !draft.to ? pick.current : input.current)?.focus(); }, []);

  const over = to ? !here.has(to.id) : !choices.length;
  const stop = over ? <>{to ? <><bdi>{to.name}</bdi> is</> : "They are"} not in focus any more, so you can say it now.</>
    : full === "mine" ? `${NOTES_EACH} of your notes are waiting, the most you can leave here. Take one back to leave another.`
    : full === "all" ? <>Too many notes are waiting in <bdi>{place}</bdi>. Try again later.</> : null;
  const send = () => {
    const text = input.current?.value ?? draft.text;
    if (stop || composing.current) return;
    if (!to) { onChange({ ...draft, text, problem: "Choose who it is for." }); pick.current?.focus(); return; }
    if (!cleanNote(text)) { input.current?.focus(); return; }
    onSend(to);
  };
  const spare = NOTE_MAX - draft.text.length;
  return <fieldset class="note-box" aria-label={to ? `Note for ${to.name}` : "Leave a note"}
    onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing && !composing.current) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
    {several && choices.length > 0 && <label class="note-for">For
      <select ref={pick} class="inp" value={draft.to} onChange={(e) => onChange({ who: draft.who, text: draft.text, to: e.currentTarget.value })}>
        {!draft.to && <option value="">Choose who</option>}
        {choices.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>
    </label>}
    {(!stop || draft.text) && <div class="intention note-field">
      <input ref={input} aria-label={to ? `Your note for ${to.name}` : "Your note"} aria-describedby={`${id}-d`} placeholder={to && !several ? `Note for ${to.name}` : "Your note"} dir="auto" enterkeyhint="send" autocomplete="off" maxLength={NOTE_MAX} value={draft.text}
        onInput={(e) => onChange({ who: draft.who, to: draft.to, text: e.currentTarget.value })}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(e) => { composing.current = false; onChange({ who: draft.who, to: draft.to, text: e.currentTarget.value }); }}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); if (!e.repeat) send(); } }} />
      {spare <= NEAR && <span class="note-spare">{spare} left</span>}
    </div>}
    <p id={`${id}-d`} class="note-line">{stop ?? <>{to ? <bdi>{to.name}</bdi> : "The person you choose"} gets it when the block ends. It is not private: others in <bdi>{place}</bdi> could read it too, so keep it short and light.</>}</p>
    {draft.problem && <p role="alert" class="note-line note-problem">{draft.problem}</p>}
    <div class="note-acts">
      {!stop && <Button size="sm" onClick={send}>Leave note</Button>}
      <LinkButton tone="muted" onClick={onClose}>{stop ? "Close" : "Cancel"}</LinkButton>
    </div>
  </fieldset>;
}

/** The person's own notes that nobody has cleared yet. One that is cleared leaves this list, and nothing more is said about it. */
export function NotesLeft({ notes, here, place, onTakeBack }: { notes: FocusNotes; here: ReadonlySet<string>; place: string; onTakeBack: (n: Note) => void }) {
  const id = useId();
  const list = useRef<HTMLUListElement>(null), next = useRef<number>();
  // The row that goes takes the keyboard with it: the one in its place gets it. After the last one, the part round this looks after it.
  useLayoutEffect(() => {
    const at = next.current;
    if (at === undefined) return;
    next.current = undefined;
    const rows = list.current?.querySelectorAll<HTMLElement>("li button");
    if (!list.current?.contains(document.activeElement)) rows?.[Math.min(at, rows.length - 1)]?.focus();
  });
  if (!notes.left.length) return null;
  return <div class="notes-left">
    <h3 id={id}>Notes you left</h3>
    {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
    <ul ref={list} role="list" aria-labelledby={id}>
      {notes.left.map((n, i) => <li key={n.id} class="note-left">
        <p class="note-text">“<bdi>{n.text}</bdi>”</p>
        <p class="note-line">{n.waiting && notes.offline ? <>For <bdi>{n.who}</bdi>. It goes out when Mini can reach <bdi>{place}</bdi> again.</>
          : here.has(n.with) ? <><bdi>{n.who}</bdi> gets it when the block ends.</>
          : <><bdi>{n.who}</bdi> sees it once the block is over and Focus is open.</>}</p>
        {notes.mayWrite && <LinkButton tone="muted" label={`Take back your note for ${n.who}`} onClick={() => { next.current = i; onTakeBack(n); }}>Take it back</LinkButton>}
      </li>)}
    </ul>
  </div>;
}

const FEW = 5;

/** What came while the person was in focus. `show` is false while their block runs: then nothing is drawn, counted or said. */
export function NotesForMe({ notes, show, place, whenOf, onLost }: {
  notes: FocusNotes; show: boolean; place: string; whenOf: (iso: string) => string;
  /** The last note went, and the keyboard with it. */
  onLost: () => void;
}) {
  const id = useId();
  const [all, setAll] = useState(false), [failed, setFailed] = useState(false);
  const got = show ? notes.got : [], shown = all ? got : got.slice(0, FEW), more = got.length - shown.length;
  const done = useRef<HTMLParagraphElement>(null), cleared = useRef(false);
  useEffect(() => { if (!show) { setAll(false); setFailed(false); } }, [show]);
  // Focus is given on only when it was on what went.
  useLayoutEffect(() => {
    if (!cleared.current || got.length) return;
    cleared.current = false;
    if (!document.activeElement || document.activeElement === document.body) onLost();
  });
  // Said once the empty line is there to say it, or a screen reader may miss it.
  const [say, setSay] = useState("");
  const n = got.length;
  useEffect(() => { setSay(n ? `${n} ${n === 1 ? "note" : "notes"} came while you were in focus.` : ""); }, [n > 0]);
  // "Show 3 more" goes with what it did: the keyboard goes on to the first note it showed, not to Done, which clears them all.
  const list = useRef<HTMLUListElement>(null), showedMore = useRef(false);
  useLayoutEffect(() => { if (!all || !showedMore.current) return; showedMore.current = false; list.current?.querySelectorAll<HTMLElement>("li")[FEW]?.focus(); }, [all]);
  const clear = async () => {
    setFailed(false);
    cleared.current = !!done.current?.contains(document.activeElement);
    if (await notes.remove(shown.map((x) => x.id))) return;
    cleared.current = false;
    setFailed(true);
  };
  return <>
    <p class="sr-only" role="status">{say}</p>
    {n > 0 && <section class="notes-for-me" aria-labelledby={id} data-mini-region="notes" data-mini-region-label="Notes for you">
      <h2 id={id}>While you were in focus</h2>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
      <ul ref={list} class="notes-got" role="list" aria-labelledby={id}>
        {shown.map((x, i) => <li key={x.id} tabIndex={i === FEW ? -1 : undefined}>
          <p class="note-line"><bdi class="note-from">{x.who}</bdi> <time class="note-when" dateTime={new Date(x.at).toISOString()}>{whenOf(new Date(x.at).toISOString())}</time></p>
          <p class="note-text" dir="auto">{x.text}</p>
        </li>)}
      </ul>
      {notes.mayWrite
        ? <p ref={done} class="note-line note-acts"><Button size="sm" label={shown.length === 1 ? "Done with this note" : `Done with these ${shown.length} notes`} title="Clears what is shown here for good" onClick={() => void clear()}>Done</Button>{more > 0 && <LinkButton tone="muted" onClick={() => { showedMore.current = true; setAll(true); }}>Show {more} more</LinkButton>}</p>
        : <p class="note-line">You can only look in <bdi>{place}</bdi>, so these cannot be cleared from here. They go by themselves after a week.</p>}
      {failed && <p role="alert" class="note-line">{n === 1 ? "The note" : "The notes"} could not be cleared. Try again.</p>}
    </section>}
  </>;
}
