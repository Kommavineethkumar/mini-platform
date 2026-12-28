// A card's details on the screen (cardDetails.ts, useCardDetails.tsx): the marks a card carries for them, and the window they open in.
//
// The window shows the whole card: its words and picture, its notes, its checklist, its cover, and what people answered on it, which is
// CardAnswers.tsx as the board has it. Everything is stored as it is done, for everyone in the session, so there is no Save: a line at
// the foot says that it is, and offers Undo for the last step. Notes take several people at once (sharedWords.ts); their field keeps
// the caret where it was while other people's words come in.
import { useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import type { ComponentChildren, JSX } from "preact";
import { Avatar, Button, Checkbox, Dialog, Icon, IconButton, LinkButton, modPressed, RadioGroup } from "@mini/kit";
import { COVER_NAME, COVERS, DETAIL_LIMITS, NO_DETAIL, pastedSteps, progressText, saysMore, type CardDetail, type StepView } from "./cardDetailRules";
import { CardAnswers } from "./CardAnswers";
import { CardSizePick } from "./SizeStage";
import { sizeText, splitSize } from "./sizes";
import { SizesContext } from "./useSizes";
import { CardMedia } from "./CardMedia";
import { TASK_ICON } from "./addToTask";
import { CardWords, shortLinks } from "./CardWords";
import { RecordBlock, RecordWords } from "./RecordBlock";
import { moveCaret } from "./mergeWords";
import { dateText, isLabel, LABEL_ICON, LABEL_TEXT, oneLine, writerOf, type CardView } from "./model";
import { answerTime } from "./answers";
import { CardDetailsContext, STEPS_FULL, type CardDetailsHere, type Took } from "./useCardDetails";
import "./cardDetails.css";

export const CARD_DETAILS = "Card details";
export const NOTES_PLACEHOLDER = "Add notes: the thinking behind it, links, what to keep in mind";
export const NOT_TAKEN_BACK = "Someone changed this since, so it stays as it is";
const TOOK_MS = 9000;

// ------------------------------------------------------------------ on the card

const Bar = ({ d }: { d: CardDetail }) => (
  <span class="detail-bar" aria-hidden="true"><i style={{ inlineSize: `${(d.done / d.steps.length) * 100}%` } as JSX.CSSProperties} /></span>
);

/** A card's cover, along its top. Only a colour, so it says nothing to a screen reader. */
export function CardCover({ id }: { id: string }) {
  const cover = useContext(CardDetailsContext)?.details.get(id)?.cover;
  return cover ? <span class="card-cover" data-cover={cover} aria-hidden="true" /> : null;
}

/** What a card's details hold, under its words: how far its checklist is, and that it has notes. A press opens them. */
export function CardDetailMarks({ id, text }: { id: string; text: string }) {
  const b = useContext(CardDetailsContext), d = b?.details.get(id) ?? NO_DETAIL, size = useContext(SizesContext)?.sizes.get(id);
  if (!b || (!saysMore(d) && !size)) return null;
  const notes = d.notes.trim() !== "", steps = d.steps.length > 0, all = steps && d.done === d.steps.length;
  return (
    <button type="button" class="detail-marks" data-all={all ? "" : undefined} title="Open details (D)"
      aria-label={`Details of ${oneLine(text, 40)}: ${[size && sizeText(size.scale, size.size), steps && progressText(d), notes && "has notes"].filter(Boolean).join(", ")}`} onClick={() => b.open(id)}>
      {size && <span class="size-mark"><Icon name="layers" size={12} />{sizeText(size.scale, size.size)}</span>}
      {steps && <><Icon name={all ? "check" : "list"} size={12} /><span class="num">{d.done}/{d.steps.length}</span><Bar d={d} /></>}
      {notes && <span class="detail-notes-mark"><Icon name="note" size={12} />Notes</span>}
    </button>
  );
}

const STEP_LINE = /^\[([ x])\] /, RECAP_STEPS = 6;
/** What a card's details say, under it in the recap: its notes, short, and its steps with their ticks. The copies have all of it. */
export function RecapDetails({ lines: all }: { lines: readonly string[] }) {
  const { size, rest: lines } = splitSize(all);
  const notes = lines.filter((l) => !STEP_LINE.test(l)).join(" "), steps = lines.filter((l) => STEP_LINE.test(l)), more = steps.length > RECAP_STEPS + 1 ? steps.length - RECAP_STEPS : 0;
  return (
    <div class="recap-details">
      {size && <span class="recap-size">{`Size: ${size}`}</span>}
      {notes && <p dir="auto">{shortLinks(notes)}</p>}
      {steps.length > 0 && (
        <ul>
          {steps.slice(0, more ? RECAP_STEPS : undefined).map((l, i) => {
            const done = l.startsWith("[x]");
            return <li key={i} data-done={done ? "" : undefined}><span class="recap-tick">{done ? <Icon name="check" size={12} /> : null}<span class="sr-only">{done ? "Done:" : "To do:"}</span></span><span dir="auto">{shortLinks(l.replace(STEP_LINE, ""))}</span></li>;
          })}
          {more > 0 && <li><span class="recap-tick none" aria-hidden="true" />{more} more steps</li>}
        </ul>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ the notes

/** The notes' text as this person has it, drawn again whenever anyone changes it. */
function useWords(b: CardDetailsHere, card: string) {
  const [, draw] = useReducer((n: number) => n + 1, 0), words = b.words(card);
  useEffect(() => b.heard(card, () => draw(0)), [b.heard, b.words, card]);
  return words;
}

function Notes({ b, card, short }: { b: CardDetailsHere; card: string; short: string }) {
  const w = useWords(b, card), field = useRef<HTMLTextAreaElement>(null), typed = useRef(false);
  // Someone else's words change the field's text, which would throw the caret to its end: it goes back beside the words it stood at.
  const el = field.current, before = el && !typed.current && document.activeElement === el && el.value !== w.text ? { text: el.value, from: el.selectionStart, to: el.selectionEnd, top: el.scrollTop } : null;
  typed.current = false;
  useLayoutEffect(() => {
    const f = field.current;
    if (!f) return;
    if (before) { f.setSelectionRange(moveCaret(before.text, w.text, before.from), moveCaret(before.text, w.text, before.to)); f.scrollTop = before.top; }
    f.style.blockSize = "auto";
    if (f.scrollHeight) f.style.blockSize = `${f.scrollHeight + 2}px`;
  }, [w.text]);
  const left = DETAIL_LIMITS.notes - w.text.length;
  return (
    <>
      <textarea ref={field} class="inp detail-notes" dir="auto" rows={4} aria-label={`Notes on ${short}`} placeholder={NOTES_PLACEHOLDER} value={w.text} maxLength={DETAIL_LIMITS.notes}
        onInput={(e) => { typed.current = true; w.type(e.currentTarget.value); }} onBlur={() => { void w.flush(); }}
        onCompositionStart={() => w.hold(true)} onCompositionEnd={() => w.hold(false)} />
      {left < 200 && <p class="detail-hint num">{left > 0 ? `${left} characters left` : "These notes are full. Make them shorter to add more."}</p>}
    </>
  );
}

/** What the foot says of the notes and the steps. */
function Stored({ b, card }: { b: CardDetailsHere; card: string }) {
  const w = useWords(b, card);
  return w.state === "failed" ? <><Icon name="warn" size={14} /><span>Your notes are not saved yet.</span><LinkButton size="inline" onClick={() => { void w.flush(); }}>Try again</LinkButton></>
    : w.state === "offline" ? <><Icon name="info" size={14} />You are offline. This is sent when you are back.</>
      : w.state === "saving" ? "Saving…" : <><Icon name="check" size={14} />{b.shared ? "Saved for everyone" : "Saved"}</>;
}

// ------------------------------------------------------------------ the checklist

interface Drag { id: string; from: number; to: number; dy: number; size: number }

function Steps({ b, card, d, writes, took, say }: { b: CardDetailsHere; card: string; d: CardDetail; writes: boolean; took: (t: Took) => void; say: (text: string) => void }) {
  const list = useRef<HTMLUListElement>(null), add = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(""), [drag, setDrag] = useState<Drag | null>(null), [full, setFull] = useState(false);
  const { steps } = d;
  const more = (texts: readonly string[]) => {
    const over = b.add(card, texts), n = texts.length - over;
    setFull(over > 0);
    if (n > 0) say(n === 1 ? `Added ${oneLine(texts[0] ?? "", 40)}` : `Added ${n} steps`);
    return over < texts.length;
  };
  const send = () => { if (text.trim() !== "" && more([text])) setText(""); };
  const paste = (e: ClipboardEvent) => {
    const lines = pastedSteps(e.clipboardData?.getData("text/plain") ?? "");
    if (lines.length < 2) return;
    e.preventDefault();
    more(text.trim() ? [text, ...lines] : lines);
    setText("");
  };
  const to = (s: StepView, at: number) => {
    const place = Math.max(0, Math.min(at, steps.length - 1));
    if (steps[place]?.id === s.id) return;
    b.moveTo(card, s, place);
    say(`${oneLine(s.text, 40)} is step ${place + 1} of ${steps.length}`);
  };
  /** The rows' own places when a step is picked up: the others make way as it passes their middle. */
  const pick = (s: StepView, from: number) => (e: PointerEvent) => {
    if (e.button !== 0 || !writes || steps.length < 2) return;
    const grip = e.currentTarget as HTMLElement, rows = [...(list.current?.children ?? [])].map((r) => r.getBoundingClientRect()), own = rows[from], y0 = e.clientY;
    if (!own) return;
    e.preventDefault();
    grip.focus();
    try { grip.setPointerCapture(e.pointerId); } catch { /* gone already */ }
    let at = from;
    const move = (ev: PointerEvent) => {
      const dy = ev.clientY - y0, mid = own.top + own.height / 2 + dy;
      at = rows.reduce((n, r, i) => (i !== from && (i < from ? mid < r.top + r.height / 2 : mid > r.top + r.height / 2) ? (i < from ? Math.min(n, i) : Math.max(n, i)) : n), from);
      setDrag({ id: s.id, from, to: at, dy, size: own.height });
    };
    const end = (drop: boolean) => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", stop);
      window.removeEventListener("keydown", key, true);
      setDrag(null);
      if (drop && at !== from) to(s, at);
    };
    const up = () => end(true), stop = () => end(false);
    const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); stop(); } };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", stop);
    window.addEventListener("keydown", key, true);
  };
  // A step moved with the keys keeps the keyboard on its handle; one taken out hands it to the next.
  const remove = (s: StepView, i: number) => {
    const next = steps[i + 1] ?? steps[i - 1];
    took(b.remove(card, [s]));
    setTimeout(() => { (next ? list.current?.querySelector<HTMLElement>(`[data-step="${CSS.escape(next.id)}"] input`) : add.current)?.focus(); }, 0);
  };
  const shift = (i: number): number => (!drag || i === drag.from ? 0 : i > drag.from && i <= drag.to ? -drag.size : i < drag.from && i >= drag.to ? drag.size : 0);
  const done = steps.filter((s) => s.done);
  return (
    <>
      {steps.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
        <ul ref={list} role="list" class="detail-steps" data-dragging={drag ? "" : undefined} aria-label="Checklist">
          {steps.map((s, i) => (
            <Step key={s.id} b={b} card={card} s={s} writes={writes} took={took} dragged={drag?.id === s.id} y={drag?.id === s.id ? drag.dy : shift(i)} onNext={() => add.current?.focus()}
              grip={writes && steps.length > 1 ? (
                <button type="button" class="detail-grip" aria-label={`Move ${oneLine(s.text, 40)}, step ${i + 1} of ${steps.length}`} title="Drag, or press the up and down arrow keys" onPointerDown={pick(s, i)}
                  onKeyDown={(e) => { if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return; e.preventDefault(); to(s, i + (e.key === "ArrowUp" ? -1 : 1)); }}>
                  <Icon name="grip" size={14} />
                </button>
              ) : null}
              onRemove={() => remove(s, i)} />
          ))}
        </ul>
      )}
      {writes && (
        <form class="detail-add" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <Icon name="plus" size={14} />
          <input ref={add} class="inp" type="text" dir="auto" aria-label="Add a step" placeholder={steps.length ? "Add another step" : "Add a step"} value={text} maxLength={DETAIL_LIMITS.step}
            onInput={(e) => { setText(e.currentTarget.value); setFull(false); }} onPaste={paste} />
          {text.trim() !== "" && <Button size="sm" kind="primary" type="submit">Add</Button>}
        </form>
      )}
      {full && <p class="detail-hint" role="alert">{STEPS_FULL}</p>}
      {writes && done.length > 1 && <LinkButton size="inline" onClick={() => took(b.remove(card, done))}>{done.length === steps.length ? "Clear the checklist" : `Clear ${done.length} done`}</LinkButton>}
    </>
  );
}

function Step({ b, card, s, writes, took, grip, dragged, y, onNext, onRemove }: {
  b: CardDetailsHere; card: string; s: StepView; writes: boolean; took: (t: Took) => void; grip: ComponentChildren; dragged: boolean; y: number; onNext: () => void; onRemove: () => void;
}) {
  // While someone writes in a step, its field holds their words; what others make of the step meanwhile is joined to them as it is stored.
  const [draft, setDraft] = useState<{ base: string; text: string } | null>(null), now = useRef(draft), field = useRef<HTMLTextAreaElement>(null);
  now.current = draft;
  const set = (d: typeof draft) => { now.current = d; setDraft(d); };
  const store = () => {
    const d = now.current;
    set(null);
    if (d) { const t = b.rename(card, s, d.base, d.text.replace(/\s*\n\s*/g, " ").trim()); if (t) took(t); }
  };
  // Closing the window stores what is in the field.
  const storeNow = useRef(store);
  storeNow.current = store;
  useEffect(() => () => storeNow.current(), []);
  const text = draft?.text ?? s.text;
  useLayoutEffect(() => {
    const f = field.current;
    if (!f) return;
    f.style.blockSize = "auto";
    if (f.scrollHeight) f.style.blockSize = `${f.scrollHeight}px`;
  }, [text]);
  const short = oneLine(s.text, 60);
  return (
    <li class={`detail-step${s.done ? " done" : ""}${dragged ? " dragged" : ""}`} data-step={s.id} style={y ? { transform: `translateY(${y}px)` } : undefined}>
      {grip}
      <Checkbox checked={s.done} disabled={!writes} onChange={(on) => b.tick(card, s, on)} label={<span class="sr-only">{short}</span>} />
      {writes ? (
        <textarea ref={field} class="detail-step-text" dir="auto" rows={1} aria-label={`Words of step ${short}`} value={text} maxLength={DETAIL_LIMITS.step}
          onFocus={() => set({ base: s.text, text: s.text })} onInput={(e) => set({ base: now.current?.base ?? s.text, text: e.currentTarget.value })} onBlur={store}
          onKeyDown={(e) => {
            if (e.isComposing) return;
            if (e.key === "Enter") { e.preventDefault(); onNext(); }
            else if (e.key === "Escape" && draft && draft.text !== draft.base) { e.preventDefault(); e.stopPropagation(); set({ base: draft.base, text: draft.base }); }
          }} />
      ) : <span class="detail-step-text" dir="auto"><CardWords text={s.text} /></span>}
      {s.by && <span class="detail-who" title={`Done by ${s.by}`}><Avatar name={s.by} size={18} /><span class="sr-only">{`Done by ${s.by}`}</span></span>}
      {writes && <span class="detail-off"><IconButton icon="x" size={14} label={`Remove ${short}`} onClick={onRemove} /></span>}
    </li>
  );
}

// ------------------------------------------------------------------ the window

export interface CardDetailsDialogProps {
  view: CardView; lane: string; veiled: boolean;
  /** Who else has this card in front of them now. */
  here: readonly string[];
  /** Whether people answer or can answer this card, so there is something to show of it. */
  answers: boolean;
  /** Edit the card's own words, on the board; its task; a note of it. Left out where it cannot be done. */
  onEdit?: () => void; task?: { label: string; run: () => void } | null; onNote?: () => void;
}

export function CardDetailsDialog(p: CardDetailsDialogProps) {
  const b = useContext(CardDetailsContext);
  return b ? <Window {...p} b={b} /> : null;
}

function Window({ b, view, lane, veiled, here, answers, onEdit, task, onNote }: CardDetailsDialogProps & { b: CardDetailsHere }) {
  const { card, id } = view, d = b.details.get(id) ?? NO_DETAIL, writes = b.writes(id), size = useContext(SizesContext)?.sizes.get(id), short = oneLine(card.text, 60);
  const label = isLabel(card.label) ? card.label : null;
  const [last, setLast] = useState<(Took & { n: number }) | null>(null), [said, setSaid] = useState(""), held = useRef(false);
  const say = (text: string) => { setSaid(""); setTimeout(() => setSaid(text), 0); };
  const took = (t: Took) => { setLast((was) => ({ ...t, n: (was?.n ?? 0) + 1 })); };
  useEffect(() => {
    if (!last) return;
    const t = setInterval(() => { if (!held.current) setLast(null); }, TOOK_MS);
    return () => clearInterval(t);
  }, [last]);
  const undo = () => { const t = last; if (!t) return; setLast(null); void t.undo().then((ok) => say(ok ? `Undone: ${t.text.toLowerCase()}` : NOT_TAKEN_BACK)); };
  const undoNow = useRef(undo);
  undoNow.current = undo;
  // Ctrl+Z (Command+Z) takes the last step here back; in a field it is the field's own.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!modPressed(e) || e.shiftKey || e.altKey || e.repeat || e.key.toLowerCase() !== "z" || e.defaultPrevented) return;
      if (e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLInputElement && e.target.type === "text")) return;
      e.preventDefault();
      undoNow.current();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  const written = useMemo(() => (d.notesAt ? `${d.notesBy ? `${d.notesBy}, ` : ""}${answerTime(d.notesAt, Date.now())}` : ""), [d.notesAt, d.notesBy]);
  const go = (run: () => void) => () => { b.close(); setTimeout(run, 0); };
  const choose = (cover: CardDetail["cover"]) => { if (cover !== d.cover) took(b.cover(id, cover)); };
  // Where to start: at the notes of a card that has none yet, else at the card itself, so a phone's keyboard does not cover what is there.
  const first = writes && !saysMore(d) ? ".detail-notes" : ".detail-card";
  return (
    <Dialog title={CARD_DETAILS} sub={[lane, card.fromApp || card.by ? writerOf(card) : ""].filter(Boolean).join(" · ")} label={`Details of ${short}`} class="detail-dialog" width={880} still first={first} onClose={b.close}
      footer={<>
        <span class="detail-said" onFocusIn={() => { held.current = true; }} onFocusOut={() => { held.current = false; }}>
          {last ? <><span role="status">{last.text}</span><Button size="sm" onClick={undo}>Undo</Button></> : writes ? <Stored b={b} card={id} /> : <><Icon name="eye" size={14} />{b.readonly ? "You can look at this card, not change it" : "This lane is locked, so its cards stay as they are"}</>}
        </span>
        {task && <Button icon={TASK_ICON} onClick={go(task.run)}>{task.label}</Button>}
        {onNote && <Button icon="note" onClick={go(onNote)}>Make a note</Button>}
        <Button kind="primary" onClick={b.close}>Done</Button>
      </>}>
      <div class="detail-desk" data-details={id}>
        {/* The window starts here, so a screen reader reads the card first. */}
        <section class="detail-card" data-cover={d.cover ?? undefined} tabIndex={-1} aria-label="The card">
          {label && <span class="label-chip" data-label={label}><Icon name={LABEL_ICON[label]} size={12} />{LABEL_TEXT[label]}</span>}
          <CardMedia media={card.media} at={card.at} words={card.text} />
          <p class="detail-words" dir="auto"><RecordWords card={card} /></p>
          <RecordBlock card={card} />
          <p class="detail-meta">
            <span>{dateText(card.at, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
            {!veiled && view.votes > 0 && <span title={view.voters.join(", ")}><Icon name="up" size={12} />{view.votes === 1 ? "1 vote" : `${view.votes} votes`}</span>}
            {!writes && size && <span><Icon name="layers" size={12} />{sizeText(size.scale, size.size)}</span>}
            {here.length > 0 && <span class="detail-here"><span class="detail-dot" aria-hidden="true" />{here.length === 1 ? `${here[0]} is here too` : `${here.length} others are here`}</span>}
            {onEdit && writes && <LinkButton size="inline" onClick={go(onEdit)}>Edit the words</LinkButton>}
          </p>
        </section>
        <div class="detail-main">
          <section aria-label="Notes">
            <h3 class="detail-h">Notes{written && <span class="muted">{written}</span>}</h3>
            {writes ? <Notes b={b} card={id} short={short} /> : d.notes.trim() ? <p class="detail-notes-read" dir="auto"><CardWords text={d.notes.trim()} /></p> : <p class="detail-none">No notes on this card.</p>}
          </section>
          <section aria-label="Checklist">
            <h3 class="detail-h">Checklist{d.steps.length > 0 && <><span class="muted num" role="status">{progressText(d)}</span><Bar d={d} /></>}</h3>
            {!writes && d.steps.length === 0 && <p class="detail-none">No checklist on this card.</p>}
            <Steps b={b} card={id} d={d} writes={writes} took={took} say={say} />
          </section>
          {answers && <section aria-label="Answers"><h3 class="detail-h">Answers</h3><CardAnswers id={id} text={card.text} /></section>}
        </div>
        {writes && (
          <div class="detail-side">
          <CardSizePick id={id} took={took} />
          <section aria-label="Cover">
            <h3 class="detail-h">Cover</h3>
            <RadioGroup label="Cover" class="detail-covers">
              {/* biome-ignore lint/a11y/useSemanticElements: colour dots in a roving radio group, as in the report's choices */}
              <button type="button" role="radio" aria-checked={!d.cover} aria-label="No cover" title="No cover" class="detail-dot-pick none" onClick={() => choose(null)}><i /></button>
              {COVERS.map((c) => (
                // biome-ignore lint/a11y/useSemanticElements: colour dots in a roving radio group, as in the report's choices
                <button key={c} type="button" role="radio" aria-checked={d.cover === c} aria-label={COVER_NAME[c]} title={COVER_NAME[c]} class="detail-dot-pick" data-cover={c} onClick={() => choose(c)}><i /></button>
              ))}
            </RadioGroup>
          </section>
          </div>
        )}
        <span class="sr-only" role="status">{said}</span>
      </div>
    </Dialog>
  );
}
