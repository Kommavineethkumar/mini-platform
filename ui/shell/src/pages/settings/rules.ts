// Agent rules (A7): validation and display helpers (pure, unit tested).
import type { Rule, RuleDecision } from "@mini/types";

export type ActorKind = Rule["actorKind"];
export interface RuleDraft { actorKind: ActorKind; actionPattern: string; where: string; decision: RuleDecision }

export const ACTOR_KINDS: { value: ActorKind; label: string }[] = [
  { value: "agent", label: "The built-in agent" },
  { value: "external", label: "External agents" },
  { value: "user", label: "You" },
  { value: "any", label: "Anyone" },
];
export const DECISIONS: { value: RuleDecision; label: string }[] = [
  { value: "allow", label: "Allow" }, { value: "ask", label: "Ask me" }, { value: "deny", label: "Deny" },
];

export const emptyDraft = (): RuleDraft => ({ actorKind: "agent", actionPattern: "", where: "*", decision: "ask" });
export const draftOf = (r: Rule): RuleDraft => ({ actorKind: r.actorKind, actionPattern: r.actionPattern, where: r.where || "*", decision: r.decision });

const PATTERN = /^(cap:)?[a-z0-9*][a-z0-9_.*-]*$/i;

/** Returns field errors; empty object means valid. `others` are existing rules (to catch exact duplicates). */
export function validateRule(d: RuleDraft, others: Rule[] = [], editingId?: string): Partial<Record<keyof RuleDraft, string>> {
  const e: Partial<Record<keyof RuleDraft, string>> = {};
  const p = d.actionPattern.trim();
  if (!p) e.actionPattern = "Enter an action, like terminal.* or browser.type.";
  else if (p.length > 120) e.actionPattern = "That is too long.";
  else if (/\s/.test(p) || !PATTERN.test(p)) e.actionPattern = "Use letters, numbers, dots and * only. Capabilities start with cap:.";
  const w = d.where.trim();
  if (!w) e.where = "Enter a site or folder, or * for anywhere.";
  else if (w.length > 200 || /[\r\n]/.test(w)) e.where = "That is not a valid place.";
  if (!ACTOR_KINDS.some((a) => a.value === d.actorKind)) e.actorKind = "Pick who this applies to.";
  if (!DECISIONS.some((x) => x.value === d.decision)) e.decision = "Pick what happens.";
  if (!e.actionPattern && !e.where && others.some((r) => r.id !== editingId && r.actionPattern === p && (r.where || "*") === w && r.actorKind === d.actorKind))
    e.actionPattern = "A rule for this action and place already exists. Edit that one.";
  return e;
}

export const normalise = (d: RuleDraft): RuleDraft => ({ ...d, actionPattern: d.actionPattern.trim(), where: d.where.trim() || "*" });

export const isOrgRule = (r: Rule) => r.source !== "local";

/** "Set by Acme" for org rules; the org id is resolved to a name by the caller. */
export function ruleSource(r: Rule, orgNameOf: (id: string) => string | undefined): string {
  if (!isOrgRule(r)) return "";
  const id = r.source.replace(/^org:/, "");
  return `Set by ${orgNameOf(id) ?? "your organisation"}`;
}

export function scopeText(r: Rule): string {
  if (isOrgRule(r)) return "";
  const s = r.scope;
  if (!s || s.kind === "user") return "Everywhere";
  if (s.kind === "workspace") return "This workspace";
  if (s.kind === "project") return "This project";
  return "Everywhere";
}

/** Org rules first, then local ones; the first matching rule wins, so order is meaningful (A7 note 4). */
export const orderRules = (rs: Rule[]): Rule[] => [...rs].sort((a, b) => Number(isOrgRule(b)) - Number(isOrgRule(a)) || a.createdAt - b.createdAt);
