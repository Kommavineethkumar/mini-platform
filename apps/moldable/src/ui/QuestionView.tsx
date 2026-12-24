// A question on a page, where the page has it: what is asked, the answer to fill in, and who changed it last. The answer is a value and
// never runs; scripts read it by the name shown (core/questions.ts).
import { useRef, useState } from "preact/hooks";
import { ago, Button, ErrorNote, Field, Select } from "@mini/kit";
import { answerFrom, said, withAnswer, type Question } from "../core/questions";
import { focusLost } from "./hooks";

interface Typed { text: string; /** The answer it was typed over. */ was: Question["answer"] }
/** What was typed and not saved, for as long as the app is open: the page goes when another one is looked at. */
const unsaved = new WeakMap<object, Map<string, Typed>>();

export interface QuestionProps {
  /** The snippet's id, and what lives as long as the app does. */
  id: string; owner: object;
  question: Question;
  /** The snippet it stands in. */
  source: string;
  /** Why scripts are not given the answer. */
  problem?: string;
  /** Who changed it last, on a page a team shares. `by` is absent for this person. */
  last?: { by?: string; at: number; waiting: boolean };
  /** Puts `source` there in the place of `over`, what the person saw. Gives why it was not taken. Absent for a person who may only look. */
  onAnswer?(source: string, over: string): Promise<string | null>;
}

export function QuestionView({ id, owner, question: q, source, problem, last, onAnswer }: QuestionProps) {
  const kept = unsaved.get(owner) ?? new Map<string, Typed>();
  unsaved.set(owner, kept);
  // A teammate's answer does not take away what the person typed.
  const [typed, keepTyped] = useState(kept.get(id));
  const setTyped = (now: Typed | undefined) => { if (now) kept.set(id, now); else kept.delete(id); keepTyped(now); };
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const there = q.answer === undefined ? "" : String(q.answer), text = typed?.text ?? there;
  const set = (now: string) => { setError(""); setTyped(now === there ? undefined : { text: now, was: typed ? typed.was : q.answer }); };
  const save = async () => {
    if (!typed || !onAnswer || busy) return;
    const got = answerFrom(q, typed.text);
    if ("problem" in got) return setError(got.problem);
    setBusy(true);
    setError("");
    const refused = await onAnswer(withAnswer(source, got.answer), source).catch(() => "Not saved. Try again.");
    setBusy(false);
    // Refused, it is still in the field.
    if (refused) return setError(refused);
    // What was typed meanwhile is the next answer.
    if (kept.get(id) === typed) setTyped(undefined);
    // The button leaves with what it did.
    requestAnimationFrame(() => { if (focusLost()) form.current?.querySelector<HTMLElement>("input, select")?.focus(); });
  };
  const news = typed && typed.was !== q.answer;
  return (
    <div class="sf-ask">
      <p class="sf-p sf-ask-what" dir="auto">{q.ask}</p>
      {onAnswer ? (
        <form ref={form} class="sf-pick-ask" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <div class="sf-grow">
            {q.kind === "choice"
              ? <Select ariaLabel={q.ask} value={text} onChange={set} options={[{ value: "", label: "No answer yet" }, ...q.choices.map((c) => ({ value: c, label: c }))]} />
              : <Field ariaLabel={q.ask} value={text} onInput={set} placeholder={q.kind === "number" ? "A number" : "A short text"} />}
          </div>
          {typed && <Button type="submit" busy={busy} disabled={busy}>Save the answer</Button>}
        </form>
      ) : <p class="sf-p"><strong dir="auto">{q.answer === undefined ? "No answer yet" : typeof q.answer === "number" ? said(q.answer) : q.answer}</strong></p>}
      <ErrorNote error={error} />
      {news && <p class="sf-muted" role="status">{last?.by ? <bdi>{last.by}</bdi> : "Someone"} changed the answer while you were writing. {q.answer === undefined ? "There is none now." : <>It is <bdi>{said(q.answer)}</bdi> now.</>}</p>}
      {q.wrong !== undefined && <p class="sf-error-text"><bdi>“{q.wrong}”</bdi> is {q.kind === "number" ? "not a number" : "not one of the choices"}, so it does not count as an answer.</p>}
      {problem ? <p class="sf-error-text">Scripts do not get this answer. {problem}</p> : null}
      <p class="sf-muted">
        {last && q.answer !== undefined && <>{last.by ? <>Last changed by <bdi>{last.by}</bdi></> : "Last changed by you"}, {last.waiting ? "waiting for a connection" : ago(last.at)}. </>}
        {!problem && <>Scripts read the answer as <code>{q.name}</code>.</>}
      </p>
    </div>
  );
}
