// The end of a task with a setup that says how to work: what came out against what was asked, what is left, what the person's
// answers did, and one question back. Their words are taken as a lesson for the next task of this kind.
import { Button, Field, Icon, Pill } from "@mini/kit";
import { useState } from "preact/hooks";
import type { Met } from "../../core/harness/types";
import { whatTimeDid } from "../../core/harness/work";
import { copyText } from "../copy";
import { openRun } from "../common";
import type { Controller, UiState } from "../controller";
import "./work.css";

const MET: Readonly<Record<Met, { word: string; kind: "ok" | "warn" | "danger" }>> = { yes: { word: "Done", kind: "ok" }, partly: { word: "Partly", kind: "warn" }, no: { word: "Not done", kind: "danger" } };

export function WorkDone({ c, s, runId }: { c: Controller; s: UiState; runId: string }) {
  const w = s.workPanel?.w, o = w?.outcome;
  const [text, setText] = useState(""), [no, setNo] = useState<string>(), [sent, setSent] = useState(false);
  if (!w || !o || o.run !== runId) return null;
  const did = whatTimeDid(w).slice(0, 3), said = w.feedback?.run === runId ? w.feedback : undefined;
  const say = (v: Met) => void c.workPanel.feedback(v);
  const tell = async () => { const why = said && text.trim() ? await c.workPanel.feedback(said.value, text) : undefined; setNo(why); if (!why) { setText(""); setSent(true); } };
  return (
    <section class="wp-done" aria-label="What came out">
      <h4>What came out</h4>
      {(o.met.length > 0 || o.left.length > 0) && (
        <ul class="wp-list">
          {o.met.map((m) => (
            <li key={m.what} class="wp-row">
              <span class="wp-grow">{m.what}{(m.note || (m.state === "yes" && !m.step)) && <span class="muted wp-small wp-block">{[m.note, m.state === "yes" && !m.step ? "The Agent says so. No step shows it" : ""].filter(Boolean).join(". ")}</span>}</span>
              {m.step && <Button size="sm" kind="ghost" label={`See what shows it: ${m.what}`} onClick={() => openRun(c, runId)}>See why</Button>}
              <Pill kind={MET[m.state].kind}>{MET[m.state].word}</Pill>
            </li>
          ))}
          {o.left.map((l) => <li key={l} class="wp-row"><span class="wp-grow">{l}</span><Pill>Left to do</Pill></li>)}
        </ul>
      )}
      {!o.met.length && !o.left.length && <p class="wp-small">{o.text}</p>}
      {did.length > 0 && <div class="wp-part"><h4>What your answers did</h4><ul class="wp-list">{did.map(({ answer, settled }) => <li key={answer.id}>“{answer.said}” <span class="muted">decided: {settled.map((n) => n.about || n.text).join(", ")}</span></li>)}</ul></div>}
      {o.tell && <div class="wp-row"><span class="wp-grow"><span class="muted wp-small wp-block">For others on this work</span>{o.tell}</span><Button size="sm" kind="ghost" icon="copy" label="Copy the note for others" onClick={() => void copyText(o.tell!)}>Copy</Button></div>}
      <div class="wp-row wp-ask">
        {said ? <span class="wp-grow" role="status"><Icon name="check" size={12} /> {sent ? "Thank you. It will go by that next time." : said.value === "yes" ? "Thank you. It keeps what helped." : "Thank you. What should it do differently?"}</span>
          : <><span class="wp-grow">Was this what you needed?</span><Button size="sm" onClick={() => say("yes")}>Yes</Button><Button size="sm" onClick={() => say("partly")}>Partly</Button><Button size="sm" onClick={() => say("no")}>No</Button></>}
      </div>
      {said && !sent && (
        <form class="wp-form" onSubmit={(e) => { e.preventDefault(); void tell(); }}>
          <Field ariaLabel="For next time" placeholder={said.value === "yes" ? "Anything to remember for next time?" : "Measure on the old phone first"} value={text} onInput={setText} {...(no ? { error: no } : {})}
            trailing={text.trim() ? <Button size="sm" type="submit">Remember it</Button> : undefined} />
        </form>
      )}
    </section>
  );
}
