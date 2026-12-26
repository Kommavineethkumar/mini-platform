// The small steps of an hour: ticked off as they are done, renamed where they stand, and one line under them for the next.
import { Icon, IconButton, useListMotion } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { oneLine, type Step, STEP_CHARS, STEPS_MAX } from "./workModel";

let made = 0;
const newId = () => `s${Date.now().toString(36)}${made++}`;

export function Steps({ steps, onChange }: { steps: Step[]; /** `soon`: kept at once, not after the last key. */ onChange: (steps: Step[], soon: boolean) => void }) {
  const [words, setWords] = useState(""), list = useRef<HTMLUListElement>(null), add = useRef<HTMLInputElement>(null), done = steps.filter(s => s.done).length;
  useListMotion(list, steps.map(s => s.id), {});
  const put = () => {
    // Several lines pasted at once are several steps.
    const next = words.split("\n").map(oneLine).filter(Boolean).slice(0, STEPS_MAX - steps.length);
    if (!next.length) return;
    onChange([...steps, ...next.map(text => ({ id: newId(), text, done: false }))], true); setWords("");
  };
  const drop = (id: string) => { onChange(steps.filter(s => s.id !== id), true); add.current?.focus(); };
  return <section class="wk-steps" aria-labelledby="wk-steps-h"><div class="card-head"><h2 id="wk-steps-h">Steps</h2>{steps.length > 0 && <span class="quiet" role="status">{done} of {steps.length} done</span>}</div>
    {steps.length > 0 && <ul ref={list}>{steps.map(s => <li key={s.id} data-flip-key={s.id} class={s.done ? "is-done" : undefined}>
      <input type="checkbox" class="wk-tick" checked={s.done} aria-label={s.text} onChange={() => onChange(steps.map(x => (x.id === s.id ? { ...x, done: !x.done } : x)), true)}/>
      <input class="wk-step" value={s.text} maxLength={STEP_CHARS} dir="auto" aria-label={`Step: ${s.text}`} onChange={e => { const text = oneLine(e.currentTarget.value); if (!text) { drop(s.id); return; } onChange(steps.map(x => (x.id === s.id ? { ...x, text } : x)), true); }}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); add.current?.focus(); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); e.currentTarget.value = s.text; e.currentTarget.blur(); } }}/>
      <IconButton icon="x" size={12} label={`Take out ${s.text}`} onClick={() => drop(s.id)}/>
    </li>)}</ul>}
    {steps.length < STEPS_MAX && <form class="wk-add" onSubmit={e => { e.preventDefault(); put(); }}><Icon name="plus" size={14}/><input id="wk-step" ref={add} value={words} maxLength={STEP_CHARS} dir="auto" aria-label="Add a step" placeholder={steps.length ? "Another step" : "The first small step"} onInput={e => setWords(e.currentTarget.value)}
      onPaste={e => { const t = e.clipboardData?.getData("text/plain") ?? ""; if (!t.trim().includes("\n")) return; e.preventDefault(); const next = t.split("\n").map(l => oneLine(l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ""))).filter(Boolean).slice(0, STEPS_MAX - steps.length); onChange([...steps, ...next.map(text => ({ id: newId(), text, done: false }))], true); }}
      onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setWords(""); e.currentTarget.blur(); } }}/></form>}
  </section>;
}
