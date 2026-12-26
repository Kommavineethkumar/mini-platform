// One calm line (Trail, Labs; docs/design/trail.md "What a person sees"): everything Trail knows about this app's work elsewhere,
// as one quiet strip under the app's name on the working screen, in place of three lines stacked one under the other.
//
//   [Creative · Spring launch] › [Canvas · Launch board] › Builder · Tally   4 notes · Sent an older version to the board  Update
//
// The path (the kit's Trail chips) sits on the left. On the right, at most ONE thing to do, chosen by priority:
//   1. this device sent a place an older version of the app: "Sent an older version to the board" and Update
//      (ui/BoardInStep.tsx asks). Say only what was confirmed: those are Builder's own words of what it sent, never what the board
//      shows; what the board or session holds is said only from its answer to Update, and no answer reads "Canvas board not
//      confirmed" (the kit's words) with the same Update;
//   2. else notes came back from the board or the review session: "4 notes" and Read, which opens the list (ui/FeedbackHome.tsx);
//   3. else, when the app's board or review session takes questions, "Ask" (read out as "Ask the board", "Ask the review
//      session" or both), which opens the list with just the field (and "No notes yet."), the focus in it;
//   4. else nothing.
// The other item, when there is one, stays as a plain count, never a second action. What a press just did ("Marked done." with
// Undo, "Updated: …", a place that could not be reached) is said in one shared polite live region inside the strip, never as a
// row of its own. On a narrow window the strip wraps to two lines at most, the path first.
//
// Notes from one place (Where this app is, ui/WhereItIs.tsx): a row's notes count opens this list showing that place's notes only,
// under a line naming it ("Notes from Launch board") with "Show all notes" to clear it. View state only: Read, closing the
// list or Show all clears it.
//
// One look: the strip's words have one size and colour (the Trail chips' meta words), one spacing scale (the kit's --sp-*), the
// one action is the kit's link button in the accent, and one motion: the Trail chips and the notes' app marks arrive a beat apart,
// left to right; everything else simply fades. With reduced motion (Settings, else the system), or in a hidden frame, nothing
// moves: it is just there.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, frameHidden, Icon, linkButtonClass, motionLevel, TRAIL_APP_ICON, TRAIL_APP_NAME, trailActClass } from "@mini/kit";
import {
  ASK_SESSION_WORDS, askLabel, listRows, NO_NOTES_LINE, questionHeading, rowNotes, WAITING_HEADING, waitingByQuestion, waitingWhere, type AskedQuestion, type AskPlace,
} from "../core/ask";
import { doneLine, feedbackLine, noteCount, READ_WORDS, type HomeNote } from "../core/feedback";
import { AskField } from "./AskSession";
import { asSentence, behindShort, behindWords, UPDATE_WORDS, updateLabel, type InStepTo } from "../core/inStep";
import type { Said } from "./BoardInStep";
import type { DoneAfter } from "./FeedbackHome";
import { notesFrom, notesFromLine, SHOW_ALL_NOTES, UPDATING_WORDS, updatingLabel, type NotesFrom } from "../core/whereItIs";

/**
 * The one thing the strip asks for, by priority: bring a place up to date, else read the notes, else (no notes, and the board or
 * the review session takes questions) ask one, else nothing.
 */
export type StripAsk = "update" | "read" | "ask" | null;
export const stripAsk = (behind: boolean, notes: number, canAsk = false): StripAsk =>
  behind ? "update" : notes > 0 ? "read" : canAsk ? "ask" : null;

export interface AroundThisAppProps {
  /** Where this app's work has been: the kit's Trail. Absent when the app came from no hand-off. */
  path?: ComponentChildren;
  /** Feedback comes home: the notes waiting, and what each note's buttons do. */
  notes: readonly HomeNote[];
  /** Change this: put the note's change request in the chat box. */
  onChange: (n: HomeNote) => void;
  onDone: (key: string) => void;
  onLater: (key: string) => void;
  /** Open where a note was written, by its re-checked way back. Absent: the note's chip is not a button. */
  onOpen?: (n: HomeNote) => void;
  /**
   * Point at the part (docs/design/trail.md): a note about a part is under the pointer or has the focus (the note), or no longer
   * (null), so the preview can outline that part. Only notes with a part call it.
   */
  onPoint?: (n: HomeNote | null) => void;
  /** The line Done left, with its Undo, while it stays. */
  after?: DoneAfter | null;
  onUndo?: (key: string) => void;
  /** The pointer or the focus is on the line Done left (true), or left it (false): it stays while it is held. */
  onHold?: (held: boolean) => void;
  /** Keeping the board and session in step: which places this device sent an older version, what the last press said, and Update. */
  inStep: { behind: boolean; to: readonly InStepTo[]; said: Said | null; busy: boolean; onUpdate: () => void };
  /** The working screen is in its one-column form: the strip takes two lines, the path first. */
  narrow?: boolean;
  /**
   * Ask the board and the session (ui/AskSession.tsx): the field at the top of the list, given only when the app's board or
   * review session takes questions, with where it can ask (toggles with both) and where it will; the questions asked here, to
   * head their answers; and what the last question did, said in the live region.
   */
  ask?: {
    busy: boolean; onAsk: (question: string) => Promise<boolean>;
    places?: readonly AskPlace[]; chosen?: readonly AskPlace[]; onToggle?: (p: AskPlace) => void;
  } | null;
  questions?: readonly AskedQuestion[];
  asked?: Said | null;
  /** Where this app is: open the list showing one place's notes only; a new `at` opens it again. */
  notesFrom?: (NotesFrom & { at: number }) | null;
}

const LIST_ID = "bd-feedback-list";
const COUNT_ID = "bd-around-notes";

/**
 * The strip. Drawn whenever Trail is on, so a screen reader hears what a press did when it is said; it takes no room while it
 * has nothing to show.
 */
export function AroundThisApp(p: AroundThisAppProps) {
  const { notes, after, inStep } = p;
  const [open, setOpen] = useState(false);
  // The list was opened from "Ask the session": the field takes the focus.
  const [askFirst, setAskFirst] = useState(false);
  // Notes from one place: the list shows only these while it is set.
  const [only, setOnly] = useState<NotesFrom | null>(null);
  const fromLine = useRef<HTMLParagraphElement>(null);
  const shownOnly = useMemo(() => (only ? notesFrom(notes, only.kind) : null), [notes, only]);
  // When the last note from there leaves, the list shows all again.
  useEffect(() => { if (shownOnly && shownOnly.length === 0) setOnly(null); }, [shownOnly?.length]);
  const filtered = !!only && !!shownOnly && shownOnly.length > 0;
  const listNotes = filtered && shownOnly ? shownOnly : notes;
  // A row's count asked for one place's notes: the list opens with them, the focus on the line naming the place.
  useEffect(() => {
    const want = p.notesFrom;
    if (!want || notesFrom(notes, want.kind).length === 0) return;
    setOnly({ kind: want.kind, name: want.name });
    setAskFirst(false);
    setOpen(true);
    requestAnimationFrame(() => fromLine.current?.focus({ preventScroll: true }));
  }, [p.notesFrom?.at]);
  const strip = useRef<HTMLElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const said = useRef<HTMLParagraphElement>(null);
  const toggle = () => strip.current?.querySelector<HTMLButtonElement>(".bd-feedback-line") ?? null;
  // Which notes are new since the last draw: their app marks step in a beat apart, like the Trail chips.
  const shown = useRef<Set<string> | null>(null);
  const fresh = useMemo(() => {
    const before = shown.current ?? new Set<string>();
    return notes.filter((n) => !before.has(n.key)).map((n) => n.key);
  }, [notes]);
  useEffect(() => { shown.current = new Set(notes.map((n) => n.key)); }, [notes]);
  useEffect(() => { if (!notes.length) setOpen(false); }, [notes.length]);
  // Nobody sees a hidden frame move; with reduced motion everything simply appears.
  const still = motionLevel() !== "full" || frameHidden();
  const step = (key: string) => (!still && fresh.includes(key) ? { "data-arriving": "", style: { "--fb-i": fresh.indexOf(key) } } : {});

  const ask = stripAsk(inStep.behind, notes.length, !!p.ask);
  // The list opens once notes came back, or, with none yet, to ask the review session.
  const listOpen = open && (notes.length > 0 || !!p.ask);
  // What a press said: Update's result ("Updated: …" for a few seconds, or which place could not be reached while it is still
  // behind), and the line Done left with its Undo.
  // An update of one place (Where this app is, ui/WhereItIs.tsx) says so even while another place is still behind.
  const updated = inStep.said?.ok ? inStep.said : null;
  const problem = inStep.said && !inStep.said.ok && inStep.behind ? inStep.said : null;
  const message = updated ?? problem ?? p.asked ?? null;
  // Answers to a question asked here stand under it; the rest stay as they come (core/ask.ts).
  const rows = useMemo(() => listRows(listNotes, p.questions ?? []), [listNotes, p.questions]);
  const order = useMemo(() => rowNotes(rows), [rows]);
  // Questions sent here that nothing has answered yet: they stand under the field, so the person sees their question went somewhere.
  const waiting = useMemo(() => (p.ask && !filtered ? waitingByQuestion(p.questions ?? [], notes) : []), [p.ask, filtered, p.questions, notes]);

  // Point at the part: the note whose part the preview outlines; taken away when that note leaves the list or the list closes.
  const pointed = useRef<string | null>(null);
  const point = (n: HomeNote | null) => {
    if (!p.onPoint || (n && !n.part) || (n?.key ?? null) === pointed.current) return;
    pointed.current = n?.key ?? null;
    p.onPoint(n);
  };
  const unpoint = (n: HomeNote) => { if (pointed.current === n.key) point(null); };
  useEffect(() => {
    if (pointed.current && (!listOpen || !notes.some((n) => n.key === pointed.current))) point(null);
  }, [listOpen, notes]);
  const onPoint = useRef(p.onPoint);
  onPoint.current = p.onPoint;
  useEffect(() => () => { if (pointed.current) onPoint.current?.(null); }, []);
  const close = () => { setOpen(false); setOnly(null); toggle()?.focus(); };
  const showAll = () => {
    setOnly(null);
    // The focus moves on to the first note of the whole list (else the count).
    requestAnimationFrame(() => (list.current?.querySelector<HTMLButtonElement>(".bd-feedback-change") ?? toggle())?.focus());
  };
  // After a note leaves the list, the next one (else the count, else Undo) keeps the focus, so the keyboard is never dropped.
  const leave = (i: number, key: string, act: (key: string) => void) => {
    act(key);
    requestAnimationFrame(() => {
      const rows = list.current?.querySelectorAll<HTMLButtonElement>(".bd-feedback-change");
      const next = rows?.[Math.min(i, (rows?.length ?? 1) - 1)];
      if (next) next.focus(); else (toggle() ?? said.current?.querySelector<HTMLButtonElement>(".bd-feedback-undo"))?.focus();
    });
  };
  const holdOn = () => p.onHold?.(true);
  const holdOff = (e: FocusEvent | PointerEvent) => {
    const at = e.currentTarget as HTMLElement | null;
    if (e.type === "focusout" && at?.contains((e as FocusEvent).relatedTarget as Node | null)) return;
    p.onHold?.(false);
  };

  // The notes: their app marks, the count, and the whole sentence for a screen reader ("4 notes came back: 3 from the board, …").
  const froms = [...new Set(notes.map((n) => n.from))];
  const countInner = notes.length > 0 && <>
    <span class="bd-around-marks" aria-hidden="true">
      {froms.map((f, i) => <span key={f} class="bd-feedback-mark" {...(!still && fresh.length ? { "data-arriving": "", style: { "--fb-i": i } } : {})}><Icon name={TRAIL_APP_ICON[f]} size={12} /></span>)}
    </span>
    <span aria-hidden="true">{noteCount(notes)}</span>
    <span class="sr-only">{feedbackLine(notes)}</span>
  </>;
  // Read always means all the notes: pressed while the list shows one place's, it shows them all and stays open.
  const toggleProps = { "aria-expanded": open, "aria-controls": LIST_ID, onClick: () => { setAskFirst(false); if (filtered) { setOnly(null); setOpen(true); } else setOpen((o) => !o); } };
  // The items after what a press said, each one plain words or the one action, a quiet dot between them.
  const items: { key: string; node: ComponentChildren }[] = [];
  if (notes.length > 0 && ask === "read") {
    items.push({ key: "notes", node: <span id={COUNT_ID} class="bd-around-count">{countInner}</span> });
    items.push({ key: "read", node: <button type="button" class={linkButtonClass("accent", "inline", "hover", "bd-feedback-line bd-around-act")} aria-describedby={COUNT_ID} {...toggleProps}>{READ_WORDS}</button> });
  } else if (notes.length > 0) {
    // Update is the one action: the count still opens the list, as a quiet word, not a second action.
    items.push({ key: "notes", node: <button type="button" class={linkButtonClass("muted", "inline", "hover", "bd-feedback-line bd-around-count")} {...toggleProps}>{countInner}</button> });
  }
  if (ask === "ask") {
    items.push({ key: "ask", node: <button type="button" class={linkButtonClass("accent", "inline", "hover", "bd-feedback-line bd-around-act")} aria-expanded={listOpen}
      aria-label={askLabel(p.ask?.places ?? ["creative"])} aria-controls="bd-ask" onClick={() => { setOnly(null); setAskFirst(!listOpen); setOpen(!listOpen); }}>{ASK_SESSION_WORDS}</button> });
  }
  if (ask === "update") {
    if (!problem) items.push({ key: "behind", node: <span class="bd-around-words" title={behindWords(inStep.to)}>{behindShort(inStep.to)}</span> });
    // While it is on its way it only looks disabled (aria-disabled), so the keyboard's focus stays on it, and says "Updating…".
    // The kit's Trail action (`trailActClass`): the same waiting look as an Update in Where this app is.
    items.push({ key: "update", node: <button type="button" class={trailActClass("bd-instep-update bd-around-act")}
      aria-disabled={inStep.busy ? "true" : undefined} data-busy={inStep.busy ? "" : undefined}
      aria-label={inStep.busy ? updatingLabel(updateLabel(inStep.to)) : updateLabel(inStep.to)} onClick={() => { if (!inStep.busy) inStep.onUpdate(); }}>
      {inStep.busy ? UPDATING_WORDS : UPDATE_WORDS}</button> });
  }

  // One note in the list, alone or under its question; `i` is its place in the list as shown, for the focus after it leaves.
  const noteRow = (n: HomeNote) => {
    const i = order.indexOf(n);
    const where = `${TRAIL_APP_NAME[n.from]} · ${n.place.title}`;
    return (
      <li key={n.key} class="bd-feedback-item" data-note={n.key} {...step(n.key)}
        {...(n.part && p.onPoint ? {
          onPointerEnter: () => point(n), onPointerLeave: () => unpoint(n), onFocusIn: () => point(n),
          onFocusOut: (e: FocusEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) unpoint(n); },
        } : {})}>
        <p class="bd-feedback-text">{n.text}</p>
        <p class="bd-feedback-meta">
          {n.place.back && p.onOpen
            ? <button type="button" class="bd-feedback-from" title={`Open in ${TRAIL_APP_NAME[n.from]}: ${n.place.title}`} onClick={() => p.onOpen?.(n)}><Icon name={TRAIL_APP_ICON[n.from]} size={12} /><span class="ell">{where}</span></button>
            : <span class="bd-feedback-from"><Icon name={TRAIL_APP_ICON[n.from]} size={12} /><span class="ell">{where}</span></span>}
          {n.part && <span class="bd-feedback-part">On {n.part}</span>}
        </p>
        <div class="bd-feedback-acts">
          <Button kind="primary" size="sm" class="bd-feedback-change" onClick={() => { setOpen(false); setOnly(null); p.onChange(n); }}>{n.act ?? "Change this"}</Button>
          <Button kind="ghost" size="sm" onClick={() => leave(i, n.key, p.onDone)}>Done</Button>
          <Button kind="ghost" size="sm" onClick={() => leave(i, n.key, p.onLater)}>Not now</Button>
        </div>
      </li>
    );
  };

  const showing = Boolean(p.path) || items.length > 0 || !!message || !!after;
  return (
    <section ref={strip} class={`bd-around${p.narrow ? " bd-around-narrow" : ""}`} aria-label="Around this app"
      data-empty={showing ? undefined : ""} data-still={still ? "" : undefined}>
      <div class="bd-around-row">
        {p.path && <div class="bd-around-path">{p.path}</div>}
        <div class="bd-around-side">
          {/* One live region for everything a press says: never a row of its own. */}
          <p ref={said} class="bd-around-said" role="status" onPointerEnter={after ? holdOn : undefined} onPointerLeave={after ? holdOff : undefined}
            onFocusIn={after ? holdOn : undefined} onFocusOut={after ? holdOff : undefined}>
            {/* A place that gave no answer: the kit's words on screen ("Canvas board not confirmed"); what to do in the title, and
                read out after them. */}
            {message && <span key={`said-${message.at}`} class="bd-around-msg" data-ok={String(message.ok)}
              title={message.hint ? `${asSentence(message.text)} ${message.hint}` : message.text}>
              <span class="ell">{message.text}</span>{message.hint && <span class="sr-only">{`${asSentence(message.text).slice(message.text.length)} ${message.hint}`}</span>}
            </span>}
            {after && <span key={`after-${after.key}`} class="bd-around-msg bd-feedback-after">
              <span class="ell">{doneLine(after.from, after.marked)}</span>
              {p.onUndo && <button type="button" class={linkButtonClass("muted", "inline", "always", "bd-feedback-undo")} onClick={() => {
                p.onUndo?.(after.key);
                // The note is back: its Change this (else the count) takes the focus.
                requestAnimationFrame(() => {
                  const back = list.current?.querySelector<HTMLButtonElement>(`[data-note="${CSS.escape(after.key)}"] .bd-feedback-change`);
                  (back ?? toggle())?.focus();
                });
              }}>Undo</button>}
            </span>}
          </p>
          {items.map((x) => <span key={x.key} class="bd-around-item">{x.node}</span>)}
        </div>
      </div>
      {listOpen && p.ask && !filtered && <AskField busy={p.ask.busy} onAsk={p.ask.onAsk} onClose={close} focus={askFirst}
        {...(p.ask.places ? { places: p.ask.places } : {})} {...(p.ask.chosen ? { chosen: p.ask.chosen } : {})} {...(p.ask.onToggle ? { onToggle: p.ask.onToggle } : {})} />}
      {listOpen && notes.length === 0 && <p class="bd-ask-none">{NO_NOTES_LINE}</p>}
      {listOpen && (rows.length > 0 || waiting.length > 0) && (
        <ul id={LIST_ID} ref={list} class="bd-feedback-list" aria-label={filtered && only ? notesFromLine(only.name) : "Notes that came back"}
          onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } }}>
          {/* Notes from one place: the line naming it, at the top of the list, with the link that shows them all. */}
          {filtered && only && (
            <li key="from" class="bd-feedback-from-line">
              <p ref={fromLine} class="bd-feedback-only" tabIndex={-1}>{notesFromLine(only.name)}</p>
              <button type="button" class={linkButtonClass("muted", "inline", "hover", "bd-feedback-all")} onClick={showAll}>{SHOW_ALL_NOTES}</button>
            </li>
          )}
          {waiting.length > 0 && (
            <li key="waiting" class="bd-ask-group bd-ask-waiting">
              <p class="bd-ask-heading">{WAITING_HEADING}</p>
              <ul class="bd-ask-answers" aria-label={WAITING_HEADING}>
                {waiting.map((q) => (
                  <li key={q.id} class="bd-ask-question" data-waiting={q.id}>
                    <span class="bd-ask-text">{q.text}</span>
                    {/* Where it went, as a note's chip says where it came from. */}
                    <span class="bd-ask-where">{q.to.map((t) => <Icon key={t} name={TRAIL_APP_ICON[t]} size={12} />)}<span>{waitingWhere(q.to)}</span></span>
                  </li>
                ))}
              </ul>
            </li>
          )}
          {rows.map((r) => (r.kind === "note" ? noteRow(r.note) : (
            <li key={`q-${r.id}`} class="bd-ask-group" data-question={r.id}>
              <p class="bd-ask-heading">{questionHeading(r)}</p>
              <ul class="bd-ask-answers" aria-label={`Answers to ${r.text}`}>{r.answers.map(noteRow)}</ul>
            </li>
          )))}
        </ul>
      )}
    </section>
  );
}
