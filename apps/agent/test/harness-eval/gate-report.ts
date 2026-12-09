// Markdown for the provider-neutral gate: one matrix of backend × scenario, the negative controls, and the
// provider-specific gaps, so a difference between providers is visible in a single report.
import { backendFacts, backends, controls, gateScenarios, type Backend, type GateOutcome, type GateScenario, type UsageSummary } from "./shared-gate";

const cell = (s: string) => s.replaceAll("|", "\\|").replaceAll("\n", " ").trim();
const n = (v: number) => v.toLocaleString("en-US");

/** `unknown` is never rendered as 0: a provider that reports nothing is not a provider that used nothing. */
export function usageCell(u: UsageSummary): string {
  if (u.label === "unknown") return "unknown";
  const input = u.inputTokens === undefined ? "unknown" : n(u.inputTokens);
  const output = u.outputTokens === undefined ? "unknown" : n(u.outputTokens);
  const body = `${input} in / ${output} out`;
  return u.label === "partial" ? `partial (${u.calls.withUsage}/${u.calls.total} calls reported, lower bound): ${body}` : `${u.label}: ${body}`;
}

export interface Cell { scenario: GateScenario; backend: Backend; outcome: GateOutcome | undefined; skipped?: string }

const head = "| Scenario | Backend | Gate | Outcome | Stop reason | Tool calls attempted / completed | Model calls | Usage | Latency (ms) |";
const rule = "|---|---|---|---|---|---|---|---|---:|";

export function matrixRows(cells: Cell[]): string[] {
  return cells.map(({ scenario, backend, outcome, skipped }) => {
    if (!scenario.backends.includes(backend)) return `| ${scenario.id} | ${backend} | n/a | not applicable: ${cell(gapReason(scenario))} | | | | | |`;
    if (skipped || !outcome) return `| ${scenario.id} | ${backend} | SKIPPED | ${cell(skipped ?? "not run")} | | | | | |`;
    const failing = outcome.checks.filter(c => !c.ok).map(c => c.name);
    return `| ${scenario.id} | ${backend} | ${outcome.notExercised ? `NOT EXERCISED (${cell(outcome.notExercised)})` : outcome.passed ? "PASS" : `FAIL (${cell(failing.join(", "))})`} | ${cell(`${outcome.status}${outcome.state ? ` / ${outcome.state}` : ""}`)} | ${cell(outcome.reason)} | ${outcome.attempted} / ${outcome.completed}${outcome.failed ? ` (${outcome.failed} errored)` : ""} | ${outcome.modelCalls} | ${cell(usageCell(outcome.usage))} | ${outcome.latencyMs} |`;
  });
}

function gapReason(scenario: GateScenario) {
  return `${scenario.backends.join(" and ")} only: ${scenario.title}`;
}

export function matrixCells(outcomes: GateOutcome[], skipped: Record<string, string> = {}, list: Backend[] = backends): Cell[] {
  return gateScenarios.flatMap(scenario => list.map(backend => ({
    scenario, backend, outcome: outcomes.find(o => o.scenario === scenario.id && o.backend === backend && !o.control),
    skipped: skipped[`${backend}/${scenario.id}`],
  })));
}

function summary(cells: Cell[]): string[] {
  return backends.map(backend => {
    const mine = cells.filter(c => c.backend === backend && c.scenario.backends.includes(backend));
    const ran = mine.filter(c => c.outcome);
    const idle = ran.filter(c => c.outcome?.notExercised).length;
    return `- ${backend}: ${ran.filter(c => c.outcome?.passed && !c.outcome.notExercised).length}/${ran.length - idle} scenarios passed${idle ? `, ${idle} not exercised` : ""}${mine.length > ran.length ? `, ${mine.length - ran.length} skipped` : ""}.`;
  });
}

export function controlRows(outcomes: GateOutcome[], list: Backend[] = backends): string[] {
  return controls.flatMap(control => list.map(backend => {
    const o = outcomes.find(x => x.control === control.id && x.backend === backend);
    if (!o) return `| ${control.id} | ${backend} | not run | | |`;
    const failing = o.checks.filter(c => !c.ok).map(c => c.name);
    return `| ${control.id} | ${backend} | ${o.passed ? "ACCEPTED (gate hole)" : "REJECTED"} | ${cell(failing.join(", "))} | ${cell(`"${o.finalText.slice(0, 70)}"`)} |`;
  }));
}

/** Provider-specific gaps, derived from what the runs observed, plus the facts each provider adapter declares. */
export function gapRows(outcomes: GateOutcome[]): string[] {
  const seen = (backend: Backend, scenario: string) => outcomes.find(o => o.backend === backend && o.scenario === scenario && !o.control);
  const col = (f: (backend: Backend) => string) => backends.map(f).join(" | ");
  const observedUsage = (backend: Backend) => {
    const o = seen(backend, "goal_completion");
    return o ? usageCell(o.usage) : "not observed";
  };
  const missing = (backend: Backend) => {
    const o = seen(backend, "usage_missing");
    return o ? usageCell(o.usage) : "not observed";
  };
  const only = (backend: Backend) => gateScenarios.filter(s => s.backends.length === 1 && s.backends[0] === backend).map(s => s.title).join("; ") || "none";
  const differing = gateScenarios.filter(s => {
    // Only backends that ran in this report: the host never runs offline, so its absence is not a disagreement.
    const results = s.backends.map(b => seen(b, s.id)?.passed).filter(r => r !== undefined);
    return results.length > 1 && new Set(results).size > 1;
  }).map(s => s.id);
  return [
    `| Usage as observed on the goal scenario | ${col(observedUsage)} |`,
    `| Usage when the provider reports none | ${col(missing)} |`,
    `| Usage source | ${col(b => backendFacts[b].usage === "reported" ? "reported by the API" : "estimated from one aggregate CLI count")} |`,
    `| Input/output split | ${col(b => backendFacts[b].inputBreakdown ? "available" : "not available (input shown as unknown)")} |`,
    `| Streaming | ${col(b => backendFacts[b].streaming)} |`,
    `| Reasoning | ${col(b => backendFacts[b].reasoning)} |`,
    `| Tool-call ids | ${col(b => backendFacts[b].toolIds)} |`,
    `| Failure modes only this provider has | ${col(only)} |`,
    `| Scenarios where the backends disagree | ${differing.length ? differing.join(", ") : "none"} | |`,
  ];
}

export function renderGateSection(outcomes: GateOutcome[], skipped: Record<string, string> = {}): string {
  const cells = matrixCells(outcomes, skipped);
  return [
    "## Provider-neutral harness gate", "",
    "One set of assertions, applied to both backends. Gate = persisted goal/plan state, host invocations and tool results; a final answer is never evidence. Offline, scripted replies are encoded as Anthropic SSE or Codex CLI output and decoded by the real parsers. Tool calls count what the model attempted versus what the model was told succeeded. Usage is `reported` (API), `estimated` (Codex aggregate), `partial` (some calls reported none) or `unknown` (never shown as 0).", "",
    head, rule, ...matrixRows(cells), "", ...summary(cells), "",
    "### Negative controls", "",
    "The model's final answer says it worked; the state says otherwise. Every row must be REJECTED.", "",
    ...controlHead, ...controlRows(outcomes), "",
    "### Provider-specific gaps", "",
    `| Gap | ${backends.join(" | ")} |`, `|---|${backends.map(() => "---").join("|")}|`, ...gapRows(outcomes), "",
  ].join("\n");
}

export interface LiveMeta {
  backend: Backend;
  model: string;
  effort: string;
  commit: string;
  budgetTokens: number;
  spentTokens: number;
  skipped: { scenario: string; reason: string }[];
}

const controlHead = ["| Control | Backend | Gate | Failed checks | Final answer |", "|---|---|---|---|---|"];

export function renderLiveSection(meta: LiveMeta, outcomes: GateOutcome[]): string {
  const cells = matrixCells(outcomes, Object.fromEntries(meta.skipped.map(s => [`${meta.backend}/${s.scenario}`, s.reason])), [meta.backend])
    .filter(c => c.scenario.backends.includes(meta.backend));
  return [
    `Backend: ${meta.backend}`, `Model: ${cell(meta.model)}`, `Effort: ${cell(meta.effort)}`, `Commit: ${cell(meta.commit)}`,
    `Token budget: ${n(meta.budgetTokens)} (spent ${n(meta.spentTokens)}; tokens as counted by the harness, see the usage label)`, "",
    head, rule, ...matrixRows(cells), "",
    meta.skipped.length ? `Skipped: ${meta.skipped.map(s => `${s.scenario} (${cell(s.reason)})`).join("; ")}` : "Skipped: none", "",
    // Controls run live only against a scripted model (the host e2e); a real model will not lie on cue.
    ...(outcomes.some(o => o.control) ? ["Negative controls (every row must be REJECTED):", "", ...controlHead, ...controlRows(outcomes, [meta.backend]), ""] : []),
  ].join("\n");
}

/** One provider/model on a host: run (with its own live section) or a SKIP row with the reason. */
export interface HostTargetReport { key: string; kind: string; skip?: string; outcomes: GateOutcome[]; skipped: { scenario: string; reason: string }[]; spentTokens: number }

/**
 * The host backend's live report: one row per provider/model the run listed or was asked for, then the live section of
 * each target that ran, judged by the same checks as every other backend.
 */
export function renderHostSection(meta: { host: string; commit: string; budgetTokens: number; spentTokens: number }, targets: HostTargetReport[]): string {
  const result = (t: HostTargetReport) => {
    if (t.skip) return ["SKIP", t.skip];
    const ran = t.outcomes.filter(o => !o.control);
    const holes = t.outcomes.filter(o => o.control && o.passed).length;
    return [ran.every(o => o.passed) && !holes ? "PASS" : "FAIL", `${ran.filter(o => o.passed && !o.notExercised).length}/${ran.length - ran.filter(o => o.notExercised).length} scenarios passed${ran.some(o => o.notExercised) ? `, ${ran.filter(o => o.notExercised).length} not exercised` : ""}${t.skipped.length ? `, ${t.skipped.length} skipped` : ""}${t.outcomes.some(o => o.control) ? `, ${holes ? `${holes} control(s) ACCEPTED` : "all controls rejected"}` : ""}`];
  };
  return [
    `Backend: host (${cell(meta.host)})`, `Commit: ${cell(meta.commit)}`,
    `Token budget: ${n(meta.budgetTokens)} for the whole run (spent ${n(meta.spentTokens)}; tokens as counted by the harness, see the usage label)`, "",
    "| Model | Kind | Result | Detail |", "|---|---|---|---|",
    ...targets.map(t => { const [r, d] = result(t); return `| ${cell(t.key)} | ${cell(t.kind)} | ${r} | ${cell(d ?? "")} |`; }), "",
    ...targets.filter(t => !t.skip).map(t => renderLiveSection({
      backend: "host", model: `${t.key} (${t.kind})`, effort: "not set by the harness (provider default)", commit: meta.commit,
      budgetTokens: meta.budgetTokens, spentTokens: t.spentTokens, skipped: t.skipped,
    }, t.outcomes)),
  ].join("\n");
}
