// The project's own questions in the check-in form: one box for each, under Blockers, and any of them can stay empty. What was typed
// stays, with the words it was an answer to, when a teammate rewords, moves or takes out the question meanwhile. See questions.ts.
import { useRef, useState } from "preact/hooks";
import { LinkButton, TextArea } from "@mini/kit";
import { fieldsOf, saysSomething, withAnswer, type Answer, type AskField, type Question } from "./questions";

/** `list`: null while the questions are not known. `onType`: the answers after a change; `composing`: whether an input method is in the middle of a word in this box. */
export function QuestionFields({ list, answers, onType, composing }: { list: Question[] | null; answers: readonly Answer[]; onType(change: (now: readonly Answer[]) => Answer[]): void; composing(id: string, yes: boolean): void }) {
  const [held, setHeld] = useState<{ id: string; asked: string; order: string[] } | null>(null), box = useRef<HTMLDivElement>(null);
  const fields = fieldsOf(list, answers, held);
  if (!fields.length) return null;
  const why = (f: AskField) => f.gone ? <>Your team does not ask this any more. {f.text.trim() ? "What you wrote is still posted with your check-in, unless you clear it." : ""}</>
    : f.now !== undefined ? <>Your team now asks “<bdi>{f.now}</bdi>”. What you wrote is posted under the question you answered.</> : undefined;
  const write = (f: AskField, text: string) => onType(now => withAnswer(now, f.id, f.now ?? f.words, text));
  return <div ref={box} class="stack asked" onFocusOut={e => { if (!(e.relatedTarget instanceof Node) || !box.current?.contains(e.relatedTarget)) setHeld(null); }}>
    <span class="sr-only" role="status">{fields.filter(f => f.gone || f.now !== undefined).map(f => f.gone ? `Your team does not ask “${f.words}” any more. What you wrote is kept.` : `Your team now asks “${f.now}” in place of “${f.words}”. What you wrote is kept.`).join(" ")}</span>
    {fields.map(f => <div key={f.id} class="asked-field" data-asked={f.id}
      onFocusIn={() => { if (held?.id !== f.id) setHeld({ id: f.id, asked: f.words, order: fields.map(x => x.id) }); }}
      onCompositionStart={() => composing(f.id, true)}
      onCompositionEnd={e => { if (e.target instanceof HTMLTextAreaElement) write(f, e.target.value); composing(f.id, false); }}>
      <TextArea label={f.words} value={f.text} rows={Math.min(8, Math.max(2, f.text.split("\n").length))} placeholder="If you like" hint={why(f)} onInput={text => write(f, text)} />
      {f.now !== undefined && <LinkButton onClick={() => {
        onType(now => now.map(a => (a.id === f.id && saysSomething(a) ? { ...a, asked: f.now ?? a.asked } : a)));
        box.current?.querySelector<HTMLTextAreaElement>(`[data-asked="${f.id}"] textarea`)?.focus();
      }}>Answer the new question</LinkButton>}
    </div>)}
  </div>;
}
