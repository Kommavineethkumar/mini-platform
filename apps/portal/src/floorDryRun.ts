// The org at a glance, follow-up (portal.html#floor): the draft-rule tray. An admin who may already dry-run Agent policy
// drafts (`policies.edit`, the check Policies › Preview impact uses) drafts a high-risk rule in the tray, in the same shape
// as the Policies rule editor (`RiskRule`), and drops it on a team on the floor plan, or picks the team from a list, to see
// what the rule would have done there in the past.
//
// What exists to evaluate it with, and why the tray does not use it yet: Portal's only dry-run evaluator is the Agent policy
// impact preview (`policyImpact.ts`, `crates/mini-portal/src/policy_preview.rs`). It evaluates the organisation's *saved*
// draft, never a rule handed to it, so trying a tray rule there would mean saving it as the draft, which a dry run must
// never do. It also runs sample teams and synthetic work orders, not the past (nothing replays the audit log yet: that is
// Dry-run the past), and its team filter narrows to those sample teams, not real workspaces. Scoping its results to a team
// on the client would therefore not be honest either. So the evaluator the tray ships with answers "unavailable" with what
// is missing, and makes no call at all. The counts, the dots and the list are built for the shape a team-scoped replay will
// answer with, and are drawn only from a result an evaluator actually returned.
//
// Pure: no I/O. A dry run never saves, publishes or applies the rule, and every result says so.
import { DEFAULT_RULE, RULE_DECISIONS, ROUTES, defaultValues, validate, type RiskRule } from "./policy";
import { ruleSentence } from "./policyRead";
import type { Floor } from "./floor";
import { plural } from "./util";

/** A rule in the tray: the Policies rule editor's draft shape, with an id so the tray can list several. Kept only on screen. */
export type TrayRule = RiskRule & { id: string };

export const newTrayRule = (id: string, from: Partial<RiskRule> = {}): TrayRule => ({ ...DEFAULT_RULE, ...from, id });

/** The rule alone, without the tray's id: what an evaluator is given. */
export const ruleOf = ({ action, appliesTo, decision, routeTo, slaMinutes }: RiskRule): RiskRule => ({ action: action.trim(), appliesTo: appliesTo.trim() || "Everyone", decision, routeTo, slaMinutes });

/** Why the rule cannot be dry-run as it stands, in the Policies editor's own words; null when it can. */
export function trayRuleProblem(r: RiskRule): string | null {
  const errors = validate("agent", { ...defaultValues("agent"), highRisk: [ruleOf(r)] });
  return errors.highRisk ?? null;
}

/** The rule as one sentence (Policy you can read's wording), or a placeholder while it has no action. */
export function trayRuleName(r: RiskRule): string {
  if (!r.action.trim()) return "A rule with no action yet";
  return ruleSentence(ruleOf(r)).text;
}

/** The rule in a few words for a chip or a list option: "terminal.run git push: Admin approves". */
export function trayRuleShort(r: RiskRule): string {
  const decision = RULE_DECISIONS.find((d) => d.value === r.decision)?.label ?? r.decision;
  const route = r.decision === "admin" ? ` (${ROUTES.find((x) => x.value === r.routeTo)?.label.toLowerCase() ?? r.routeTo})` : "";
  return `${r.action.trim() || "No action yet"}: ${decision}${route}`;
}

export interface DryRunTeam { id: string; name: string }

/** The teams a rule can be dropped on: every room on the plan except the lobby, by name. */
export function dropTargets(floor: Floor): DryRunTeam[] {
  return floor.rooms.filter((r) => !r.lobby).map((r) => ({ id: r.id, name: r.name })).sort((a, b) => a.name.localeCompare(b.name));
}

export interface DryRunCounts { allowed: number; asked: number; refused: number }
/** One kind of agent action the rule touched in that team, with its counts. */
export interface DryRunLine { action: string; counts: DryRunCounts }

export type TeamDryRun =
  | {
      kind: "counted"; team: DryRunTeam; rule: RiskRule;
      /** The replay window, in days. */
      windowDays: number;
      counts: DryRunCounts; lines: DryRunLine[];
      /** A rule that loosens cannot be counted exactly (what it would allow never reached the log): the evaluator says so. */
      estimated?: boolean;
    }
  | { kind: "unavailable"; team: DryRunTeam; rule: RiskRule; missing: string[] };

/** Evaluates one rule against one team's past. Must not save, publish or apply anything. */
export type TeamDryRunEvaluator = (rule: RiskRule, team: DryRunTeam) => Promise<TeamDryRun>;

export const NOTHING_SAVED = "Dry run only: the rule was not saved, published or applied, and nobody was told.";

/** What a team-scoped dry run against the past still needs, in the words the result shows. */
export const MISSING: string[] = [
  "Portal's only dry-run evaluator, the Agent policy impact preview, evaluates the organisation's saved draft, not a rule handed to it, so trying this rule there would mean saving it as the draft.",
  "It runs sample teams and made-up work orders, not the past: nothing replays a rule over the activity log yet (Dry-run the past).",
  "Its team filter narrows to those sample teams, not to your organisation's teams, so its results cannot honestly be cut down to one of them here.",
];

/**
 * The evaluator the tray uses today. No team-scoped replay of the past exists in Portal, and the impact preview cannot take
 * this rule without saving it, so this answers "unavailable" with what is missing. It makes no call and changes nothing.
 */
export const portalTeamDryRun: TeamDryRunEvaluator = async (rule, team) => ({ kind: "unavailable", team, rule: ruleOf(rule), missing: MISSING });

const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;
const countsOk = (c: DryRunCounts | undefined): boolean => !!c && whole(c.allowed) && whole(c.asked) && whole(c.refused);

/** Keeps an evaluator's answer only when it is about the team it was asked about and its counts are whole numbers. */
export function acceptDryRun(r: TeamDryRun | null | undefined, team: DryRunTeam): TeamDryRun | null {
  if (!r || r.team?.id !== team.id) return null;
  if (r.kind === "unavailable") return Array.isArray(r.missing) ? r : null;
  if (r.kind !== "counted" || !countsOk(r.counts) || !whole(r.windowDays) || r.windowDays < 1) return null;
  if (!Array.isArray(r.lines) || !r.lines.every((l) => typeof l.action === "string" && countsOk(l.counts))) return null;
  return r;
}

/** A count as shown: under 3 (but not none) reads "fewer than 3", so a count can never point at one person. */
export const shownCount = (n: number): string => (n > 0 && n < 3 ? "fewer than 3" : String(n));

export type Outcome = keyof DryRunCounts;
export const OUTCOMES: { key: Outcome; label: string; phrase: (n: string) => string }[] = [
  { key: "allowed", label: "Allowed", phrase: (n) => `allowed ${n}` },
  { key: "asked", label: "Asked", phrase: (n) => `held ${n} to ask someone` },
  { key: "refused", label: "Refused", phrase: (n) => `refused ${n}` },
];

export const totalOf = (c: DryRunCounts): number => c.allowed + c.asked + c.refused;

/**
 * Counts-only dots: for each outcome a row of dots whose length is its share of the team's results (at least one when the
 * count is not zero), never one dot per person or per event. `max` is the length of a row that holds everything.
 */
export function dotsOf(c: DryRunCounts, max = 12): { key: Outcome; label: string; dots: number; shown: string }[] {
  const total = totalOf(c);
  return OUTCOMES.map((o) => {
    const n = c[o.key];
    const dots = n <= 0 || total <= 0 ? 0 : Math.min(max, Math.max(1, Math.round((n / total) * max)));
    return { key: o.key, label: o.label, dots, shown: shownCount(n) };
  });
}

/** The counts in one sentence: "would have allowed 12, held fewer than 3 to ask someone and refused 4". */
export function countsPhrase(c: DryRunCounts): string {
  const parts = OUTCOMES.map((o) => o.phrase(shownCount(c[o.key])));
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** The result's lead sentence. */
export function dryRunSentence(r: TeamDryRun): string {
  if (r.kind === "unavailable") return `“${trayRuleShort(r.rule)}” could not be dry-run against ${r.team.name}'s past yet.`;
  const total = totalOf(r.counts);
  if (total === 0) return `Over the last ${plural(r.windowDays, "day")}, “${trayRuleShort(r.rule)}” would not have touched any agent action in ${r.team.name}.`;
  return `Over the last ${plural(r.windowDays, "day")} in ${r.team.name}, “${trayRuleShort(r.rule)}” would have ${countsPhrase(r.counts)} of ${shownCount(total)} agent actions${r.estimated ? " (estimated)" : ""}.`;
}

/** The room's dots in words, for its label: counts only. */
export function roomDryRunLabel(r: TeamDryRun): string {
  if (r.kind !== "counted") return "";
  return `Dry run: ${OUTCOMES.map((o) => `${shownCount(r.counts[o.key])} ${o.label.toLowerCase()}`).join(", ")}${r.estimated ? ", estimated" : ""}.`;
}
