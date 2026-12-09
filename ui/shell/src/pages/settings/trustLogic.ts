// The Trust ledger (TRUST-SPEC.md 6): every lasting yes as one sentence with a place, a source and an end. Pure, unit tested.
//
// The lines come from the host's read model (GET /api/v1/trust, TRUST-HOST.md), which keeps struck lines for 30 days and
// restores them under the same id. An older host without it (404) gets the PR 7 ledger: lines built from the rules it keeps
// (GET /api/v1/rules), with a struck line kept on this Mac for 30 days so it can be made again.
import type { TrustLine as HostTrustLine, Rule } from "@mini/types";
import { lineFromHost, lineFromRule, type TrustLine } from "../../state/trustModel";

export const STRUCK_KEY = "mini.trust.struck.v1";
export const STRUCK_DAYS = 30;
const DAY = 86_400_000;

export interface Struck { rule: Rule; struckAt: number }

export function parseStruck(raw: string | null, now: number): Struck[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v.filter((s): s is Struck => !!s && typeof s.struckAt === "number" && !!s.rule && typeof s.rule.id === "string" && typeof s.rule.actionPattern === "string"
      && now - s.struckAt < STRUCK_DAYS * DAY).slice(0, 200);
  } catch { return []; }
}

export type LedgerView = "yes" | "blocks";
export type LedgerSort = "expiry" | "newest";

export interface LedgerGroup { who: string; lines: TrustLine[] }

/** Every line from the host's read model, with its sentence and its status against `now`. */
export function hostLedgerLines(lines: HostTrustLine[], now: number, orgNameOf?: (id: string) => string | undefined): TrustLine[] {
  return lines.map((l) => lineFromHost(l, now, orgNameOf));
}

/** An older host's ledger: every rule as a line, and the lines struck on this Mac (spec step 7 not there yet). */
export function ledgerLines(rules: Rule[], struck: Struck[], now: number, orgNameOf?: (id: string) => string | undefined): TrustLine[] {
  const live = rules.map((r) => lineFromRule(r, now, { orgNameOf }));
  const ids = new Set(rules.map((r) => r.id));
  const gone = struck.filter((s) => !ids.has(s.rule.id)).map((s) => lineFromRule(s.rule, now, { orgNameOf, revokedAt: s.struckAt }));
  return [...live, ...gone];
}

/** Yeses (allow) by default; Blocks are the ask and deny lines (spec 6.1). */
export function viewLines(lines: TrustLine[], view: LedgerView, query = "", sort: LedgerSort = "expiry"): TrustLine[] {
  const q = query.trim().toLowerCase();
  const end = (l: TrustLine) => (l.expiresAt === null ? Number.MAX_SAFE_INTEGER : l.expiresAt);
  return lines
    .filter((l) => (view === "yes" ? l.decision === "allow" : l.decision !== "allow"))
    .filter((l) => !q || l.sentence.toLowerCase().includes(q) || l.whereLabel.toLowerCase().includes(q) || l.action.toLowerCase().includes(q))
    .sort((a, b) =>
      Number(!!b.locked) - Number(!!a.locked)
      || Number(a.status === "revoked") - Number(b.status === "revoked")
      || (sort === "expiry" ? end(a) - end(b) : b.givenAt - a.givenAt)
      || a.sentence.localeCompare(b.sentence));
}

/** Grouped by who the yes is for, org lines in their own group first. */
export function groupLines(lines: TrustLine[]): LedgerGroup[] {
  const out: LedgerGroup[] = [];
  const at = new Map<string, LedgerGroup>();
  for (const l of lines) {
    const who = l.locked ? `Set by ${l.locked.orgName}` : l.who.name.charAt(0).toUpperCase() + l.who.name.slice(1);
    let g = at.get(who);
    if (!g) { g = { who, lines: [] }; at.set(who, g); out.push(g); }
    g.lines.push(l);
  }
  return out;
}

/** "12 yeses, 3 end this week, 2 show no end" (spec 6.11 Many). */
export function summary(lines: TrustLine[], now: number): string {
  const yes = lines.filter((l) => l.decision === "allow" && l.status !== "revoked");
  if (!yes.length) return "No lasting yeses.";
  const week = yes.filter((l) => l.expiresAt !== null && l.expiresAt - now <= 7 * DAY && l.expiresAt > now).length;
  const never = yes.filter(showsNoEnd).length;
  const parts = [`${yes.length} ${yes.length === 1 ? "yes" : "yeses"}`];
  if (week) parts.push(`${week} end this week`);
  if (never) parts.push(`${never} show no end`);
  return parts.join(", ");
}

/** The words for a line's end, spoken as a date and a duration where there is one (spec 5.5 rule 8). */
export function endText(l: TrustLine, now: number): string {
  if (l.locked) return "Until your organisation changes it";
  if (l.status === "revoked") return l.revokedAt ? `Struck ${agoWords(now - l.revokedAt)}` : "Struck";
  if (l.endsWith === "task" && (l.expiresAt === null || l.expiresAt > now)) return "Ends with the task";
  if (l.expiresAt === null) return l.legacy ? "Made before yeses had an end date" : "No end date shown";
  const date = new Date(l.expiresAt).toLocaleDateString([], { day: "numeric", month: "long" });
  if (l.expiresAt <= now) return `Ended ${date}. It asks again.`;
  const days = Math.ceil((l.expiresAt - now) / DAY);
  return days <= 3 ? `Ends in ${days} ${days === 1 ? "day" : "days"}` : `Until ${date} (${days} days)`;
}

function agoWords(ms: number): string {
  const m = Math.round(ms / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

/** The end chip's look: amber when it ends soon or shows no end (a legacy line included), muted once struck or ended. */
export function endTone(l: TrustLine): string {
  if (l.status === "revoked") return l.status;
  // A task yes always ends within hours (the 8-hour cap): it is not amber for that.
  if (l.endsWith === "task") return l.status === "expiring" ? "active" : l.status;
  if (l.expiresAt === null && !l.locked) return "never";
  return l.status;
}

/** A line with no end that the person should look at: a legacy yes, or one whose end Mini can't read (older host). */
export const showsNoEnd = (l: TrustLine): boolean =>
  l.decision === "allow" && l.expiresAt === null && !l.locked && l.status !== "revoked" && l.endsWith !== "task";

/** The plain words for a refused restore; `undefined` for any other error (the usual message is shown). */
export function restoreRefusal(e: unknown): string | undefined {
  const d = (e as { detail?: unknown } | null)?.detail;
  const reason = d && typeof d === "object" ? (d as { reason?: unknown }).reason : undefined;
  if (reason === "expired_while_struck") return "This yes reached its end while it was struck, so it can't come back. The agent will ask next time, and you can allow it again then.";
  return undefined;
}

/** What a strike announces (spec 6.11): the sentence and what happens next. */
export const struckMessage = (l: TrustLine): string => `Struck: ${l.sentence}. It will ask next time.`;

/** The rule to create again on Restore: the same pattern, place, who and decision. */
export const restoreBody = (r: Rule): Omit<Rule, "id" | "createdAt" | "source"> => ({
  actorKind: r.actorKind, actionPattern: r.actionPattern, where: r.where || "*", decision: r.decision, ...(r.scope ? { scope: r.scope } : {}),
});
