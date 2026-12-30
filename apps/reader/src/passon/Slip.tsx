// Turn words into a task, event or card (Labs: `labsPassOn`): the slip the pill turns into, where the pill was. The words as a
// title to change, the one thing its kind needs, and one button that says where it goes. Enter adds, Escape puts it away. Nothing
// is sent before that press but, for an event with no day in its words, a length to Schedule, which answers with open times.
import type { JSX } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, DateInput, Icon, IconButton, TextArea } from "@mini/kit";
import { read } from "../neighbours/client";
import { BAR, chipPlace, type SelectionEnd } from "../study/ExcerptChip";
import { ACTIONS, addWords, APP_NAME, cardInput, eventInput, KIND_ICON, readOpenTimes, SIDE_MAX, taskInput, timesInput, whenWords, whoSees, type From, type OpenTime } from "./apps";
import type { Kind } from "./model";
import { clipWords, oneClean } from "./text";
import { dayIn, startIn, termIn, TITLE_MAX, titleOf } from "./words";

/** After this long with no answer the person is told, and may close the slip. What was sent may still be done. */
export const LATE_MS = 15_000;

export interface Ask { kind: Kind; title: string; input: Record<string, unknown> }
export interface Hooks { signal: AbortSignal; /** Mini asks the person first. */ waiting(): void }

const TITLE_WORD: Record<Kind, string> = { task: "New task", event: "New event", card: "New card" };

export function Slip({ kind, id, from, team, end, still, canAskTimes, root, stage, onSend, onClose }: {
  kind: Kind; id: string; from: From; team: boolean;
  /** Where the words were on screen when the pill was pressed. */
  end: NonNullable<ReturnType<SelectionEnd>>;
  /** It was opened from a list beside the page, and does not move with the page. */
  still: boolean;
  canAskTimes: boolean;
  root: { current: HTMLElement | null }; stage: { current: HTMLElement | null };
  /** Sends it. "" when it was made (the slip is then gone), else why not. */
  onSend(ask: Ask, hooks: Hooks): Promise<string>;
  onClose(): void;
}) {
  const now = useRef(new Date());
  const [title, setTitle] = useState(() => titleOf(from.passage));
  const [front, setFront] = useState(() => termIn(from.passage));
  const [back, setBack] = useState(() => clipWords(from.passage, SIDE_MAX));
  const [due, setDue] = useState(() => dayIn(from.passage, now.current));
  const [start, setStart] = useState(() => startIn(from.passage, now.current));
  const [times, setTimes] = useState<OpenTime[]>([]);
  const [busy, setBusy] = useState<"" | "sending" | "waiting">("");
  const [problem, setProblem] = useState("");
  const form = useRef<HTMLFormElement>(null), sent = useRef<{ stop: AbortController; waiting: boolean } | null>(null), live = useRef(true);
  const note = useId();

  useEffect(() => {
    live.current = true;
    // Closed while Mini still asks the person: the question goes with it, and nothing is added. Once sent, it is sent.
    return () => { live.current = false; if (sent.current?.waiting) sent.current.stop.abort(); };
  }, []);
  useEffect(() => {
    if (kind !== "event" || start.date || !canAskTimes) return;
    void read(ACTIONS.openTimes, timesInput).then((r) => { if (live.current) setTimes(readOpenTimes(r)); });
  }, []);

  // ---- where it stands: by the words, moving with them, and always inside the pane -------------------------------------
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const from0 = useRef({ x: stage.current?.scrollLeft ?? 0, y: stage.current?.scrollTop ?? 0 });
  const place = () => {
    const el = form.current, b = root.current?.getBoundingClientRect(), s = stage.current;
    if (!el || !b) return;
    const dx = still ? 0 : (s?.scrollLeft ?? 0) - from0.current.x, dy = still ? 0 : (s?.scrollTop ?? 0) - from0.current.y, size = { w: el.offsetWidth, h: el.offsetHeight };
    const to = chipPlace({ x: end.x - dx, y: end.y - dy, top: end.top - dy }, b, size), y = Math.max(BAR, Math.min(to.y, b.height - size.h - 8));
    setAt((was) => (was && was.x === to.x && was.y === y ? was : { x: to.x, y }));
  };
  useLayoutEffect(place);
  // The title takes the keyboard once the slip stands in its place: until then it is unseen, and what is unseen takes none.
  const placed = at !== null;
  useLayoutEffect(() => {
    const field = placed ? form.current?.querySelector<HTMLInputElement>("input, textarea") : null;
    field?.focus({ preventScroll: true });
    field?.select();
  }, [placed]);
  useEffect(() => {
    const s = stage.current;
    s?.addEventListener("scroll", place, { passive: true });
    window.addEventListener("resize", place);
    return () => { s?.removeEventListener("scroll", place); window.removeEventListener("resize", place); };
  }, []);

  // Escape also puts it away after a press on the page, unless a field or another layer has the keyboard.
  const closeNow = useRef(onClose);
  closeNow.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.defaultPrevented || (e.target instanceof Element && e.target.closest("input, textarea, [role='dialog'], [role='menu']"))) return;
      e.preventDefault();
      e.stopPropagation();
      closeNow.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  /** What would be sent, or the field that is missing and what to say about it. */
  const ask = (): Ask | { missing: string; say: string } => {
    if (kind === "card") {
      const input = cardInput(front, back);
      return !input.front ? { missing: "front", say: "Write a question or a word for the front." } : !input.back ? { missing: "back", say: "Write the answer for the back." } : { kind, title: input.front, input };
    }
    const said = clipWords(oneClean(title), TITLE_MAX);
    if (!said) return { missing: "title", say: "Give it a title." };
    if (kind === "task") return { kind, title: said, input: taskInput(from, said, due) };
    if (!start.date || !start.time) return { missing: start.date ? "time" : "day", say: "Pick a day and a time." };
    return { kind, title: said, input: eventInput(from, id, said, start.date, start.time) };
  };
  const send = async () => {
    if (busy) return;
    const made = ask();
    if ("missing" in made) { setProblem(made.say); form.current?.querySelector<HTMLElement>(`[name="${made.missing}"]`)?.focus(); return; }
    const mine = { stop: new AbortController(), waiting: false };
    sent.current = mine;
    setProblem("");
    setBusy("sending");
    const timer = setTimeout(() => {
      if (!live.current || sent.current !== mine || mine.waiting) return;
      sent.current = null;
      setBusy("");
      setProblem(`${APP_NAME[kind]} has not answered yet. Look there before you add it again.`);
    }, LATE_MS);
    const why = await onSend(made, { signal: mine.stop.signal, waiting: () => { mine.waiting = true; if (live.current) setBusy("waiting"); } });
    clearTimeout(timer);
    mine.waiting = false;
    if (!live.current || sent.current !== mine) return;
    sent.current = null;
    setBusy("");
    setProblem(why);
  };

  const keys = (e: JSX.TargetedKeyboardEvent<HTMLFormElement>) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
    // A line break has no place on a card's side here, so Enter adds from that field as from the others.
    else if (e.key === "Enter" && e.target instanceof HTMLTextAreaElement) { e.preventDefault(); if (!e.repeat) void send(); }
  };
  const text = (name: string, label: string, value: string, set: (v: string) => void, max: number) => (
    <input class="inp" name={name} type="text" aria-label={label} placeholder={label} value={value} maxLength={max} readOnly={!!busy} autocomplete="off" onInput={(e) => set(e.currentTarget.value)} />
  );
  const when = (name: string, label: string, type: "date" | "time", value: string, set: (v: string) => void) => (
    // biome-ignore lint/a11y/noLabelWithoutControl: the date box in it is an input
    <label class="pass-when"><span>{label}</span>{type === "date"
      ? <DateInput class="inp" name={name} value={value} readOnly={!!busy} onInput={set} />
      : <input class="inp" name={name} type={type} value={value} readOnly={!!busy} onInput={(e) => set(e.currentTarget.value)} />}</label>
  );
  return (
    <form ref={form} class="pass-slip" data-kind={kind} aria-label={`${TITLE_WORD[kind]} from ${still ? "these words" : "the words you selected"}`} aria-describedby={note} data-mini-region="pass-on" data-mini-region-label={TITLE_WORD[kind]} noValidate
      style={{ left: `${at?.x ?? 0}px`, top: `${at?.y ?? 0}px`, visibility: at ? undefined : "hidden" }}
      onKeyDown={keys} onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <div class="pass-row">
        <span class="pass-kind" aria-hidden="true"><Icon name={KIND_ICON[kind]} size={14} /></span>
        {kind === "card" ? text("front", "Front: a question or a word", front, setFront, SIDE_MAX) : text("title", "Title", title, setTitle, TITLE_MAX)}
      </div>
      {kind === "card" && <CardBack value={back} busy={!!busy} onInput={setBack} />}
      {times.length > 0 && <fieldset class="pass-times" aria-label="Open times on your schedule">
        {times.map((t) => {
          const on = t.date === start.date && t.time === start.time;
          return <button key={`${t.date}${t.time}`} type="button" class="chip" aria-pressed={on} data-on={on ? "1" : undefined} disabled={!!busy} onClick={() => { setStart(t); setProblem(""); }}>{whenWords(`${t.date}T${t.time}`, now.current.getTime())}</button>;
        })}
      </fieldset>}
      <div class="pass-row pass-foot">
        {kind === "task" && when("due", "Due", "date", due, setDue)}
        {kind === "event" && when("day", "Day", "date", start.date, (date) => setStart((s) => ({ ...s, date })))}
        {kind === "event" && when("time", "Time", "time", start.time, (time) => setStart((s) => ({ ...s, time })))}
        <Button type="submit" kind="primary" size="sm" busy={!!busy}>{busy === "sending" ? "Adding…" : addWords(kind, team)}</Button>
      </div>
      <p id={note} class="pass-who">{whoSees(kind, team)}</p>
      <p class="pass-said" role="status" data-problem={problem ? "" : undefined}>{busy === "waiting" ? "Waiting for your approval in Mini." : problem}</p>
      <span class="pass-close"><IconButton icon="x" size={14} label="Close without adding" onClick={onClose} /></span>
    </form>
  );
}

/** The passage, which is the answer, on two lines. */
function CardBack({ value, busy, onInput }: { value: string; busy: boolean; onInput(v: string): void }) {
  return <TextArea ariaLabel="Back: the answer" value={value} rows={2} maxLength={SIDE_MAX} disabled={busy} onInput={onInput} />;
}
