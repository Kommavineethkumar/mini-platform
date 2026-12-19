// Recipes by doing (labs.recdo; state/recdoStore.ts): the recording pill and the draft's review.
//
// The pill shows the whole time a recording is on, in the top bar, which a page never covers. Record is offered only while the classic
// top bar is on screen, and a recording stops if a frame style, full skin or the launcher strip takes the bar away
// (state/recdoStore.ts `topBarShown`). Stop shows what Mini understood; the cross throws it away.
//
// The review is one card per thing done, in order. A highlighted value is one Mini thinks may change each time: pressed (an input,
// shown as {name}) it is asked for at each run with the recorded value as its default; not pressed it is fixed as recorded. A card
// can be taken out. Save makes an ordinary recipe through Recipes' own save action; nothing runs.
import { Button, Dialog, Field, Icon, IconButton } from "@mini/kit";
import { draftInputs, type DraftParam, type DraftStep, type Seg } from "../state/recdo";
import {
  cancelRecording, discardDraft, recdoDraft, recdoError, recdoRecording, recdoSaving, recdoShown, recdoTitle, recordAgain, removeDraftStep, saveDraft,
  stopRecording, toggleDraftParam,
} from "../state/recdoStore";
import { humanize } from "../state/schema";
import "./recdo.css";

const SHOWN_TEXT = 160;
const clip = (t: string) => (t.length > SHOWN_TEXT ? `${t.slice(0, SHOWN_TEXT)}…` : t);

/** The always-visible sign that Mini is recording, with Stop. */
export function RecdoPill() {
  const rec = recdoRecording.value;
  if (!rec) return null;
  const n = rec.events.length;
  return (
    <div class="rd-pill nodrag" data-testid="recdo-pill">
      <span class="rd-dot" aria-hidden="true" />
      <span class="rd-t" role="status" aria-live="polite">Recording a recipe · {n === 0 ? "nothing yet" : `${n} so far`}</span>
      <button type="button" class="rd-stop" onClick={() => stopRecording()}><Icon name="stop" size={12} />Stop</button>
      <button type="button" class="rd-x" aria-label="Cancel recording" title="Cancel recording (nothing is kept)" onClick={() => cancelRecording()}><Icon name="x" size={12} /></button>
    </div>
  );
}

function Value({ p }: { p: DraftParam }) {
  const state = p.input ? "an input, asked each time it runs" : "fixed";
  const next = p.locked ? "" : ` Press to make it ${p.input ? "fixed" : "an input"}.`;
  return (
    <button type="button" class="rd-v" aria-pressed={p.input} aria-disabled={p.locked ? "true" : undefined} data-input={p.input ? "1" : undefined}
      aria-label={`${p.label}: ${clip(p.value)}, ${state} (${p.why}).${next}`} title={p.input ? `${p.value} (${p.why})` : p.why}
      onClick={() => { if (!p.locked) toggleDraftParam(p.id); }}>
      {p.input ? `{${p.name}}` : clip(p.value)}
    </button>
  );
}

function Parts({ parts, params }: { parts: readonly Seg[]; params: readonly DraftParam[] }) {
  return (
    <span class="rd-fv">
      {parts.map((seg, i) => {
        if ("text" in seg) return <span key={i}>{clip(seg.text)}</span>;
        const p = params.find((x) => x.id === seg.param);
        return p ? <Value key={i} p={p} /> : null;
      })}
    </span>
  );
}

function Card({ s, n, params }: { s: DraftStep; n: number; params: readonly DraftParam[] }) {
  const extra = Object.entries(s.fixed);
  return (
    <li class="rd-card" data-shown-only={s.runnable ? undefined : "1"}>
      <div class="rd-ch">
        <small>{s.runnable ? `Step ${n} · ${s.appName}` : `Not a step · ${s.appName}`}</small>
        <IconButton icon="x" size={13} label={`Take out “${s.title}”`} onClick={() => removeDraftStep(s.id)} />
      </div>
      <div class="rd-ct">{s.title}</div>
      {s.fields.map((f) => (
        <div class="rd-f" key={f.key}><span class="rd-fl">{f.label}</span><Parts parts={f.parts} params={params} /></div>
      ))}
      {extra.length > 0 && <div class="rd-fx">{extra.map(([k, v]) => `${humanize(k)}: ${clip(JSON.stringify(v) ?? "")}`).join(" · ")}</div>}
      {s.note && <p class="rd-note">{s.note}</p>}
    </li>
  );
}

export function RecdoReview() {
  const d = recdoDraft.value;
  if (!d) return null;
  const inputs = draftInputs(d);
  let n = 0;
  const close = () => { recdoShown.value = false; };
  return (
    <Dialog title="Here is what Mini understood" width={600} onClose={close} label="Recorded recipe" preserveNewerFocus
      sub="Tap a highlighted value to switch it between fixed and an input. Nothing has run, and nothing runs until you run the saved recipe from Recipes."
      footer={
        <>
          <Button kind="danger" onClick={() => discardDraft()}>Discard</Button>
          <Button icon="refresh" onClick={() => recordAgain()}>Record again</Button>
          <span style={{ flex: 1 }} />
          <Button kind="primary" icon="wand" disabled={recdoSaving.value} onClick={() => { void saveDraft(); }}>{recdoSaving.value ? "Saving…" : "Save as recipe"}</Button>
        </>
      }>
      <div class="rd-body">
        <Field label="Recipe name" value={recdoTitle.value} onInput={(v) => { recdoTitle.value = v; }} />
        {d.steps.length ? (
          <ol class="rd-cards" aria-label="Steps">
            {d.steps.map((s) => <Card key={s.id} s={s} n={s.runnable ? ++n : n} params={d.params} />)}
          </ol>
        ) : (
          <p class="rd-empty">Nothing was recorded. Mini records the app actions you run from the command bar, the pages you open in Browser and the apps you open.</p>
        )}
        <div class="rd-ins">
          <span class="muted">Asks for:</span>
          {inputs.length ? inputs.map((p) => <span key={p.id} class="rd-chip">{p.label} <span class="muted">{`{${p.name}}`}</span></span>) : <span class="muted">nothing; it runs as recorded</span>}
        </div>
        {d.left.length > 0 && (
          <div class="rd-left">
            <span class="muted">Left out</span>
            <ul>{d.left.map((l) => <li key={l}>{l}</li>)}</ul>
          </div>
        )}
        <p class="rd-mode"><Icon name="shield" size={12} />Saved in Ask mode: changes inside Mini go ahead when it runs, and a step that sends something out or deletes is skipped unless you set the recipe to Full in Recipes. Your rules and approvals still apply.</p>
        {recdoError.value && <p class="rd-err" role="alert">{recdoError.value}</p>}
      </div>
    </Dialog>
  );
}

/** Mounted with the other overlays: the review while it is open. */
export function RecdoMount() {
  return recdoShown.value && recdoDraft.value ? <RecdoReview /> : null;
}
