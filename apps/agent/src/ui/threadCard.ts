// The thread's compact card (TRUST-SPEC 5.11, "In the thread"): the title, who asks and the risk label, the What and Where
// lines and the Undo glyph, then Review. The cells are the host's (`detail.card`, TRUST-HOST.md Part 2): Mini states them, so
// this reads them and never builds its own in their place. The Agent app only shows the card and opens the review
// (`request.review`); it never decides, so nothing here offers a yes. Pure, except `fetchThreadCard`, which only reads.
import { numbersMasked } from "../core/stain-number";
import type { RiskClass } from "../core/types";

export type CardRisk = "low" | "medium" | "high";
export type CardUndoState = "undoable" | "partly" | "no" | "readonly";
/** The kit card's glyph for the action (`ApprovalKind`). */
export type ThreadKind = "read" | "change" | "send" | "pay" | "delete";

export interface ThreadCell { text: string }
export interface ThreadCard {
  title: string;
  risk: CardRisk;
  riskClass?: RiskClass;
  kind: ThreadKind;
  what: ThreadCell;
  where: ThreadCell;
  undo: ThreadCell & { state: CardUndoState };
  /** What it would write, send or run, in the host's plain words ("Amount: 450"), masked line by line. */
  preview?: string;
  /**
   * Agent IDs (Labs): who an MCP tool call signs in to its server as, from the host's `card.agentId`. Information only: the
   * thread never decides, and this changes nothing it offers. `text` is the host's sentence ("Signs in to tickets with its own
   * agent ID (agent/dev.mini.agent)"), `agent` the identity, `outside` an agent outside the server's workspace fence.
   */
  agentId?: ThreadAgentId;
}
export interface ThreadAgentId { text: string; agent: string; outside?: true }

/** The longest a cell's headline is shown (TRUST-SPEC 5.5 rule 2; the host already cuts it there). */
const CELL_MAX = 40;
const TITLE_MAX = 60;
/** The longest preview the thread shows; the review has the rest. */
const PREVIEW_MAX = 1600;
/** The longest the Agent ID sentence is shown: the host's words fit well inside it. */
const AGENT_ID_MAX = 160;
const RISKS: readonly CardRisk[] = ["low", "medium", "high"];
const UNDO_STATES: readonly CardUndoState[] = ["undoable", "partly", "no", "readonly"];
const RISK_CLASSES: readonly RiskClass[] = ["read", "write_local", "write_external", "send_publish", "destructive", "credential"];
/** A value that looks like a key or token is never shown (TRUST-SPEC 5.5 rule 7). The shell's own test, in short. */
const SECRET_RE = /\b(?:sk-[A-Za-z0-9_-]{16,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})|-----BEGIN [A-Z ]*PRIVATE KEY-----/;
export const SECRET_HIDDEN = "(looks like a secret, hidden)";

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * A cell's words as the thread shows them: a secret hidden, and (round two hundred and eighteen) a card or routing number
 * masked before the words are cut (`numbersMasked`), so a cut never leaves one whole or a part of one showing.
 */
function shown(text: string, max: number): string {
  const n = text.replace(/\s+/g, " ").trim();
  if (SECRET_RE.test(n)) return SECRET_HIDDEN;
  const t = numbersMasked(n);
  if (t.length <= max) return t;
  const half = Math.floor((max - 1) / 2);
  return `${t.slice(0, half)}…${t.slice(t.length - (max - 1 - half))}`;
}

/**
 * A cell the host stated, as the thread shows it: its headline only (the compact form drops `sub`), and "as the agent says"
 * after a cell built from the agent's own words (`source: "agent"`, TRUST-SPEC 5.2), so it never reads as Mini's.
 */
function cellOf(v: unknown, max = CELL_MAX): ThreadCell | undefined {
  if (!isRec(v) || typeof v.text !== "string" || !v.text.trim()) return undefined;
  const text = shown(v.text, max);
  return { text: v.source === "agent" ? `${text} (as the agent says)` : text };
}

/**
 * The card's Agent ID, or none: dropped unless text, server and agent are strings, as the shell's `hostCard` does, and shown
 * only as words (never a secret).
 */
export function agentIdOf(v: unknown): ThreadAgentId | undefined {
  if (!isRec(v) || typeof v.text !== "string" || typeof v.server !== "string" || typeof v.agent !== "string") return undefined;
  const text = shown(v.text, AGENT_ID_MAX), agent = shown(v.agent, CELL_MAX);
  if (!text || !agent) return undefined;
  return { text, agent, ...(v.outside === true ? { outside: true as const } : {}) };
}

/** The host's preview as the thread shows it: a secret hidden, numbers masked, and how much more there is. */
function previewOf(v: unknown): string | undefined {
  if (!isRec(v) || typeof v.text !== "string" || !v.text.trim()) return undefined;
  if (SECRET_RE.test(v.text)) return SECRET_HIDDEN;
  const text = v.text.slice(0, PREVIEW_MAX).split("\n").map(numbersMasked).join("\n");
  const more = typeof v.more === "number" && v.more > 0 ? v.more : 0;
  return more ? `${text}\n… and ${more} more ${v.kind === "list" ? "" : more === 1 ? "character" : "characters"}`.trimEnd() : text;
}

function kindOf(kind: unknown, undo: CardUndoState): ThreadKind {
  if (kind === "send" || kind === "pay" || kind === "delete") return kind;
  return undo === "readonly" ? "read" : "change";
}

/**
 * The host's card on a request (`detail.card`, `v: 1`), as the thread shows it, or none when the request carries no card of
 * that shape (a legacy request, or a host that builds none). What, Where and Undo must all be there; Cost is left to the
 * review. An Undo the host could not tell (`unknown`) stays "Can't be undone": unknown is never better than no.
 */
export function threadCardOf(request: unknown): ThreadCard | undefined {
  const detail = isRec(request) ? request.detail : undefined;
  const c = isRec(detail) ? detail.card : undefined;
  if (!isRec(c) || c.v !== 1 || typeof c.title !== "string" || !RISKS.includes(c.risk as CardRisk)) return undefined;
  // The What names the thing it is about, so it is as long as a title.
  const what = cellOf(c.what, TITLE_MAX), where = cellOf(c.where), undoCell = cellOf(c.undo);
  const u = isRec(c.undo) ? c.undo : {};
  if (!what || !where || !undoCell || !UNDO_STATES.includes(u.state as CardUndoState)) return undefined;
  const state = u.unknown === true ? "no" : (u.state as CardUndoState);
  // The request's own risk is the floor: the card never shows less (TRUST-SPEC 5.2).
  const floor = isRec(request) && RISKS.includes(request.risk as CardRisk) ? (request.risk as CardRisk) : "low";
  const risk = RISKS[Math.max(RISKS.indexOf(c.risk as CardRisk), RISKS.indexOf(floor))];
  const agentId = agentIdOf(c.agentId), preview = previewOf(c.preview);
  return {
    title: shown(c.title, TITLE_MAX) || what.text, risk, kind: kindOf(c.kind, state), what, where,
    undo: { text: u.unknown === true ? "Can't be undone" : undoCell.text, state },
    ...(RISK_CLASSES.includes(c.riskClass as RiskClass) ? { riskClass: c.riskClass as RiskClass } : {}),
    ...(agentId ? { agentId } : {}),
    ...(preview ? { preview } : {}),
  };
}

/** Anything that can read from the host as this app (`mini.request`). */
export interface HostReader { request?: (method: string, path: string) => Promise<unknown> }

/**
 * Read the request's card from the host (`GET /api/v1/requests/{id}`, which shows an app the requests its own runs raised). A
 * read only: the Agent app never decides. Resolves to none on any failure, and the card then shows what the step itself says.
 */
export async function fetchThreadCard(host: HostReader | undefined, requestId: string | undefined): Promise<ThreadCard | undefined> {
  if (!requestId || typeof host?.request !== "function") return undefined;
  try {
    return threadCardOf(await host.request("GET", `/api/v1/requests/${encodeURIComponent(requestId)}`));
  } catch {
    return undefined;
  }
}
