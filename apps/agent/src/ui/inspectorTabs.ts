// AGT-17: what the inspector's Rules and Health tabs show, worked out from what this view already holds. Pure.
//
// Rules: a run does not record which of the chat's rules decided each call, but the rules engine is pure
// (`evaluatePermissionRules`), so each recorded tool call is checked again against the rules the chat holds now, exactly
// as the gate checked it (core/gate.ts: action, the stored input, the site of a `url` in it). Nothing is re-run. What that
// cannot know is said: a rule changed since the run, a call's site when its input names none (the browser's current page
// is not recorded), and Mini's own rules, which Mini applies itself. Denials the run recorded ("A permission rule … blocks")
// are kept as written, since they are what actually happened.
import { evaluatePermissionRules } from "../core/permissions";
import type { ModelInfo, PermissionDecision, PermissionRule, ProviderGroup, Run, Step } from "../core/types";
import { modelKey, parseModelKey } from "../core/tools";

export interface MatchedRule {
  rule: PermissionRule;
  /** "chat" (or bot) for the chat's own rules, "workspace" for those of every chat in the workspace. */
  from: "chat" | "workspace";
  /** Calls of this run the rule decides, by step id. */
  steps: string[];
  /** The actions of those calls, without their version. */
  actions: string[];
}

export interface RulesThatMatched {
  matched: MatchedRule[];
  /** Calls the run recorded as stopped by a rule, in the run's own words. */
  recordedDenials: { stepId: string; action: string; text: string }[];
  /** Calls with no site in their input, checked without one, while some rule names a site. */
  siteUnknown: number;
  /** Calls checked (tool calls with an action; the loop's own tools and local agents' reports are left out). */
  checked: number;
}

const bare = (action: string) => action.replace(/\.v\d+$/, "");

function siteOf(input: unknown): string | undefined {
  if (input && typeof input === "object" && "url" in input && typeof (input as { url: unknown }).url === "string") {
    try { return new URL((input as { url: string }).url).hostname; } catch { return undefined; }
  }
  return undefined;
}

/** Which of the chat's and workspace's rules decide this run's recorded calls, most used first. */
export function rulesThatMatched(steps: readonly Step[], own: readonly PermissionRule[] = [], workspace: readonly PermissionRule[] = []): RulesThatMatched {
  const from = new Map<string, "chat" | "workspace">();
  for (const r of workspace) from.set(r.id, "workspace");
  for (const r of own) from.set(r.id, "chat");
  // The gate sees the chat's rules with the workspace's added (core/workspace-rules.ts); the engine picks among them all.
  const all = [...own, ...workspace.filter((r) => !own.some((o) => o.id === r.id))];
  const anySite = all.some((r) => r.host);
  const byRule = new Map<string, MatchedRule>();
  const recordedDenials: RulesThatMatched["recordedDenials"] = [];
  let siteUnknown = 0;
  let checked = 0;
  for (const s of steps) {
    if (s.kind !== "tool" || s.virtual || !s.action) continue;
    checked++;
    if (s.status === "denied" && s.error?.startsWith("A permission rule")) recordedDenials.push({ stepId: s.id, action: bare(s.action), text: s.error });
    const host = siteOf(s.input);
    if (!host && anySite) siteUnknown++;
    const { rule } = evaluatePermissionRules(all, { action: s.action, input: s.input, host });
    if (!rule) continue;
    const m = byRule.get(rule.id) ?? { rule, from: from.get(rule.id) ?? "chat", steps: [], actions: [] };
    byRule.set(rule.id, m);
    m.steps.push(s.id);
    const a = bare(s.action);
    if (!m.actions.includes(a)) m.actions.push(a);
  }
  const matched = [...byRule.values()].sort((a, b) => b.steps.length - a.steps.length);
  return { matched, recordedDenials, siteUnknown, checked };
}

export const DECISION_WORDS: Record<PermissionDecision, string> = { allow: "Allow", ask: "Ask", deny: "Don't allow" };

/** A provider's id as a person knows it, for a provider whose group carries no name of its own. */
const PROVIDER_WORDS: Record<string, string> = { openai_compatible: "OpenAI-compatible", openai: "OpenAI", anthropic: "Anthropic", ollama: "Ollama", google: "Google" };

export interface HealthRow { label: string; value: string; bad?: boolean }
export interface Health { ok: boolean; rows: HealthRow[] }

/**
 * The agent's health as this view knows it, with no call made to find out: the model the next run uses and whether its
 * provider is usable (from the model list the view already loaded), the fallback, the latest error, and the queue and
 * slots. "Reachable" is never claimed: nothing is probed.
 */
export function healthOf(o: {
  model: string;
  fallbackModel?: string;
  models: readonly ModelInfo[];
  providers?: readonly ProviderGroup[];
  modelsLoaded: boolean;
  modelsError?: string;
  run?: Pick<Run, "status" | "error" | "attempts" | "endedAt">;
  slots: { limit: number; running: number; queued: number };
  queuedHere: number;
  running: boolean;
}): Health {
  const rows: HealthRow[] = [];
  const want = parseModelKey(o.model);
  const found = o.models.find((m) => modelKey(m) === o.model) ?? (want.provider ? undefined : o.models.find((m) => m.id === want.model));
  const providerId = found?.provider ?? want.provider;
  const provider = providerId ? o.providers?.find((p) => p.id === providerId) : undefined;
  const providerName = provider?.name ?? found?.provider ?? want.provider;
  if (!o.modelsLoaded) rows.push({ label: "Model", value: o.model ? `${want.model} · list not loaded yet` : "Not loaded yet" });
  else if (o.modelsError) rows.push({ label: "Model", value: "Could not check available models. Retry the model check.", bad: true });
  else if (!o.model) rows.push({ label: "Model", value: o.models.length ? "None chosen" : "No model set up", bad: true });
  else if (!found) rows.push({ label: "Model", value: `${want.model} · no longer offered`, bad: true });
  else rows.push({ label: "Model", value: found.name ?? found.id });
  if (providerName) {
    const usable = provider ? provider.available : !!found;
    // A saved provider choice is not evidence that its setup is broken when the catalogue read failed.
    const status = usable ? "set up" : provider?.reason ?? (!provider && o.modelsError ? "couldn’t check" : "not usable");
    rows.push({ label: "Provider", value: `${PROVIDER_WORDS[providerName] ?? providerName} · ${status}`, bad: !usable });
  }
  rows.push({ label: "Fallback", value: o.fallbackModel ? parseModelKey(o.fallbackModel).model ?? o.fallbackModel : "None" });
  const lastAttempt = o.run?.attempts?.slice().reverse().find((a) => a.error);
  const lastError = o.run?.error ?? lastAttempt?.error;
  rows.push({ label: "Last error", value: lastError ?? "None", bad: !!lastError && o.run?.status === "error" });
  rows.push({ label: "Running now", value: `${o.slots.running} of ${o.slots.limit} at once${o.slots.queued ? ` · ${o.slots.queued} waiting` : ""}` });
  rows.push({ label: "This chat", value: `${o.running ? "Running" : "Idle"}${o.queuedHere ? ` · ${o.queuedHere} message${o.queuedHere === 1 ? "" : "s"} queued` : ""}` });
  return { ok: !rows.some((r) => r.bad), rows };
}
