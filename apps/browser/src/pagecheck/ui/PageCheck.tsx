// Page checks (Labs, `labsPageChecks`): the one part mounted in the Browser (ui/Main.tsx). While recording, a bar over the page; when
// there is something to look through, choose or read, a panel under it. Nothing here is drawn with the switch off.
import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, Checkbox, Field, Icon, IconButton, MenuItem, Radio } from "@mini/kit";
import { countSteps, isCheck, stepLine, type Choice, type PointedAt } from "../core/steps";
import { blanksFor, type PageCheck } from "../core/store";
import { change, checkById, newCheckId, openChecks, panel, runView, watchChecks } from "../checks";
import { addCheck, backToPage, draft, dropDraft, pointAtPart, recording, startRecording, stopRecording, whyNot, type Draft, type Recording } from "../record";
import { CheckPanel, ListPanel, RunPanel } from "./CheckViews";
import { PlainSteps } from "./StepList";
import { quietToast } from "../../live";
import { mini } from "../../mini";
import { activeTab } from "../../state";
import { activate } from "../../tabActions";
import type { Tab } from "../../core/types";
import "./pagecheck.css";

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
  const no = whyNot(tab), busy = !!recording.value;
  return <>
    <MenuItem icon="list" onClick={() => { onDone(); showChecks(); }}>Page checks</MenuItem>
    <MenuItem icon="play" disabled={!!no || busy} onClick={() => { onDone(); beginRecording(); }}>Record a page check</MenuItem>
  </>;
}

export function PageCheckSurface() {
  useEffect(() => watchChecks(), []);
  const r = recording.value, p = panel.value;
  return <>
    {r && <RecordingBar r={r} />}
    {p?.view === "list" && <ListPanel />}
    {p?.view === "check" && <CheckPanel key={p.id} id={p.id} />}
    {p?.view === "run" && runView.value && <RunPanel run={runView.value} />}
    {p?.view === "choose" && r?.pointed && <ChoosePanel pointed={r.pointed} />}
    {p?.view === "draft" && draft.value && <DraftPanel d={draft.value} />}
  </>;
}

/** The panel's frame: a title that takes focus when it opens, its actions, and Escape to put it away. */
export function Dock({ title, sub, onBack, onClose, actions, children, foot, label }: { title: ComponentChildren; sub?: string; onBack?: () => void; onClose?: () => void; actions?: ComponentChildren; children: ComponentChildren; foot?: ComponentChildren; label: string }) {
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.focus({ preventScroll: true }); }, []);
  return (
    <section class="pc-dock" aria-label={label} data-mini-region="page-checks" data-mini-region-label="Page checks" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) (onBack ?? onClose)?.(); }}>
      <header class="pc-head" data-back={onBack ? "" : undefined}>
        {onBack && <IconButton icon="left" label="All page checks" onClick={onBack} />}
        <div class="pc-title"><h2 ref={head} tabIndex={-1}>{title}</h2>{sub && <span>{sub}</span>}</div>
        {actions && <div class="pc-head-acts">{actions}</div>}
        {onClose && <IconButton icon="x" label="Close" onClick={onClose} />}
      </header>
      <div class="pc-body">{children}</div>
      {foot && <footer class="pc-foot">{foot}</footer>}
    </section>
  );
}

function RecordingBar({ r }: { r: Recording }) {
  const here = activeTab.value?.id === r.tabId, n = countSteps(r.steps), last = r.steps.at(-1);
  const [ending, setEnding] = useState(false);
  const pointing = r.phase === "pointing", choosing = r.phase === "choosing";
  const line = !here ? "In another tab" : pointing ? "Click the part to check on the page" : r.typing ? `Typing in ${r.typing}` : last ? stepLine(last) : "";
  return (
    <section class="pc-bar" aria-label="Recording a page check" data-mini-region="page-check-bar" data-mini-region-label="Recording">
      <span class="pc-rec"><span class="pc-dot" aria-hidden="true" />Recording</span>
      <span class="pc-now">
        <span class="pc-count num">{n} {n === 1 ? "step" : "steps"}</span>
        <span class="pc-last" role="status" title={line}>{line}</span>
      </span>
      <span class="pc-acts">
        {!here ? <Button size="sm" onClick={() => void activate(r.tabId).catch(sorry)}>Go to it</Button>
          : pointing ? <Button size="sm" onClick={backToPage}>Go back</Button>
          : !choosing && <Button size="sm" icon="check" onClick={() => void pointAtPart().catch(sorry)}>Check something here</Button>}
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
  const steps = [...d.steps, ...(d.suggestion && suggest ? [d.suggestion] : [])];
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
      {!d.steps.length && <p class="pc-note">Every step was deleted. Throw this away, or undo.</p>}
    </Dock>
  );
}

