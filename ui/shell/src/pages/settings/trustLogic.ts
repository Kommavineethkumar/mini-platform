// The Trust ledger (TRUST-SPEC.md 6): every lasting yes as one sentence with a place, a source and an end. Pure, unit tested.
//
// The lines come from the host's read model (GET /api/v1/trust, TRUST-HOST.md), which keeps struck lines for 30 days and
// restores them under the same id. An older host without it (404) gets the PR 7 ledger: lines built from the rules it keeps
// (GET /api/v1/rules), with a struck line kept on this Mac for 30 days so it can be made again.
import type { ActionKind, TrustLine as HostTrustLine, Risk, Rule, TrustLineDraft, TrustRevokeBody } from "@mini/types";
import { KIND_TITLE, displayedRisk, lineFromHost, lineFromRule, riskForKind, type TrustLine } from "../../state/trustModel";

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
  if (isHarnessLine(l)) return "Ends with the conversation";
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
  // A harness line ends with its conversation: it has no date, and that is not a missing end.
  if (isHarnessLine(l)) return "active";
  if (l.expiresAt === null && !l.locked) return "never";
  return l.status;
}

/** A line with no end that the person should look at: a legacy yes, or one whose end Mini can't read (older host). */
export const showsNoEnd = (l: TrustLine): boolean =>
  l.decision === "allow" && l.expiresAt === null && !l.locked && l.status !== "revoked" && l.endsWith !== "task" && !isHarnessLine(l);

/**
 * A harness line (TRUST-HOST.md Part 3): an agent's "Allow for this conversation", kept until its process ends. Striking it ends
 * the agent, after this turn or now, and it can't be restored.
 */
export const isHarnessLine = (l: Pick<TrustLine, "source" | "revocable" | "endsWith">): boolean =>
  l.source === "harness" || l.revocable === "end-session" || l.endsWith === "session";

/** The two ways to strike a harness line, the default first (TRUST-HOST.md Part 3). */
export const HARNESS_ENDS: readonly { when: TrustRevokeBody["when"]; label: string }[] = [
  { when: "after_turn", label: "End after this turn" },
  { when: "now", label: "End now" },
];

/** The static row for Pi (TRUST-SPEC.md 6.11 "Harness only"): Pi is started without tools, so it never asks. */
export const PI_ROW = "Pi runs without tools. Nothing to allow.";

/** The plain words for a refused restore; `undefined` for any other error (the usual message is shown). */
export function restoreRefusal(e: unknown): string | undefined {
  const d = (e as { detail?: unknown } | null)?.detail;
  const reason = d && typeof d === "object" ? (d as { reason?: unknown }).reason : undefined;
  if (reason === "expired_while_struck") return "This yes reached its end while it was struck, so it can't come back. The agent will ask next time, and you can allow it again then.";
  if (reason === "harness_cannot_restore") return "This agent was ended, so its yes can't come back. It will ask again.";
  return undefined;
}

/** What a strike announces (spec 6.11): the sentence and what happens next. A harness line says when the agent ends. */
export const struckMessage = (l: TrustLine, when?: TrustRevokeBody["when"]): string => {
  if (!isHarnessLine(l)) return `Struck: ${l.sentence}. It will ask next time.`;
  const name = l.who.name.charAt(0).toUpperCase() + l.who.name.slice(1);
  return when === "now"
    ? `Struck: ${l.sentence}. Mini ended ${l.who.name}. ${name} will ask again.`
    : `Struck: ${l.sentence}. Mini ends ${l.who.name} after this turn. ${name} will ask again.`;
};

/** The rule to create again on Restore: the same pattern, place, who and decision. */
export const restoreBody = (r: Rule): Omit<Rule, "id" | "createdAt" | "source"> => ({
  actorKind: r.actorKind, actionPattern: r.actionPattern, where: r.where || "*", decision: r.decision, ...(r.scope ? { scope: r.scope } : {}),
});

// ---------------------------------------------------------------- Add a line (spec 6.8, TRUST-HOST.md Part 2)
//
// The only way to make a high-risk line, a capped pay line or a low-risk line with no end. Every field is typed out, the host
// builds the sentence (`POST /api/v1/trust/lines/preview`), and the person types it back before the line is made.

/** The kinds whose action must be one exact id (no `*`) and whose place is required (spec 9 rule 2). */
export const EXACT_KINDS: readonly ActionKind[] = ["send", "pay", "delete", "share", "install"];
/** The kinds the sheet offers, in the order of the matrix. */
export const LINE_KINDS: readonly ActionKind[] = ["send", "pay", "delete", "edit", "run", "site", "share", "install", "guest", "credential", "other"];
export const LINE_KIND_OPTIONS = LINE_KINDS.map((k) => ({ value: k, label: KIND_TITLE[k] }));

export type LineEnd = number | "never";
export interface LineForm {
  who: "agent" | "external";
  action: string;
  where: string;
  kind: ActionKind;
  /** The person's own reading; the line's risk is the higher of it and the kind's floor. */
  risk: Risk;
  /** Days, or "never" (low risk only). Unset: the risk's default end. */
  end?: LineEnd;
  amount: string;
  currency: string;
}

export const emptyLineForm = (): LineForm => ({ who: "agent", action: "", where: "", kind: "edit", risk: "medium", amount: "", currency: "" });

/** The line's risk: never below the kind's floor (pay and saved logins are high; a send is never low). */
export const lineRisk = (kind: ActionKind, risk: Risk): Risk => riskForKind(kind, displayedRisk(kind, risk));

/** The ends the person may pick at a risk (TRUST-HOST.md Part 2): high 1, 7 or 30 days (7 by default); medium up to 30; low up to 90, or never. */
export function lineEnds(risk: Risk): { choices: LineEnd[]; defaultEnd: LineEnd } {
  if (risk === "high") return { choices: [1, 7, 30], defaultEnd: 7 };
  if (risk === "medium") return { choices: [1, 7, 30], defaultEnd: 30 };
  return { choices: [1, 7, 30, 90, "never"], defaultEnd: 90 };
}

/** The end to use: the one the person picked when the risk allows it, otherwise the risk's default. */
export function lineEnd(f: LineForm): LineEnd {
  const { choices, defaultEnd } = lineEnds(lineRisk(f.kind, f.risk));
  return f.end !== undefined && choices.includes(f.end) ? f.end : defaultEnd;
}

export const endLabel = (e: LineEnd): string => (e === "never" ? "Never" : `${e} ${e === 1 ? "day" : "days"}`);

const needsPlace = (f: LineForm) => EXACT_KINDS.includes(f.kind) || lineRisk(f.kind, f.risk) === "high";

/** What still stops the line, in plain words, field by field. Empty when the draft can be previewed. */
export function lineProblems(f: LineForm): Partial<Record<"action" | "where" | "amount" | "currency", string>> {
  const out: Partial<Record<"action" | "where" | "amount" | "currency", string>> = {};
  const action = f.action.trim();
  if (!action) out.action = "Name the action, like mail.send.v1.";
  else if (/\s/.test(action)) out.action = "An action id has no spaces.";
  else if (EXACT_KINDS.includes(f.kind) && action.includes("*")) out.action = `${KIND_TITLE[f.kind]} needs one exact action, with no *.`;
  const where = f.where.trim();
  if (needsPlace(f) && (!where || where === "*")) out.where = "Name the place it covers: a site, a folder or an address.";
  else if (where.includes("*") && where !== "*") out.where = "Name one place, with no *.";
  if (f.kind === "pay") {
    const n = Number(f.amount.trim());
    if (!f.amount.trim() || !Number.isFinite(n) || n <= 0) out.amount = "Set the most it may pay each time.";
    if (!/^[A-Za-z]{3}$/.test(f.currency.trim())) out.currency = "Use a three-letter currency code, like GBP.";
  }
  return out;
}

/** The draft the host previews and makes, or `undefined` while something is missing. */
export function lineDraft(f: LineForm): TrustLineDraft | undefined {
  if (Object.keys(lineProblems(f)).length) return undefined;
  const risk = lineRisk(f.kind, f.risk);
  const end = lineEnd(f);
  const where = f.where.trim() || "*";
  return {
    who: f.who, action: f.action.trim(), where, kind: f.kind, risk,
    ...(end === "never" ? { never: true } : { expiresInMs: end * DAY }),
    ...(f.kind === "pay" ? { amountMax: { value: Number(f.amount.trim()), currency: f.currency.trim().toUpperCase() } } : {}),
  };
}

/** Whether what the person typed is the sentence, exactly (only spaces at the ends are forgiven). */
export const typedBack = (typed: string, sentence: string | undefined): boolean => !!sentence && typed.trim() === sentence;

/**
 * A refused line in plain words (TRUST-HOST.md Part 2). `confirm_mismatch` is the one reason the contract names; for any other
 * refusal the host's own message is used, which is written in plain words.
 */
export function lineRefusal(e: unknown): string | undefined {
  const d = (e as { detail?: unknown } | null)?.detail;
  const reason = d && typeof d === "object" ? (d as { reason?: unknown }).reason : undefined;
  if (reason === "confirm_mismatch") {
    return mismatchSentence(e)
      ? "Mini's sentence for this line is now the one shown. Type it again exactly as it reads."
      : "The sentence you typed is not the one shown. Type it again exactly as it reads.";
  }
  return undefined;
}

/**
 * The host's own sentence on a `confirm_mismatch` refusal (`detail.sentence`, TRUST-HOST.md Part 2), so the sheet can show it
 * and the person can type it again. `undefined` for any other error or a host that did not send one.
 */
export function mismatchSentence(e: unknown): string | undefined {
  const d = (e as { detail?: unknown } | null)?.detail;
  if (!d || typeof d !== "object") return undefined;
  const { reason, sentence } = d as { reason?: unknown; sentence?: unknown };
  return reason === "confirm_mismatch" && typeof sentence === "string" && sentence.trim() ? sentence.trim() : undefined;
}
