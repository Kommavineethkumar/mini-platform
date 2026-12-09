// The Portal's approval card (TRUST-SPEC.md 5.11, safety rule 6). Pure, no I/O.
//
// An admin sees the full card the person's Mac built (`detail.card`, its four cells), plus who asked and on which Mac, the SLA
// countdown and a redacted preview. The admin may allow this one request or not. An admin never makes a lasting line on the
// person's Mac: an organization makes lasting rules with its policies.
import type { AgentRequest } from "./types";

export type PortalOffer = "deny" | "once";
export interface PortalCell { label: "What" | "Where" | "Cost" | "Undo"; text: string; fromAgent: boolean; unknown: boolean }
export interface PortalCard {
  title: string;
  askedBy: string;
  cells: PortalCell[];
  /** Redacted: values that look like secrets are hidden. Empty when there is nothing to show. */
  preview: string;
  /** The safest first. Don't allow is never the primary button. */
  offers: PortalOffer[];
  /** Why only Don't allow is left, when the card is blocked. */
  blocked?: string;
  /** The host's line under the cells (text from other sites, for one). */
  note?: string;
}

export const PORTAL_OFFER_LABEL: Record<PortalOffer, string> = { deny: "Don't allow", once: "Allow once" };

/** The no-line rule, in the card's own words (safety rule 6). */
export function noLineSentence(who: string): string {
  return `Your answer covers this one request. It makes no lasting rule on ${who}'s Mac. To allow this every time, change a policy.`;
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
  return {
    title: text(card.title) || r.summary,
    askedBy: device ? `Asked by ${who} on ${device}` : `Asked by ${who}`,
    cells,
    preview,
    offers: blocked ? ["deny"] : ["deny", "once"],
    ...(blocked ? { blocked } : {}),
    ...(note ? { note } : {}),
  };
}
