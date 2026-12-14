// Labs: Crew. A `delegate_parallel` step shown as one lead and its crew: the lead's plan (one coloured line per
// sub-agent), rails down to a live card per sub-agent, rails back up into the summary the lead writes from what they
// returned, and what running them at once cost and saved. The person picks how many run at once from the card; that
// choice is the app setting `crewConcurrency` and takes effect on the next run (a run reads it as it starts). With the lab off this is never shown.
import { Icon, LinkButton, Pill, Spinner } from "@mini/kit";
import { useContext, useEffect, useMemo, useState } from "preact/hooks";
import {
  CONCURRENCY_CHOICES, PHASE_LABEL, clampConcurrency, copyText as crewCopyText, crewColor, crewPhase, crewStats, crewSummary,
  crewTitle, leadLabel, leadState, speedupLabel, type CrewPhase,
} from "../core/crew";
import { prices, usageCost, type PriceTable } from "../core/pricing";
import type { FanoutChild, Run, Step } from "../core/types";
import { dur, kTokens, openRun, toast } from "./common";
import type { Controller } from "./controller";
import { copyText } from "./copy";
import { Markdown } from "./markdown";
import { AgentFace } from "./agents/AgentFace";
import { agentName, fanoutChildId, plainLine } from "./agents/family";
import { AgentViewContext, familyRootId } from "./agents/view";
import { LiveDur, useNow } from "./run/RunClock";
import { NumbersMasked, childMasked, shownMasked, summaryMasked } from "./numbersShown";

const money = (usd: number) => (usd > 0 && usd < 0.001 ? "<$0.001" : `$${usd.toFixed(usd >= 1 ? 2 : 3)}`);

function priceTable(settings: Record<string, unknown> | undefined): PriceTable {
  try {
    return prices(settings?.modelPrices);
  } catch {
    return prices();
  }
}

/** The run a step belongs to: the lead. */
export function leadRunOf(c: Controller | undefined, step: Step): Run | undefined {
  if (!c) return undefined;
  const viaChild = step.children?.map((k) => (k.subRunId ? c.state.runs[k.subRunId]?.parentRunId : undefined)).find(Boolean);
  if (viaChild && c.state.runs[viaChild]) return c.state.runs[viaChild];
  return Object.values(c.state.runs).find((r) => r.steps.some((s) => s.id === step.id));
}

function PhaseIcon({ phase }: { phase: CrewPhase }) {
  if (phase === "working" || phase === "retrying") return <Spinner size={11} />;
  if (phase === "returned") return <Icon name="check" size={12} color="var(--ok)" />;
  if (phase === "failed") return <Icon name="warn" size={12} color="var(--danger)" />;
  if (phase === "stopped") return <Icon name="stop" size={12} color="var(--muted)" />;
  return <Icon name="clock" size={12} color="var(--muted)" />;
}

function CrewMember({ child, stepId, index, c, lead, table, masked }: { child: FanoutChild; stepId: string; index: number; c?: Controller; lead?: Run; table: PriceTable; masked: boolean }) {
  const [open, setOpen] = useState(false);
  const sub = child.subRunId ? c?.state.runs[child.subRunId] : undefined;
  const subError = masked && sub?.error ? shownMasked(sub.error) : sub?.error;
  useEffect(() => {
    if (child.subRunId && c && !sub && typeof c.loadRun === "function") void c.loadRun(child.subRunId);
  }, [child.subRunId, !!sub]);
  const phase = crewPhase(child);
  const model = child.model ?? sub?.model ?? lead?.model;
  const t = child.tokens ?? sub?.tokens;
  const tokens = t ? t.inputTokens + t.outputTokens : 0;
  const cost = sub?.cost ?? (t ? usageCost(model, t, table) : undefined);
  const title = crewTitle(child.task);
  const line = phase === "working" || phase === "retrying" ? child.lastAction || PHASE_LABEL[phase] : PHASE_LABEL[phase];
  const who = agentName(c?.state?.convs, child.role);
  const view = useContext(AgentViewContext);
  // The list is the family of the run a person started; the child there carries its step's id, as its own is unique only inside the step.
  const rootId = view && c ? familyRootId(c.state.runs, lead?.id ?? sub?.parentRunId) : undefined;
  const pieceId = fanoutChildId(stepId, child.id);
  // One line on the card, so in plain words: the marks of a report's markdown are taken off.
  const snippet = phase === "failed" ? plainLine(child.summary ?? subError) || "The sub-agent failed." : plainLine(child.summary);
  return (
    <li class={`crew-member ${phase}`} data-phase={phase} style={{ "--c": crewColor(index) }} aria-label={`Sub-agent ${index + 1}: ${title}. ${PHASE_LABEL[phase]}`}>
      <div class="crew-mhead">
        {c?.state && <AgentFace s={c.state} role={child.role} id={pieceId} state={child.status === "error" ? "failed" : child.status} queued={child.status === "waiting"} size="xs" />}
        <span class="crew-model">{model || "Sub-agent"}</span>
        {child.role && <Pill kind="agent">{who}</Pill>}
        <span style={{ flex: 1 }} />
        {phase !== "queued" && <span class="muted num"><LiveDur from={child.startedAt} to={child.endedAt} live={phase === "working" || phase === "retrying"} /></span>}
      </div>
      <div class="crew-mtitle" title={child.task}>{title}</div>
      <div class={`crew-mline ${phase}`}><PhaseIcon phase={phase} /><span>{line}</span></div>
      {snippet && <div class={`crew-msnip${phase === "failed" ? " error" : ""}`}>{snippet}</div>}
      <button type="button" class="crew-mmeta muted num" aria-expanded={open} onClick={() => setOpen(!open)} aria-label={`${open ? "Hide" : "Show"} details of sub-agent ${index + 1}`}>
        <span>{`${kTokens(tokens)} tokens${cost ? ` · ${money(cost.usd)}` : ""}`}</span>
        <span style={{ flex: 1 }} />
        <Icon name={open ? "up" : "down"} size={10} />
      </button>
      {open && (
        <div class="crew-mdetail">
          <div>{child.task}</div>
          {view && rootId && <LinkButton label={`View sub-agent ${index + 1} in the agents list`} onClick={() => view(rootId, pieceId)}>View</LinkButton>}
          {child.subRunId && c && <LinkButton label={`Open trace of sub-agent ${index + 1}`} onClick={() => openRun(c, child.subRunId)}>Open trace</LinkButton>}
        </div>
      )}
    </li>
  );
}

/** The fan-out as a lead and its crew (Labs: Crew). */
export function CrewCard({ step, c }: { step: Step; c?: Controller }) {
  // Where numbers are masked (`NumbersMasked`: the thread, the Inspector, the run inspector), each sub-agent's task, report
  // and last action are too (round two hundred and thirty-nine), in the plan, the cards and Copy summary, before a task is
  // cut to a title. Round two hundred and sixty-three: the lead's own summary too (`summaryMasked`), with a number it is still
  // writing hidden until it is whole; Copy summary copies it as written. The step, its children and the lead's run are unchanged.
  const masked = useContext(NumbersMasked);
  const given = step.children ?? [];
  // Round two hundred and sixty: each last action is read against the member's own run, so a number the engine's cut ran
  // through is hidden (`progressCut`).
  const kids = masked ? given.map((k) => childMasked(k, k.subRunId ? c?.state.runs[k.subRunId] : undefined)) : given;
  const lead = leadRunOf(c, step);
  const settings = c?.mini.settings;
  const table = useMemo(() => priceTable(settings), [settings?.modelPrices]);
  const state = leadState(step, lead);
  const live = state.kind === "working" || state.kind === "merging";
  const now = useNow(live);
  const stats = crewStats(kids, now, (k, u) => {
    const sub = k.subRunId ? c?.state.runs[k.subRunId] : undefined;
    return sub?.cost ?? usageCost(k.model ?? sub?.model ?? lead?.model, u, table);
  });
  const summary = crewSummary(lead, step.id);
  const chosen = clampConcurrency(settings?.crewConcurrency);
  const [saving, setSaving] = useState(false);
  const choose = async (n: number) => {
    if (!c || n === chosen || saving) return;
    setSaving(true);
    try {
      await c.mini.updateSettings({ crewConcurrency: n });
    } catch {
      toast(c, "Couldn't save how many sub-agents run at once.");
    } finally {
      setSaving(false);
    }
  };
  const copy = async () => {
    const ok = await copyText(crewCopyText(summary, kids));
    if (c) toast(c, ok ? "Summary copied" : "Couldn't copy the summary");
  };
  const speed = speedupLabel(stats);
  const merged = state.kind === "done" ? `Merged ${stats.returned} result${stats.returned === 1 ? "" : "s"}` : state.kind === "merging" ? `Merging ${stats.returned} result${stats.returned === 1 ? "" : "s"}` : `${stats.returned} of ${stats.total} returned`;
  return (
    <section class="crew" aria-label={`Lead and ${kids.length} sub-agents: ${leadLabel(state)}`} style={{ "--n": String(Math.max(1, kids.length)) }}>
      <div class="crew-bar">
        <span class="muted">At once</span>
        <fieldset class="crew-seg">
          <legend class="sr-only">Sub-agents that run at once</legend>
          {CONCURRENCY_CHOICES.map((n) => (
            <button key={n} type="button" aria-pressed={n === chosen} aria-label={`Run ${n} at once`} class={n === chosen ? "on" : ""} disabled={!c || saving} onClick={() => void choose(n)}>{n}</button>
          ))}
        </fieldset>
        {live && <span class="muted crew-note">Applies to the next run</span>}
        <span style={{ flex: 1 }} />
        {live && lead && c && <LinkButton onClick={() => void c.requestStop(lead.id)}>Stop</LinkButton>}
      </div>

      <div class="crew-lead">
        <div class="crew-lhead">
          <Icon name="agent" size={13} color="var(--agent)" />
          <b>{lead?.model || "Agent"}</b>
          <span class="muted">Lead</span>
          <span style={{ flex: 1 }} />
          <span class={`crew-lstate ${state.kind}`}>
            {live ? <Spinner size={11} /> : state.kind === "done" ? <Icon name="check" size={12} color="var(--ok)" /> : <Icon name="stop" size={12} color="var(--muted)" />}
            {leadLabel(state)}
          </span>
          <span class="muted num"><LiveDur from={step.startedAt} to={live ? undefined : step.endedAt ?? lead?.endedAt} live={live} /></span>
        </div>
        <ul class="crew-plan" aria-label="The lead's plan">
          {kids.map((k, i) => <li key={k.id} style={{ "--c": crewColor(i) }}>{k.task}</li>)}
        </ul>
      </div>

      <ul class="crew-members">
        {kids.map((k, i) => <CrewMember key={k.id} child={k} stepId={step.id} index={i} c={c} lead={lead} table={table} masked={masked} />)}
      </ul>

      <div class="crew-summary">
        <div class="crew-lhead">
          <Icon name="agent" size={13} color="var(--agent)" />
          <b>Summary</b>
          <span style={{ flex: 1 }} />
          <span class={`crew-lstate ${state.kind}`}>
            {state.kind === "done" ? <Icon name="check" size={12} color="var(--ok)" /> : state.kind === "merging" ? <Spinner size={11} /> : <Icon name="clock" size={12} color="var(--muted)" />}
            {merged}
          </span>
        </div>
        <div class="crew-sbody">{summary ? <Markdown text={masked ? summaryMasked(summary, state.kind === "merging") : summary} caret={state.kind === "merging"} /> : <span class="muted">The lead merges what the sub-agents return.</span>}</div>
        {stats.wallMs > 0 && (
          <dl class="crew-stats num">
            <div><dt>Tokens</dt><dd>{kTokens(stats.tokens)}</dd></div>
            <div><dt>Cost</dt><dd>{money(stats.usd)}{stats.estimated ? <span class="muted" title="Priced from the model family, not a price you set"> est.</span> : null}</dd></div>
            <div><dt>Wall time</dt><dd>{dur(stats.wallMs)}</dd></div>
            <div><dt>One after another</dt><dd>{dur(stats.sequenceMs)}</dd></div>
          </dl>
        )}
        {(speed || summary) && (
          <div class="crew-foot">
            {speed && <span class="crew-speed"><Icon name="zap" size={11} />{speed}</span>}
            <span style={{ flex: 1 }} />
            {summary && <LinkButton onClick={() => void copy()}>Copy summary</LinkButton>}
          </div>
        )}
      </div>
    </section>
  );
}
