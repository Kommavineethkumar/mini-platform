import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, Chip, ChipGroup, Icon } from "@mini/kit";
import { blueprint } from "../core/blueprints";
import { EXAMPLES } from "../core/examples";
import { readiness } from "../core/readiness";
import { agentPrompt, applyPlan, diffDrafts, parseAgentPlan, planFromPrompt, type DraftDiff, type Plan } from "../core/scaffold";
import type { Draft, FileKey } from "../core/types";

/** Ask Mini's agent and get its answer as text. Null when Builder is outside Mini. */
export type Ask = (prompt: string) => Promise<string>;

interface Proposal { typedRevision: number; plan: Plan; base: Draft; draft: Draft; diff: DraftDiff; note: string; score: number }
const FILE_NAME: Record<FileKey, string> = { view: "src/main.tsx", styles: "src/styles.css", worker: "src/worker.ts", skill: "SKILL.md", bot: "bot pack" };

/**
 * "Describe what to build": one sentence becomes a proposed draft. Mini's agent picks and words it when Agent is installed;
 * otherwise Builder reads the sentence itself. Nothing touches the project until the person presses Apply.
 */
export function DraftBar({ draft, ask, onApply, extra, initial, quiet }: {
  draft: Draft; ask: Ask | null; onApply: (d: Draft, base: Draft) => Promise<boolean>; extra?: ComponentChildren;
  /** A sentence to start with in the box. It is shown, not sent. */
  initial?: string;
  /** Another page is open: the bar steps aside, but a proposal on its way or waiting for an answer stays in sight. */
  quiet?: boolean;
}) {
  const [text, setText] = useState(initial ?? "");
  const typedRevision = useRef(0);
  const changeText = (words: string) => { typedRevision.current += 1; setText(words); };
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [busy, setBusy] = useState(false);
  const [p, setP] = useState<Proposal | null>(null);
  const [applied, setApplied] = useState("");
  const [applying, setApplying] = useState(false);
  const [rejected, setRejected] = useState(false);
  const sheet = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (p) sheet.current?.focus(); }, [p]);

  const propose = async (e: Event) => {
    e.preventDefault();
    const words = text.trim();
    if (!words || busy || applying) return;
    const submittedRevision = typedRevision.current;
    setBusy(true); setP(null); setApplied(""); setRejected(false);
    const base = planFromPrompt(words);
    let plan = base;
    let note = "Drafted from Builder's own templates.";
    if (ask) {
      try {
        const fromAgent = parseAgentPlan(await ask(agentPrompt(words)), base);
        if (fromAgent) { plan = fromAgent; note = "Drafted with Mini's agent. Builder checked every field it suggested."; }
        else note = "The agent's answer was not a plan Builder could use, so this is drafted from Builder's own templates.";
      } catch {
        note = "The agent is not available, so this is drafted from Builder's own templates.";
      }
    }
    const next = applyPlan(plan, draft);
    if (!mounted.current) return;
    setP({ typedRevision: submittedRevision, plan, base: draft, draft: next, diff: diffDrafts(draft, next), note, score: readiness(next).score });
    setBusy(false);
  };
  const close = () => { if (!applying) { setP(null); input.current?.focus(); } };
  const apply = async () => {
    if (!p || applying || p.base !== draft || rejected) return;
    const origin = document.activeElement;
    const ownedFocus = !!origin && !!sheet.current?.contains(origin);
    setApplying(true);
    const success = await onApply(p.draft, p.base);
    if (!mounted.current) return;
    setApplying(false);
    if (!success) { setRejected(true); return; }
    setApplied(`Applied: ${p.draft.name}.`); setP(null);
    if (typedRevision.current === p.typedRevision) changeText("");
    if (ownedFocus && (document.activeElement === origin || document.activeElement === document.body)) input.current?.focus();
  };

  const target = p ? blueprint(p.plan.blueprint).title : "";
  const stale = p !== null && (p.base !== draft || rejected);
  return (
    <section class="draftbar" aria-label="Draft with Agent" hidden={quiet && !busy && !p}>
      <form class="db-form" onSubmit={propose}>
        <span class="db-ico"><Icon name="wand" size={14} /></span>
        <label class="sr" for="db-in">Describe what to build</label>
        <input id="db-in" ref={input} class="inp" value={text} maxLength={600} placeholder="Describe what to build…" autocomplete="off" aria-describedby="db-help"
          onInput={(e) => changeText((e.target as HTMLInputElement).value)} />
        <button type="submit" class="btn primary" disabled={!text.trim() || busy || applying}>{busy ? "Drafting…" : "Draft"}</button>
        {extra}
      </form>
      {/* Example chips (BLD-03): a press puts the sentence in the box and nothing more. Drafting still waits for Draft. */}
      <ChipGroup label="Examples" class="db-ex">
        {EXAMPLES.map((x) => (
          <Chip key={x.label} size="sm" pressed={text === x.text} disabled={busy || applying} title={x.text}
            onClick={() => { changeText(x.text); input.current?.focus(); }}>{x.label}</Chip>
        ))}
      </ChipGroup>
      <p id="db-help" class="muted small">
        {ask ? "" : "Builder is outside Mini, so it drafts from its own templates. "}You see what will change before anything is applied.
      </p>
      <p class="sr" role="status" aria-live="polite">{busy ? "Drafting" : applied}</p>

      {p && (
        <section class="db-sheet" ref={sheet} tabIndex={-1} role="region" aria-label="Proposed draft" onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
          <div class="pb-h">
            <h2 class="db-title">{p.draft.name} <span class="muted">from {target}</span></h2>
            <span class="muted small num">Readiness {p.score} of 100</span>
          </div>
          <p class="muted small" data-source={p.plan.source}>{p.note} It starts from {target} because {p.plan.why}.</p>
          {p.diff.changes.length === 0 && p.diff.files.length === 0 ? <p class="muted">This is the project you already have.</p> : (
            <>
              <table class="db-diff">
                <caption class="sr">What changes</caption>
                <thead><tr><th scope="col">Field</th><th scope="col">Now</th><th scope="col">After</th></tr></thead>
                <tbody>{p.diff.changes.map((c) => <tr key={c.field}><th scope="row">{c.field}</th><td class="was">{c.before}</td><td>{c.after}</td></tr>)}</tbody>
              </table>
              {p.diff.files.length > 0 && (
                <ul class="db-files" aria-label="Files that change">
                  {p.diff.files.map((f) => <li key={f.key}><span class="mono">{FILE_NAME[f.key]}</span><span class="num"><span class="plus">+{f.added}</span> <span class="minus">−{f.removed}</span></span></li>)}
                </ul>
              )}
            </>
          )}
          <Banner class="note" tone="warn" role="note">
            {p.diff.replaces
              ? `Applying opens ${target} and replaces any earlier draft of it. Your current project stays saved under its own template.`
              : "Applying replaces the code and details of the project you have open."}
          </Banner>
          {stale && <Banner class="note" tone="warn" role="status">The project changed since this proposal was requested. Draft again and review the new proposal.</Banner>}
          <div class="row-gap">
            <button type="button" class="btn primary" disabled={stale || applying} onClick={apply}>Accept</button>
            <button type="button" class="btn" disabled={applying} onClick={close}>Discard</button>
          </div>
        </section>
      )}
    </section>
  );
}
