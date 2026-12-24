// The holder's answer to "How is it going?", drawn in Portal's Needs you: on track in one
// press, what is in the way in one line, or a new due date. What is sent and when it is not is going.ts.
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, DateField, Field, useFocusScope } from "@mini/kit";
import { checkAnswer, setAnswer, type Answer } from "./answerStore";
import { moveDue, tellHow, type GoingPorts, type GoingRead, type GoingTask } from "./going";
import { dateWords, stuckBody, trackBody } from "./handover";
import "./howAnswer.css";

/** One line, well under the portal's 4,000 for a comment. */
export const STUCK_MAX = 500;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export interface HowAnswerProps<T extends GoingTask> {
  /** The answer's key, and the answer as it is now (`useAnswer`). */
  id: string; a: Answer;
  /** Who is told. */
  asker: { id: string; name: string };
  /** The question it answers. */
  question?: string | undefined;
  /** The due date the person sees. */
  due: string | null;
  ports: GoingPorts<T>; meId: string;
  seen(r: GoingRead<T>): void;
  /** Something else on the page is being saved. */
  off?: boolean;
  /** One row of several: no button stands out from the rest of the page. */
  calm?: boolean;
  /** Which box "Cancel" goes back to: the three buttons, by the name the caller gave them. */
  rest?: string;
}

export function HowAnswer<T extends GoingTask>({ id, a, asker, question, due, ports, meId, seen, off, calm, rest = "" }: HowAnswerProps<T>) {
  const root = useRef<HTMLElement>(null), box = a.open === "stuck" || a.open === "time" ? a.open : "";
  const [day, setDay] = useState("");
  /** The date it had when the box was opened, or when they were last told that it changed: what the new one is moved from. */
  const [from, setFrom] = useState(due);
  const sending = a.phase === "sending", wait = sending || !!off;
  const all = { ports, meId, parentId: question, seen: (r: GoingRead<T>) => { setFrom(r.task.due ?? null); seen(r); } };

  // The keyboard goes into the box that opens, back to the button that opened it, and stays here when a press came to nothing.
  const was = useRef({ box, sending });
  useLayoutEffect(() => {
    const before = was.current, el = root.current, find = (q: string) => el?.querySelector<HTMLElement>(q);
    was.current = { box, sending };
    if (box !== before.box) (box ? find("input") : find(`[data-how="${before.box}"] button`))?.focus({ preventScroll: true });
    else if (before.sending && !sending && document.activeElement === document.body) (find("input") ?? find("button:not(:disabled)"))?.focus({ preventScroll: true });
  }, [box, sending]);

  const open = (to: string) => { if (to === "time") setFrom(due); setAnswer(id, { open: to, notice: "" }); };
  const close = () => { if (!sending) setAnswer(id, { open: rest, notice: "" }); };
  const tell = (body: (place: string | null | undefined) => string) => { if (!wait) void tellHow(id, { ...all, body }); };
  const move = () => { if (!wait) void moveDue(id, { ...all, asker, from, to: day }); };

  const long = a.text.length > STUCK_MAX, notice = a.notice && <p class="how-notice" role="alert">{a.notice}</p>;
  const told = <span class="how-told">{asker.name} is told. Everyone on the board can read it.</span>;
  const check = <Button size="sm" onClick={() => void checkAnswer(id, ports, meId)}>Check again</Button>;
  const dayProblem = !day ? "" : day < today() ? "Choose today or a later day." : day === from ? "That is the date it has now." : "";

  if (a.moved) return (
    <section ref={root} class="how" aria-label="How it is going">
      <p class="how-notice" role="alert"><b>The due date is changed, but {asker.name} was not told yet.</b> {a.notice}</p>
      <div class="how-acts">{a.phase === "unclear" ? check : <Button size="sm" kind="primary" disabled={wait} busy={sending} onClick={move}>{sending ? "Sending…" : `Tell ${asker.name}`}</Button>}</div>
    </section>
  );
  if (box) return (
    <Box el={root} label={box === "stuck" ? "What is in the way" : "New due date"} onClose={close}>
      {box === "stuck"
        ? <Field label="What is in the way" value={a.text} disabled={sending || a.phase === "unclear"} placeholder="Waiting for the printer" error={long ? `Keep it under ${STUCK_MAX} characters.` : undefined}
          onInput={(text) => setAnswer(id, { text })} onEnter={() => { if (a.text.trim() && !long && a.phase === "idle") tell(place => stuckBody(asker.id, a.text, place)); }} />
        : <DateField label="New due date" value={day} min={today()} max="2200-12-31" disabled={sending || a.phase === "unclear"} onInput={setDay}
          hint={a.notice ? undefined : from ? `It is ${dateWords(from)} now.` : "It has no date now."} {...(dayProblem ? { error: dayProblem } : {})} />}
      {notice}
      <div class="how-acts">
        {a.phase === "unclear" ? check
          : box === "stuck" ? <Button size="sm" kind="primary" disabled={wait || !a.text.trim() || long} busy={sending} onClick={() => tell(place => stuckBody(asker.id, a.text, place))}>{sending ? "Sending…" : `Tell ${asker.name}`}</Button>
            : <Button size="sm" kind="primary" disabled={wait || !day || !!dayProblem} busy={sending} onClick={move}>{sending ? "Moving…" : `Move it and tell ${asker.name}`}</Button>}
        <Button size="sm" disabled={sending} onClick={close}>Cancel</Button>
      </div>
      {told}
    </Box>
  );
  return (
    <section ref={root} class="how" aria-label="How it is going">
      {notice}
      <div class="how-acts">
        {a.phase === "unclear" ? check : <>
          <Button size="sm" kind={calm ? "" : "primary"} disabled={wait} busy={sending} onClick={() => tell(place => trackBody(asker.id, place))}>{sending ? "Sending…" : "On track"}</Button>
          <span data-how="stuck"><Button size="sm" disabled={wait} onClick={() => open("stuck")}>Stuck…</Button></span>
          <span data-how="time"><Button size="sm" disabled={wait} onClick={() => open("time")}>Need more time…</Button></span>
        </>}
      </div>
      {told}
    </section>
  );
}

/** Escape closes this, and not the sheet it is in; what was typed stays. */
function Box({ el, label, onClose, children }: { el: { current: HTMLElement | null }; label: string; onClose: () => void; children: ComponentChildren }) {
  useFocusScope(el, { autofocus: false, restore: false, onEscape: onClose });
  return <section ref={el} class="how" aria-label={label}>{children}</section>;
}
