// The Portal's approval card (TRUST-SPEC.md 5.11, safety rule 6). Pure, no I/O.
//
// An admin sees the full card the person's Mac built (`detail.card`, its four cells), plus who asked and on which Mac, the SLA
// countdown and a redacted preview. The admin may allow this one request, allow it for the rest of its task where the Mac's
// card offers that (plan row 12: "Allow for this task" or "Allow for this task, {place} only"), or not. An admin never makes a
// lasting line on the person's Mac: an organization makes lasting rules with its policies. The Mac decides again from its own
// card when it reads the answer, so the Portal can only ever narrow what the card offered.
import type { AgentRequest } from "./types";

export type PortalOffer = "deny" | "once" | "task";
export interface PortalCell { label: "What" | "Where" | "Cost" | "Undo"; text: string; fromAgent: boolean; unknown: boolean }
export interface PortalCard {
  title: string;
  askedBy: string;
  cells: PortalCell[];
  /** Redacted: values that look like secrets are hidden. Empty when there is nothing to show. */
  preview: string;
  /** The safest first. Don't allow is never the primary button. `task` only where the Mac's card offers a task yes. */
  offers: PortalOffer[];
  /** The task button's words, as the Mac's card says them ("Allow for this task, ops@acme.test only"). */
  taskLabel?: string;
  /** Why only Don't allow is left, when the card is blocked. */
  blocked?: string;
  /** The host's line under the cells (text from other sites, for one). */
  note?: string;
  /**
   * Agent IDs (Labs): who the MCP tool call signs in to its server as, from the Mac's `card.agentId`: the host's sentence, the
   * agent, and `outside` for an agent outside the server's workspace fence. Information only: it never changes the offers.
   */
  agentId?: PortalAgentId;
}
export interface PortalAgentId { text: string; agent: string; outside?: true }

export const PORTAL_OFFER_LABEL: Record<PortalOffer, string> = { deny: "Don't allow", once: "Allow once", task: "Allow for this task" };

/** What each button sends to `POST /agent-requests/{id}/decide`. */
export const PORTAL_DECISION: Record<PortalOffer, "deny" | "allow" | "allow_task"> = { deny: "deny", once: "allow", task: "allow_task" };

/** The no-line rule, in the card's own words (safety rule 6). With a task offer it also says how far that yes reaches. */
export function noLineSentence(who: string, task = false): string {
  const covers = task ? "Your answer covers this one request, or the rest of this task if you allow it for the task." : "Your answer covers this one request.";
  return `${covers} It makes no lasting rule on ${who}'s Mac. To allow this every time, change a policy.`;
}

/** What an allowed request covered, as the Portal keeps it (`allowedFor`): `task`, or `once` (also for a request decided before). */
export function allowedFor(r: AgentRequest): "once" | "task" {
  return r.allowedFor === "task" ? "task" : "once";
}

/** A decided request's words: "Allowed for this task", "Allowed once", "Not allowed" or "Expired". */
export function decidedWords(r: AgentRequest): string {
  if (r.status === "allowed") return allowedFor(r) === "task" ? "Allowed for this task" : "Allowed once";
  if (r.status === "denied") return "Not allowed";
  if (r.status === "expired") return "Expired";
  return "Waiting";
}

/**
 * The Mac card's task offer ("Allow for this task", or bound: "Allow for this task, {place} only"), or undefined when it
 * offers none: no task offer, a blocked card, or a card flagged for text from other sites or a likely injection.
 */
function taskOffer(card: Record<string, unknown>): { label: string } | undefined {
  if (text(card.blocked)) return undefined;
  const flags = Array.isArray(card.flags) ? card.flags : [];
  if (flags.some((f) => f === "injection" || f === "stained")) return undefined;
  const offers = Array.isArray(card.offers) ? card.offers : [];
  const o = offers.find((x) => isRecord(x) && x.id === "task");
  if (!isRecord(o)) return undefined;
  const label = text(o.label);
  return { label: label.startsWith("Allow for this task") ? label : PORTAL_OFFER_LABEL.task };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

const SECRET_KEY = /pass(word)?|secret|token|api[_-]?key|private[_-]?key|credential|auth/i;
const SECRET_VALUE = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./,
  /\b(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S+/i,
];

/** Does this text look like a secret? Then it is never shown (safety rule 12). */
export const looksLikeSecret = (s: string): boolean => SECRET_VALUE.some((re) => re.test(s));

/** `value` as indented JSON with every secret-looking value, or value under a secret-sounding key, hidden. */
export function redactedJson(value: unknown): string {
  const walk = (v: unknown, key?: string): unknown => {
    if (typeof v === "string") return (key && SECRET_KEY.test(key)) || looksLikeSecret(v) ? "[hidden]" : v;
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (isRecord(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    return v;
  };
  if (value === undefined || value === null || (isRecord(value) && !Object.keys(value).length)) return "";
  return JSON.stringify(walk(value), null, 2);
}

/**
 * The Mac card's Agent ID, or none: dropped unless text, server and agent are strings (as the shell's `hostCard` does), and
 * never shown when it looks like a secret.
 */
export function agentIdOf(v: unknown): PortalAgentId | undefined {
  if (!isRecord(v) || typeof v.text !== "string" || typeof v.server !== "string" || typeof v.agent !== "string") return undefined;
  const t = v.text.replace(/\s+/g, " ").trim().slice(0, 200), agent = v.agent.trim().slice(0, 80);
  if (!t || !agent || looksLikeSecret(t) || looksLikeSecret(agent)) return undefined;
  return { text: t, agent, ...(v.outside === true ? { outside: true as const } : {}) };
}

/** For the requester, show only the original card's known Where text; never the legacy/raw payload. */
export function storedApprovalDestination(detail: unknown): { text: string; fromAgent: boolean } | undefined {
  if (!isRecord(detail) || !isRecord(detail.card) || detail.card.v !== 1 || !isRecord(detail.card.where)) return undefined;
  const where = detail.card.where;
  if ((where.unknown !== undefined && where.unknown !== false) || (where.source !== "mini" && where.source !== "agent")) return undefined;
  const shown = text(where.text);
  if (!shown || shown.length > 240 || looksLikeSecret(shown)) return undefined;
  return { text: shown, fromAgent: where.source === "agent" };
}

function cell(label: PortalCell["label"], c: unknown, fallback: string): PortalCell {
  const t = isRecord(c) ? text(c.text) : "";
  const unknown = !t || (isRecord(c) && c.unknown === true);
  if (label === "Undo" && unknown) return { label, text: "Can't be undone", fromAgent: false, unknown: true };
  return { label, text: t || fallback, fromAgent: isRecord(c) && c.source === "agent", unknown };
}

/**
 * The card for an agent request routed to admins. With a host card its cells are used as they are; without one (an older
 * Mini) the summary is What, the place is Where when the request names one, and the rest is not known, Undo pessimistic.
 */
export function portalCard(r: AgentRequest, who: string): PortalCard {
  const d = isRecord(r.detail) ? r.detail : {};
  const card = isRecord(d.card) ? d.card : {};
  const device = text(d.device);
  const where = text(d.where);
  const cells = [
    cell("What", card.what, r.summary),
    cell("Where", card.where, where || "Not known"),
    cell("Cost", card.cost, "Not known"),
    cell("Undo", card.undo, "Can't be undone"),
  ];
  const cardPreview = isRecord(card.preview) ? text(card.preview.text) : "";
  const preview = cardPreview ? (looksLikeSecret(cardPreview) ? "[hidden]" : cardPreview) : redactedJson(d.input);
  const blocked = text(card.blocked) || undefined;
  const note = text(card.note) || undefined;
  const task = blocked ? undefined : taskOffer(card);
  const agentId = agentIdOf(card.agentId);
  return {
    title: text(card.title) || r.summary,
    askedBy: device ? `Asked by ${who} on ${device}` : `Asked by ${who}`,
    cells,
    preview,
    offers: blocked ? ["deny"] : task ? ["deny", "task", "once"] : ["deny", "once"],
    ...(task ? { taskLabel: task.label } : {}),
    ...(blocked ? { blocked } : {}),
    ...(note ? { note } : {}),
    ...(agentId ? { agentId } : {}),
  };
}
