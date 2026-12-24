// Page checks (Labs, `labsPageChecks`): the one part mounted in the Browser (ui/Main.tsx). While recording, a bar over the page; when
// there is something to look through, choose or read, a panel under it. Nothing here is drawn with the switch off.
import { useEffect, useState } from "preact/hooks";
import { Button, Checkbox, Field, Icon, MenuItem, Radio, Spinner } from "@mini/kit";
import { callsRule, countSteps, isCheck, stepLine, type Choice, type PointedAt } from "../core/steps";
import { blanksFor, type PageCheck } from "../core/store";
import { change, checkById, newCheckId, openChecks, panel, runView, watchChecks } from "../checks";
import { addCheck, backToPage, draft, dropDraft, gettingReady, pointAtPart, recording, startRecording, stopGettingReady, stopRecording, whyNot, type Draft, type Recording } from "../record";
import { CheckPanel, ListPanel, RunPanel } from "./CheckViews";
import { Dock } from "./Dock";
import { PlainSteps } from "./StepList";
import { pageCallsOn } from "../../pagecalls/live";
import { quietToast } from "../../live";
import { mini } from "../../mini";
import { activeTab } from "../../state";
import { activate } from "../../tabActions";
import type { Tab } from "../../core/types";

const sorry = (e: unknown) => mini.ui.toastError((e as Error)?.message || "That didn't work. Try again.");
export const beginRecording = (): void => { void startRecording().catch(sorry); };

/** Open the panel: on a run or a recording that is not looked through yet when there is one, else on the list. */
export function showChecks(): void {
  const run = runView.peek();
  if (run && !run.done) panel.value = { view: "run" };
  else if (draft.peek()) panel.value = { view: "draft" };
  else openChecks();
}

/** The two rows in the Browser's More menu. */
export function PageCheckItems({ tab, onDone }: { tab: Tab | null; onDone(): void }) {
  const no = whyNot(tab), busy = !!recording.value || !!gettingReady.value;
  return <>
    <MenuItem icon="list" onClick={() => { onDone(); showChecks(); }}>Page checks</MenuItem>
    <MenuItem icon="play" disabled={!!no || busy} onClick={() => { onDone(); beginRecording(); }}>Record a page check</MenuItem>
  </>;
}

export function PageCheckSurface() {
  useEffect(() => watchChecks(), []);
  const r = recording.value, p = panel.value;
  return <>
    {r ? <RecordingBar r={r} /> : gettingReady.value && <ReadyBar />}
    {p?.view === "list" && <ListPanel />}
    {p?.view === "check" && <CheckPanel key={p.id} id={p.id} />}
    {p?.view === "run" && runView.value && <RunPanel run={runView.value} />}
    {p?.view === "choose" && r?.pointed && <ChoosePanel pointed={r.pointed} />}
    {p?.view === "draft" && draft.value && <DraftPanel d={draft.value} />}
  </>;
}

/** From the press until the page's script answers: what is done on the page before that may not be noted, so the bar does not say Recording. */
const Ready = () => <span class="pc-rec" role="status"><Spinner size={12} label="" />Getting ready</span>;
const ReadyBar = () => (
  <section class="pc-bar" data-wait="" aria-label="Getting ready to record" data-mini-region="page-check-bar" data-mini-region-label="Recording">
    <Ready />
    <span class="pc-now"><span class="pc-last">Wait a moment before you use the page</span></span>
    <span class="pc-acts"><Button size="sm" onClick={stopGettingReady}>Cancel</Button></span>
  </section>
);

function RecordingBar({ r }: { r: Recording }) {
  const here = activeTab.value?.id === r.tabId, n = countSteps(r.steps), last = r.steps.at(-1);
  const [ending, setEnding] = useState(false);
  const pointing = r.phase === "pointing", choosing = r.phase === "choosing";
  const line = !here ? "In another tab" : !r.ready ? "Wait a moment before you use the page" : pointing ? "Click the part to check on the page" : r.typing ? `Typing in ${r.typing}` : last ? stepLine(last) : "";
  return (
    <section class="pc-bar" data-wait={r.ready ? undefined : ""} aria-label="Recording a page check" data-mini-region="page-check-bar" data-mini-region-label="Recording">
      {r.ready ? <span class="pc-rec"><span class="pc-dot" aria-hidden="true" />Recording</span> : <Ready />}
      <span class="pc-now">
        {r.ready && <span class="pc-count num">{n} {n === 1 ? "step" : "steps"}</span>}
        <span class="pc-last" role="status" title={line}>{line}</span>
      </span>
      <span class="pc-acts">
        {!here ? <Button size="sm" onClick={() => void activate(r.tabId).catch(sorry)}>Go to it</Button>
          : pointing ? <Button size="sm" onClick={backToPage}>Go back</Button>
          : !choosing && r.ready && <Button size="sm" icon="check" onClick={() => void pointAtPart().catch(sorry)}>Check something here</Button>}
        <Button size="sm" kind="primary" icon="stop" disabled={ending} onClick={() => { setEnding(true); void stopRecording().catch(sorry).finally(() => setEnding(false)); }}>Stop</Button>
      </span>
    </section>
  );
}

/** What must be true about the part that was pointed at. */
function ChoosePanel({ pointed: { target, choices } }: { pointed: PointedAt }) {
  const [id, setId] = useState<Choice["id"]>(choices[0]?.id ?? "visible");
  const [texts, setTexts] = useState<Partial<Record<Choice["id"], string>>>({});
  const [error, setError] = useState("");
  const chosen = choices.find((c) => c.id === id), text = texts[id] ?? chosen?.text ?? "";
  const add = () => { const no = addCheck(id, text); if (no) setError(no); };
  return (
    <Dock label="Check something" title={target.name ? `What must be true about “${target.name.length > 50 ? `${target.name.slice(0, 49)}…` : target.name}”?` : "What must be true about this part?"}
      foot={<><Button kind="primary" onClick={add}>{id === "keep" ? "Remember it" : "Add check"}</Button><Button kind="ghost" onClick={backToPage}>Go back</Button></>} onBack={undefined} onClose={backToPage}>
      <fieldset class="pc-choices" onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); add(); } }}>
        <legend class="sr-only">What to check</legend>
        {choices.map((c) => (
          <div key={c.id}>
            <Radio name="pc-choice" checked={c.id === id} label={c.label} sub={c.id === "gone" ? "Noted when it goes, or when you stop" : undefined} onChange={() => { setId(c.id); setError(""); }} />
            {c.id === id && c.text !== undefined && <div class="pc-choice-text"><Field ariaLabel={c.label} value={text} error={error} onInput={(v) => { setTexts({ ...texts, [id]: v }); setError(""); }} /></div>}
          </div>
        ))}
      </fieldset>
    </Dock>
  );
}

/** What was recorded, to look through before it is kept. */
function DraftPanel({ d }: { d: Draft }) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const blanks = d.blanks ?? [];
  const [suggest, setSuggest] = useState(true);
  const [noFail, setNoFail] = useState(false);
  const base = [...d.steps, ...(d.suggestion && suggest ? [d.suggestion] : [])], steps = pageCallsOn.value && noFail ? [...base, callsRule(base)] : base;
  const save = async () => {
    if (saving) return;
    if (!d.name.trim()) { setError("Give it a name first."); return; }
    setSaving(true);
    const c: PageCheck = { v: 1, id: newCheckId(), name: d.name.trim().slice(0, 80), steps, blanks: blanksFor(steps, blanks), at: Date.now(), ...(d.width ? { width: d.width } : {}), ...(d.profile ? { profile: d.profile } : {}) };
    const ok = await change(c);
    setSaving(false);
    if (ok && checkById(c.id)) { dropDraft(); panel.value = { view: "check", id: c.id }; quietToast("Page check saved."); }
  };
  return (
    <Dock label="Look through the steps" title="Look through the steps" sub={`${countSteps(steps)} ${countSteps(steps) === 1 ? "step" : "steps"}`}
      foot={<><Button kind="primary" disabled={saving || !d.steps.length} onClick={() => void save()}>Save check</Button>
        <Button kind="ghost" onClick={() => { const kept = d; dropDraft(); quietToast("Recording thrown away.", { label: "Undo", run: () => { if (!recording.peek() && !draft.peek()) { draft.value = kept; panel.value = { view: "draft" }; } } }, 10_000); }}>Throw away</Button></>}>
      <div class="pc-name"><Field label="Name" value={d.name} error={error} onInput={(name) => { draft.value = { ...d, name }; setError(""); }} /></div>
      {d.left.map((l) => <p key={l} class="pc-note"><Icon name="info" size={12} /> {l}</p>)}
      <PlainSteps steps={d.steps} blanks={blanks} edits={{
        change: (next, more) => { const now = draft.peek(); if (now) draft.value = { ...now, steps: next, blanks: more }; },
        removed: (line, undo) => quietToast(line, { label: "Undo", run: () => { if (draft.peek()) undo(); } }),
      }} />
      {d.suggestion && !d.steps.some(isCheck) && (
        <div style={{ paddingTop: "var(--sp-2)" }}>
          <Checkbox checked={suggest} onChange={setSuggest} label={stepLine(d.suggestion)} sub="Nothing here says yet what a good result looks like, so Mini suggests this." />
        </div>
      )}
      {pageCallsOn.value && d.steps.length > 0 && <div style={{ paddingTop: "var(--sp-2)" }}><Checkbox checked={noFail} onChange={setNoFail} label="No call may fail" sub="The check fails when something the page asks a server for goes wrong, even if the page hides it." /></div>}
      {!d.steps.length && <p class="pc-note">Every step was deleted. Throw this away, or undo.</p>}
    </Dock>
  );
}

