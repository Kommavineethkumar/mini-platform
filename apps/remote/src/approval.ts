// Trust on the phone (TRUST-SPEC.md 5.11, safety rules 6, 7 and 11). Pure, no I/O.
//
// The phone shows the approval card stacked, 2 x 2, with the host's own cells (`detail.card`) where the request carries them.
// It offers Don't allow and Allow once and nothing that lasts (S7): the host refuses a task or lasting yes from a phone. Allow
// once asks for Face ID or a fingerprint first; Don't allow never does. With details off, the phone says only that something
// needs you, and the one button is Review.
import type { RemoteCardCell, RemotePendingRequest, RemoteRequestDecision } from "./protocol";

export type PhoneOffer = "deny" | "once" | "review";
export interface PhoneCell { label: "What" | "Where" | "Cost" | "Undo"; text: string; fromAgent: boolean; unknown: boolean }
export interface PhoneForm {
  /** `stacked`: the four cells, 2 x 2. `lock`: details off, only that something needs you. */
  form: "stacked" | "lock";
  title: string;
  cells: PhoneCell[];
  /** In tab order, the safest first. */
  offers: PhoneOffer[];
  /** A line under the cells: why only Don't allow is left, or the host's note. */
  note?: string;
  /**
   * Agent IDs (Labs): the host's sentence on who an MCP tool call signs in as ("Signs in to tickets with its own agent ID
   * (agent/dev.mini.agent)"), the agent, and `outside` for an agent outside the server's workspace fence. Information only:
   * it never changes the offers. Never on the lock form.
   */
  agentId?: PhoneAgentId;
  /**
   * Labs Stain: the host's "Carries a value from shop.example" (`stainHint` on the request), so the person knows before they
   * answer. Information only: it never changes the offers. Never on the lock form.
   */
  stain?: string;
}
export interface PhoneAgentId { text: string; agent: string; outside?: true }

/** What the lock screen says when details are off. */
export const LOCK_TITLE = "Something needs you in Mini";
/** The words for each offer, as on every other surface. */
export const OFFER_LABEL: Record<PhoneOffer, string> = { deny: "Don't allow", once: "Allow once", review: "Review" };

const NOT_KNOWN = "Not known";
const CANT_UNDO = "Can't be undone";

function cell(label: PhoneCell["label"], c: RemoteCardCell | undefined, fallback: string): PhoneCell {
  const text = typeof c?.text === "string" ? c.text.trim() : "";
  const unknown = !text || c?.unknown === true;
  // Unknown is pessimistic: an unknown Undo is "Can't be undone" (safety rule 9).
  if (label === "Undo" && unknown) return { label, text: CANT_UNDO, fromAgent: false, unknown: true };
  return { label, text: text || fallback, fromAgent: c?.source === "agent", unknown };
}

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The card's Agent ID, or none: dropped unless text, server and agent are strings (as the shell's `hostCard` does). */
export function agentIdOf(v: unknown): PhoneAgentId | undefined {
  if (!isRec(v) || typeof v.text !== "string" || typeof v.server !== "string" || typeof v.agent !== "string") return undefined;
  const text = v.text.replace(/\s+/g, " ").trim().slice(0, 200), agent = v.agent.trim().slice(0, 80);
  if (!text || !agent) return undefined;
  return { text, agent, ...(v.outside === true ? { outside: true as const } : {}) };
}

/** The longest Stain hint the phone shows (the host's is shorter; this only bounds what arrives). */
export const STAIN_HINT_MAX = 120;

/** The request's Stain hint as the host sent it, on one line, or none. */
export function stainHintOf(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.replace(/\s+/g, " ").trim();
  return t ? [...t].slice(0, STAIN_HINT_MAX).join("") : undefined;
}

/**
 * What a request is called. When an app asks, a card title that only repeats the action's says who wants what instead, in the
 * host's words ("Board wants to add an event (Schedule)"), as Mini's own card does; one the host worded itself stays.
 */
function titleOf(req: RemotePendingRequest): string {
  const title = typeof req.card?.title === "string" ? req.card.title.trim() : "";
  return !title || (req.actor.kind === "app" && req.kind === "action" && title === req.card?.what?.text) ? req.summary : title;
}

/**
 * The phone's form of a pending action request. `details: false` is the lock screen with details off. A request without a
 * host card still gets four cells: its summary as What, and the rest not known (Undo as can't be undone).
 */
export function phoneForm(req: RemotePendingRequest, opts: { details?: boolean } = {}): PhoneForm {
  if (opts.details === false) return { form: "lock", title: LOCK_TITLE, cells: [], offers: ["review"] };
  const card = req.card;
  const title = titleOf(req);
  const cells = [
    cell("What", card?.what, req.summary),
    cell("Where", card?.where, NOT_KNOWN),
    cell("Cost", card?.cost, NOT_KNOWN),
    cell("Undo", card?.undo, CANT_UNDO),
  ];
  const agent = agentIdOf(card?.agentId);
  const stain = stainHintOf(req.stainHint);
  const info = { ...(agent ? { agentId: agent } : {}), ...(stain ? { stain } : {}) };
  const blocked = typeof card?.blocked === "string" && card.blocked.trim() ? card.blocked.trim() : undefined;
  if (blocked) return { form: "stacked", title, cells, offers: ["deny"], note: blocked, ...info };
  const note = typeof card?.note === "string" && card.note.trim() ? card.note.trim() : undefined;
  return { form: "stacked", title, cells, offers: ["deny", "once"], ...(note ? { note } : {}), ...info };
}

/** Decisions a phone may send: Allow once, Don't allow and an answer to a question. Never a task or lasting yes. */
export const PHONE_DECISIONS: readonly RemoteRequestDecision[] = ["allow_once", "deny", "answer"];

/** Does this decision need Face ID or a fingerprint first? Only a yes; Don't allow and an answer never do (safety rule 11). */
export const needsPresence = (decision: RemoteRequestDecision): boolean => decision !== "deny" && decision !== "answer";

/** The reason the phone gives when it asks for Face ID or a fingerprint. */
export const presenceReason = (req: RemotePendingRequest): string => `Allow once: ${titleOf(req).trim()}`;
