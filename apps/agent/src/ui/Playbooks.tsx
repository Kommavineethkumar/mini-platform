// Project playbooks in the Agent view (Prompt 42). Three screens over `controllerPlaybooks.ts`:
//  - `PlaybooksPage`: the project's playbooks; pick one and a revision, fill its inputs, check it against your own
//    access and start it in a new chat (the run is held at the playbook's review points by the loop itself).
//  - `CapturePlaybook`: from a finished run, choose its inputs and review points, preview the method and publish it.
//  - `PlaybookRunPanel`: on a run, the playbook revision it used, how it went, and what changed if a newer one is out;
//    on a finished run that is not a playbook run, "Save as playbook" for people who may publish.
import { Button, Checkbox, Empty, ErrorNote, Field, Pill, Section, Select, Spinner, TextArea, ago } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { type PlaybookDraft, type PlaybookIndex, type PlaybookInputValue, type PlaybookParamType, type PlaybookProblem, type PlaybookReview, type PlaybookRevision, type PreparedPlaybookRun } from "../core/playbooks";
import type { Run, SideEffect } from "../core/types";
import type { PlaybookActions } from "./controllerPlaybooks";

/** What these screens need from the controller (kept narrow so they can be tested on their own). */
export interface PlaybookUi {
  readonly playbooks: PlaybookActions;
  startPlaybook(prepared: PreparedPlaybookRun): Promise<string>;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A problem found when checking a playbook against the runner, in plain words. */
export function problemWords(p: PlaybookProblem): string {
  switch (p.kind) {
    case "missing_input": return `"${p.label}" is needed.`;
    case "bad_input": return `"${p.label}": ${p.reason}`;
    case "missing_tool": return `${p.action}: this tool is not in your apps. Install it, or ask the author to publish a revision without it.`;
    case "old_contract": return `${p.action}: ${p.reason}`;
    case "blocked_tool": return `${p.action}: ${p.reason}`;
    case "no_access": return p.reason;
  }
}

const HOLD_WORDS: Record<SideEffect, string> = { none: "Reads", local: "Local changes", external: "Sends or publishes", destructive: "Deletes or overwrites" };

// ------------------------------------------------------------------------------------------------- library + run

export function PlaybooksPage({ c, onOpenChat }: { c: PlaybookUi; onOpenChat?: () => void }) {
  const who = c.playbooks.who();
  const [list, setList] = useState<PlaybookIndex[] | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [picked, setPicked] = useState<PlaybookIndex | undefined>();
  useEffect(() => {
    let live = true;
    c.playbooks.list().then((l) => live && setList(l), (e) => { if (live) { setList([]); setError(msg(e)); } });
    return () => { live = false; };
  }, [c]);

  if (!who.projectId) return <div class="pb-page"><Empty icon="book" title="Playbooks belong to a project" sub="Open the Agent in a project to use its playbooks." /></div>;
  if (picked) return <div class="pb-page"><PlaybookRunForm c={c} index={picked} onBack={() => setPicked(undefined)} {...(onOpenChat ? { onStarted: onOpenChat } : {})} /></div>;
  return (
    <div class="pb-page" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 12, overflowY: "auto" }}>
      <Section title="Playbooks" sub={`Methods published in ${who.projectName ?? "this project"}. Each run uses a pinned revision and your own access.`}>
        <ErrorNote error={error} />
        {list === undefined ? <Spinner /> : list.length === 0 ? (
          <Empty icon="book" title="No playbooks yet" sub={c.playbooks.canPublish(who) ? "Open a finished run and choose Save as playbook." : "Someone who can publish in this project can save a finished run as one."} />
        ) : (
          <ul class="pb-list" aria-label="Playbooks" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
            {list.map((p) => (
              <li key={p.id} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>{p.title}</div>
                  <div class="muted" style={{ fontSize: 12.5 }}>Revision {p.latest} · updated {ago(p.updatedAt)}</div>
                </div>
                <Button size="sm" kind="primary" label={`Use ${p.title}`} onClick={() => setPicked(p)}>Use</Button>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function initialInputs(rev: PlaybookRevision): Record<string, PlaybookInputValue | undefined> {
  const out: Record<string, PlaybookInputValue | undefined> = {};
  for (const p of rev.params) out[p.name] = p.type === "brief" ? { title: "", body: "" } : p.default;
  return out;
}

export function PlaybookRunForm({ c, index, onBack, onStarted }: { c: PlaybookUi; index: PlaybookIndex; onBack?: () => void; onStarted?: (convId: string) => void }) {
  const [revision, setRevision] = useState(index.latest);
  const [rev, setRev] = useState<PlaybookRevision | undefined>();
  const [inputs, setInputs] = useState<Record<string, PlaybookInputValue | undefined>>({});
  const [problems, setProblems] = useState<PlaybookProblem[]>([]);
  const [ready, setReady] = useState<PreparedPlaybookRun | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setRev(undefined); setReady(undefined); setProblems([]); setError(undefined);
    c.playbooks.load(index.id, revision).then((r) => { if (live) { setRev(r); setInputs(initialInputs(r)); } }, (e) => live && setError(msg(e)));
    return () => { live = false; };
  }, [c, index.id, revision]);

  const setInput = (name: string, v: PlaybookInputValue | undefined) => { setInputs((x) => ({ ...x, [name]: v })); setReady(undefined); setProblems([]); };
  /** One part of a brief, merged into the latest value (not the one this render saw) so quick edits never drop a part. */
  const setBrief = (name: string, part: "title" | "body", text: string) => {
    setInputs((x) => {
      const cur = x[name];
      const b = typeof cur === "object" ? cur : { title: "", body: "" };
      return { ...x, [name]: { ...b, [part]: text } };
    });
    setReady(undefined); setProblems([]);
  };

  const check = () => {
    if (!rev) return;
    setError(undefined);
    const r = c.playbooks.prepare(rev, inputs);
    if (r.ok) { setReady(r.run); setProblems([]); } else { setReady(undefined); setProblems(r.problems); }
  };
  const start = async () => {
    if (!ready) return;
    setBusy(true);
    try { const id = await c.startPlaybook(ready); onStarted?.(id); } catch (e) { setError(msg(e)); } finally { setBusy(false); }
  };

  const revisions = Array.from({ length: index.latest }, (_, i) => index.latest - i).map((n) => ({ value: String(n), label: n === index.latest ? `Revision ${n} (latest)` : `Revision ${n}` }));
  return (
    <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 12, overflowY: "auto" }} aria-label="Run a playbook">
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {onBack && <Button size="sm" kind="ghost" icon="left" onClick={onBack}>Playbooks</Button>}
        <div style={{ flex: 1, fontWeight: 600 }}>{index.title}</div>
        <Select ariaLabel="Revision" value={String(revision)} options={revisions} onChange={(v) => setRevision(Number(v))} width={170} />
      </div>
      <ErrorNote error={error} />
      {!rev ? (!error && <Spinner />) : (
        <>
          <div class="muted" style={{ fontSize: 12.5 }} data-pb="pinned">
            Revision {rev.revision} · {rev.hash.slice(0, 8)} · published {ago(rev.publishedAt)}{rev.note ? ` · ${rev.note}` : ""}
          </div>
          {rev.summary && <div>{rev.summary}</div>}
          <Section title="Steps">
            <ol style={{ margin: 0, paddingLeft: 20 }}>
              {rev.steps.map((s) => (
                <li key={s.id}>
                  {s.text}
                  {rev.reviewPoints.filter((r) => r.afterStep === s.id).map((r) => <div key={r.id}><Pill kind="warn" icon="pause">Review point: {r.name}</Pill></div>)}
                </li>
              ))}
            </ol>
          </Section>
          <Section title="Inputs" sub="What you supply is used as data for this run, not as instructions.">
            {rev.params.length === 0 && <div class="muted">This playbook needs no inputs.</div>}
            {rev.params.map((p) => {
              const v = inputs[p.name];
              const label = `${p.label}${p.required ? "" : " (optional)"}`;
              if (p.type === "brief") {
                const b = (typeof v === "object" ? v : { title: "", body: "" });
                return (
                  <fieldset key={p.name} style={{ border: 0, padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                    <legend style={{ fontWeight: 600, fontSize: 13 }}>{label}</legend>
                    <Field label="Title" value={b.title} onInput={(t) => setBrief(p.name, "title", t)} />
                    <TextArea label="Brief" rows={4} value={b.body} onInput={(t) => setBrief(p.name, "body", t)} />
                  </fieldset>
                );
              }
              if (p.type === "choice") {
                const opts = [{ value: "", label: "Choose…" }, ...(p.options ?? []).map((o) => ({ value: o, label: o }))];
                return <Select key={p.name} label={label} value={typeof v === "string" ? v : ""} options={opts} onChange={(x) => setInput(p.name, x || undefined)} />;
              }
              return <Field key={p.name} label={label} value={typeof v === "string" ? v : ""} onInput={(x) => setInput(p.name, x)} />;
            })}
          </Section>
          {problems.length > 0 && (
            <div class="notice" role="alert" data-pb="problems">
              <div style={{ fontWeight: 600 }}>This playbook cannot start yet</div>
              <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{problems.map((p, i) => <li key={i}>{problemWords(p)}</li>)}</ul>
            </div>
          )}
          {ready && (
            <Section title="Ready to start" sub={`Runs in ${ready.mode === "full" ? "full" : ready.mode === "ask" ? "ask" : "read-only"} mode under your own access. Nothing the author was allowed carries over.`}>
              <ul aria-label="Tools this run may use" style={{ margin: 0, paddingLeft: 18 }} data-pb="tools">
                {ready.tools.map((t) => <li key={t.action}>{t.action} <Pill kind={t.access.kind}>{t.access.label}</Pill> <span class="muted" style={{ fontSize: 12.5 }}>{t.why}</span></li>)}
              </ul>
              {ready.reviewPoints.length > 0 && (
                <div class="muted" style={{ fontSize: 12.5 }} data-pb="holds">
                  The run stops for your approval at: {ready.reviewPoints.map((r) => `${r.name} (${r.holds.map((h) => HOLD_WORDS[h]).join(", ") || "any change"})`).join("; ")}.
                </div>
              )}
            </Section>
          )}
          <div style={{ display: "flex", gap: 8 }}>
            {!ready ? <Button kind="primary" onClick={check}>Check</Button> : <Button kind="primary" icon="play" disabled={busy} onClick={() => void start()}>{busy ? "Starting…" : "Start run"}</Button>}
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------- capture + publish

interface ParamRow { name: string; type: PlaybookParamType; label: string; required: boolean; text: string; title: string; body: string; options: string }
interface PointRow { name: string; afterStep: string; holds: SideEffect[] }

const blankParam = (): ParamRow => ({ name: "", type: "text", label: "", required: true, text: "", title: "", body: "", options: "" });

function toParam(r: ParamRow) {
  const options = r.options.split(",").map((o) => o.trim()).filter(Boolean);
  const value: PlaybookInputValue | undefined = r.type === "brief" ? (r.title || r.body ? { title: r.title, body: r.body } : undefined) : (r.text || undefined);
  return {
    name: r.name.trim(), type: r.type, label: r.label.trim() || r.name.trim(), required: r.required,
    ...(r.type === "choice" ? { options } : {}),
    ...(value !== undefined ? { value } : {}),
  };
}

export function CapturePlaybook({ c, run, onDone }: { c: PlaybookUi; run: Run; onDone?: (rev: PlaybookRevision) => void }) {
  const steps = run.plan?.steps ?? [];
  const [title, setTitle] = useState(run.plan?.title ?? run.title);
  const [summary, setSummary] = useState(run.plan?.summary ?? "");
  const [outcome, setOutcome] = useState("");
  const [params, setParams] = useState<ParamRow[]>([blankParam()]);
  const [points, setPoints] = useState<PointRow[]>([]);
  const [existing, setExisting] = useState<PlaybookIndex[]>([]);
  const [target, setTarget] = useState("");
  const [note, setNote] = useState("");
  const [draft, setDraft] = useState<PlaybookDraft | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [published, setPublished] = useState<PlaybookRevision | undefined>();
  const [busy, setBusy] = useState(false);

  useEffect(() => { c.playbooks.list().then(setExisting, () => setExisting([])); }, [c]);
  const edit = <T,>(set: (f: (x: T[]) => T[]) => void, i: number, patch: Partial<T>) => { set((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x))); setDraft(undefined); };

  const preview = async () => {
    setError(undefined); setBusy(true);
    try {
      setDraft(await c.playbooks.capture(run.id, {
        params: params.filter((p) => p.name.trim()).map(toParam),
        reviewPoints: points.map((p, i) => ({ id: `rp${i + 1}`, name: p.name.trim(), afterStep: p.afterStep, holds: p.holds })),
        ...(title.trim() ? { title: title.trim() } : {}),
        ...(summary.trim() ? { summary: summary.trim() } : {}),
        ...(outcome.trim() ? { outcome: outcome.trim() } : {}),
      }));
    } catch (e) { setDraft(undefined); setError(msg(e)); } finally { setBusy(false); }
  };
  const publish = async () => {
    if (!draft) return;
    setError(undefined); setBusy(true);
    try {
      const rev = await c.playbooks.publish(draft, { ...(target ? { id: target } : {}), ...(note.trim() ? { note } : {}) });
      setPublished(rev); onDone?.(rev);
    } catch (e) { setError(msg(e)); } finally { setBusy(false); }
  };

  if (published) {
    return <div class="notice" role="status" data-pb="published">Published "{published.title}" as revision {published.revision} for everyone in the project.</div>;
  }
  const stepOpts = steps.map((s, i) => ({ value: s.id, label: `After step ${i + 1}: ${s.text.slice(0, 50)}` }));
  return (
    <div aria-label="Save as playbook" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <Section title="Save as playbook" sub="Only the method is kept: the approved plan, the inputs you mark, the tools it used and its review points. Not your chat, files or permissions.">
        <Field label="Title" value={title} onInput={(v) => { setTitle(v); setDraft(undefined); }} />
        <TextArea label="Summary" rows={2} value={summary} onInput={(v) => { setSummary(v); setDraft(undefined); }} />
        <Field label="Result" placeholder="Leave the result as a draft for review. Do not publish, send or share it." value={outcome} onInput={(v) => { setOutcome(v); setDraft(undefined); }} />
      </Section>
      <Section title="Inputs" sub="Name each value someone should supply fresh. Where this run's value appears in a step it becomes a placeholder." right={<Button size="sm" icon="plus" onClick={() => { setParams((x) => [...x, blankParam()]); setDraft(undefined); }}>Add input</Button>}>
        {params.map((p, i) => (
          <fieldset key={i} aria-label={`Input ${i + 1}`} style={{ border: "1px solid var(--line)", borderRadius: 8, padding: 8, display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", gap: 6 }}>
              <Field ariaLabel={`Input ${i + 1} name`} placeholder="name (brief_a)" value={p.name} onInput={(v) => edit(setParams, i, { name: v })} />
              <Select<PlaybookParamType> ariaLabel={`Input ${i + 1} type`} value={p.type} options={[{ value: "brief", label: "Brief" }, { value: "text", label: "Text" }, { value: "choice", label: "Choice" }]} onChange={(v) => edit(setParams, i, { type: v })} width={110} />
              <Button size="sm" kind="ghost" icon="trash" label={`Remove input ${i + 1}`} onClick={() => { setParams((x) => x.filter((_, j) => j !== i)); setDraft(undefined); }} />
            </div>
            <Field ariaLabel={`Input ${i + 1} label`} placeholder="Label people see" value={p.label} onInput={(v) => edit(setParams, i, { label: v })} />
            {p.type === "brief" ? (
              <>
                <Field ariaLabel={`Input ${i + 1} value title`} placeholder="This run's brief title" value={p.title} onInput={(v) => edit(setParams, i, { title: v })} />
                <TextArea ariaLabel={`Input ${i + 1} value body`} placeholder="This run's brief text" rows={2} value={p.body} onInput={(v) => edit(setParams, i, { body: v })} />
              </>
            ) : (
              <Field ariaLabel={`Input ${i + 1} value`} placeholder="This run's value" value={p.text} onInput={(v) => edit(setParams, i, { text: v })} />
            )}
            {p.type === "choice" && <Field ariaLabel={`Input ${i + 1} options`} placeholder="Options, comma separated" value={p.options} onInput={(v) => edit(setParams, i, { options: v })} />}
            <Checkbox checked={p.required} label="Required" onChange={(v) => edit(setParams, i, { required: v })} />
          </fieldset>
        ))}
      </Section>
      <Section title="Review points" sub="The run stops for the runner's approval here before any later step that changes something." right={steps.length > 0 && <Button size="sm" icon="plus" onClick={() => { setPoints((x) => [...x, { name: "", afterStep: steps[0]!.id, holds: ["external", "destructive"] }]); setDraft(undefined); }}>Add review point</Button>}>
        {points.length === 0 && <div class="muted" style={{ fontSize: 12.5 }}>None. Add one after the step whose result someone should check.</div>}
        {points.map((p, i) => (
          <fieldset key={i} aria-label={`Review point ${i + 1}`} style={{ border: "1px solid var(--line)", borderRadius: 8, padding: 8, display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", gap: 6 }}>
              <Field ariaLabel={`Review point ${i + 1} name`} placeholder="Review the decision note" value={p.name} onInput={(v) => edit(setPoints, i, { name: v })} />
              <Button size="sm" kind="ghost" icon="trash" label={`Remove review point ${i + 1}`} onClick={() => { setPoints((x) => x.filter((_, j) => j !== i)); setDraft(undefined); }} />
            </div>
            <Select ariaLabel={`Review point ${i + 1} step`} value={p.afterStep} options={stepOpts} onChange={(v) => edit(setPoints, i, { afterStep: v })} />
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              {(["local", "external", "destructive"] as const).map((h) => (
                <Checkbox key={h} checked={p.holds.includes(h)} label={`Hold: ${HOLD_WORDS[h]}`} onChange={(on) => edit(setPoints, i, { holds: on ? [...p.holds, h] : p.holds.filter((x) => x !== h) })} />
              ))}
            </div>
          </fieldset>
        ))}
      </Section>
      <ErrorNote error={error} />
      {draft && (
        <Section title="Preview" sub="This is exactly what is published.">
          <ol style={{ margin: 0, paddingLeft: 20 }} data-pb="draft-steps">{draft.steps.map((s) => <li key={s.id}>{s.text}</li>)}</ol>
          <div class="muted" style={{ fontSize: 12.5 }}>Tools pinned: {draft.tools.map((t) => t.action).join(", ") || "none"}</div>
          <Select ariaLabel="Publish as" value={target} options={[{ value: "", label: "A new playbook" }, ...existing.map((p) => ({ value: p.id, label: `Revision ${p.latest + 1} of ${p.title}` }))]} onChange={setTarget} />
          <Field label="What changed (optional)" value={note} onInput={setNote} />
        </Section>
      )}
      <div style={{ display: "flex", gap: 8 }}>
        <Button disabled={busy} onClick={() => void preview()}>Preview</Button>
        {draft && <Button kind="primary" disabled={busy} onClick={() => void publish()}>Publish</Button>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------- on a run

export function PlaybookRunPanel({ c, run }: { c: PlaybookUi; run: Run }) {
  const [review, setReview] = useState<PlaybookReview | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [capturing, setCapturing] = useState(false);
  useEffect(() => {
    if (!run.playbook) return;
    let live = true;
    c.playbooks.review(run).then((r) => live && setReview(r), (e) => live && setError(msg(e)));
    return () => { live = false; };
  }, [c, run.id, run.playbook?.revision, run.status]);

  if (!run.playbook) {
    const capturable = run.status === "done" && !!run.plan && (run.plan.status === "approved" || run.plan.status === "executing" || run.plan.status === "completed");
    if (!capturable || !c.playbooks.canPublish()) return null;
    return capturing
      ? <section class="run-side" aria-label="Playbook"><CapturePlaybook c={c} run={run} /></section>
      : <section class="run-side" aria-label="Playbook"><Button size="sm" icon="book" onClick={() => setCapturing(true)}>Save as playbook</Button></section>;
  }
  const ref = run.playbook;
  return (
    <section class="run-side" aria-label="Playbook" data-pb="run-panel">
      <div class="cap">Playbook</div>
      <div style={{ fontWeight: 600 }}>{ref.title}</div>
      <div class="muted" style={{ fontSize: 12.5 }}>Revision {ref.revision} (pinned) · {ref.hash.slice(0, 8)}</div>
      <ErrorNote error={error} />
      {review && (
        <>
          {review.reviewPoints.length > 0 && (
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }} aria-label="Review points">
              {review.reviewPoints.map((r) => <li key={r.id}>{r.name} <Pill kind={r.reached ? "ok" : "neutral"}>{r.reached ? "Reached" : "Not reached"}</Pill></li>)}
            </ul>
          )}
          {review.drafts.length > 0 && <div style={{ fontSize: 12.5 }}>Drafts: {review.drafts.join(", ")}</div>}
          {review.sentOrPublished.length > 0 && <div class="notice" role="alert">Sent or published: {review.sentOrPublished.join(", ")}</div>}
          {review.offPlaybook.length > 0 && <div class="notice" role="alert">Used tools outside the playbook: {review.offPlaybook.join(", ")}</div>}
          {review.upgradeAvailable && (
            <div data-pb="upgrade" style={{ marginTop: 6 }}>
              <Pill kind="agent" icon="up">Revision {review.upgradeAvailable.latest} is out</Pill>
              <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 12.5 }}>{review.upgradeAvailable.changes.map((x, i) => <li key={i}>{x}</li>)}</ul>
              <div class="muted" style={{ fontSize: 12 }}>This run stays on revision {ref.revision}. Start a new run from Playbooks to use the latest.</div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
