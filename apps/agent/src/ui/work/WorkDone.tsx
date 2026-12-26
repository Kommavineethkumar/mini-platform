// The end of a task with a setup that says how to work: what came out against what was asked, what is left, what the person's
// answers did, and one question back. Their words are taken as a lesson for the next task of this kind.
import { Button, Field, Icon } from "@mini/kit";
import { useState } from "preact/hooks";
import { sayNumber, standOf } from "../../core/harness/numbers";
import type { Met, WorkState } from "../../core/harness/types";
import { whatTimeDid } from "../../core/harness/work";
import { copyText } from "../copy";
import { openRun } from "../common";
import type { Controller, UiState } from "../controller";
import "./work.css";
import "./together.css";

const MET: Readonly<Record<Met, string>> = { yes: "Done", partly: "Partly done", no: "Not done" };

/** One question back at the end, and the words for next time. The same under the result in the chat and on the canvas. */
export function Feedback({ c, w, runId }: { c: Controller; w: WorkState; runId: string }) {
  const [text, setText] = useState(""), [no, setNo] = useState<string>(), [sent, setSent] = useState(false), said = w.feedback?.run === runId ? w.feedback : undefined;
  const say = (v: Met) => void c.workPanel.feedback(v);
  const tell = async () => { const why = said && text.trim() ? await c.workPanel.feedback(said.value, text) : undefined; setNo(why); if (!why) { setText(""); setSent(true); } };
  return (
    <>
      <div class="wp-row wp-ask wd-back">
        {said ? <span class="wp-grow" role="status"><Icon name="check" size={12} /> {sent ? "Thank you. It will go by that next time." : said.value === "yes" ? "Thank you. It keeps what helped." : "Thank you. What should it do differently?"}</span>
          : <><span class="wp-grow">Was this what you needed?</span><span class="wd-answers"><Button size="sm" onClick={() => say("yes")}>Yes</Button><Button size="sm" onClick={() => say("partly")}>Partly</Button><Button size="sm" onClick={() => say("no")}>No</Button></span></>}
      </div>
      {said && !sent && (
        <form class="wp-form" onSubmit={(e) => { e.preventDefault(); void tell(); }}>
          <Field ariaLabel="For next time" placeholder={said.value === "yes" ? "Anything to remember for next time?" : "Measure on the old phone first"} value={text} onInput={setText} {...(no ? { error: no } : {})}
            trailing={text.trim() ? <Button size="sm" type="submit">Remember it</Button> : undefined} />
        </form>
      )}
    </>
  );
}

export function WorkDone({ c, s, runId, onCanvas }: { c: Controller; s: UiState; runId: string; onCanvas?: () => void }) {
  const w = s.workPanel?.w, o = w?.outcome;
  if (!w || !o || o.run !== runId) return null;
  const did = whatTimeDid(w).slice(0, 3), numbers = w.targets.flatMap((t) => { const x = standOf(t); return x.now === undefined ? [] : [{ t, x }]; }).slice(0, 3);
  return (
    <section class="wp-done" aria-label="What came out">
      <div class="wd-top"><h4>What came out</h4>{onCanvas && <Button size="sm" kind="ghost" onClick={onCanvas}>See it on the canvas</Button>}</div>
      {numbers.length > 0 && <div class="wd-numbers">{numbers.map(({ t, x }) => (
        <div key={t.id}><span class="muted wp-small">{t.text}</span><span class="tg-reads"><b>{sayNumber(x.now!, t.unit)}</b>{x.before !== undefined && <span class="muted wp-small">was {sayNumber(x.before, t.unit)}</span>}</span></div>
      ))}</div>}
      {(o.met.length > 0 || o.left.length > 0) && (
        <ul class="wp-list wd-list">
          {o.met.map((m) => (
            <li key={m.what} data-state={m.state}>
              <span class="wd-mark" aria-hidden="true"><Icon name={m.state === "yes" ? "check" : m.state === "partly" ? "minus" : "x"} size={11} /></span>
              <span class="wp-grow">{m.what}{(m.note || m.state !== "yes" || !m.step) && <span class="muted wp-small wp-block">{[m.state !== "yes" ? MET[m.state] : "", m.note, m.state === "yes" && !m.step ? "The Agent says so. No step shows it" : ""].filter(Boolean).join(". ")}</span>}</span>
              {m.state === "yes" && <span class="sr-only">Done</span>}
              {m.step && <Button size="sm" kind="ghost" label={`See what shows it: ${m.what}`} onClick={() => openRun(c, runId)}>See why</Button>}
            </li>
          ))}
          {o.left.map((l) => <li key={l} data-state="left"><span class="wd-mark" aria-hidden="true" /><span class="wp-grow">{l}<span class="muted wp-small wp-block">Left to do</span></span></li>)}
        </ul>
      )}
      {!o.met.length && !o.left.length && <p class="wp-small">{o.text}</p>}
      {did.length > 0 && <div class="wp-part"><h4>What your answers did</h4><ul class="wp-list">{did.map(({ answer, settled }) => <li key={answer.id}>“{answer.said}” <span class="muted">decided: {settled.map((n) => n.about || n.text).join(", ")}</span></li>)}</ul></div>}
      {o.tell && <div class="wp-row"><span class="wp-grow"><span class="muted wp-small wp-block">For others on this work</span>{o.tell}</span><Button size="sm" kind="ghost" icon="copy" label="Copy the note for others" onClick={() => void copyText(o.tell!)}>Copy</Button></div>}
      <Feedback c={c} w={w} runId={runId} />
    </section>
  );
}
