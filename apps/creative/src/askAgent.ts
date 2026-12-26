// "Ask the Agent about this" (WhatNext.tsx, PickedBar.tsx): hands a session's recap, the picked cards, or one card to
// the Agent as an `ask.agent` intent (CONTRACT § 3.8). Nothing is sent in chat until the person presses Send there,
// and Creative works without the Agent installed: a missing Agent says so in plain words and leaves the session alone.
//
// Private state stays here: nobody's name, no id of a person and never who voted; while the votes are hidden, no count
// and no order made from them leaves Creative.
import type { IntentDataMap, IntentResult } from "@mini/types";
import { cut } from "./handoff";
import { isLabel, LABEL_TEXT, LIMITS, oneLine, veil, type Board, type CardView } from "./model";
import type { SessionRef } from "./nextJobs";
import { outlineText, type Says } from "./recapOrder";

export const ASK_AGENT_LIMITS = { text: 16_000, title: 120 } as const;

export interface AskAgentRequest {
  intent: "ask.agent";
  data: IntentDataMap["ask.agent"];
}

export interface AskAgentHost {
  send(req: AskAgentRequest): Promise<IntentResult>;
}

export type AskAgentOutcome =
  | { ok: true; handler: string | null }
  | { ok: false; cancelled?: boolean; message: string };

export const AGENT_NOT_INSTALLED = "Agent is not installed here. Install it from the Library, then try again.";

const name = (s: SessionRef) => cut(oneLine(s.title, LIMITS.title) || "Session", ASK_AGENT_LIMITS.title);
const back = (s: SessionRef, card?: string) => ({
  view: "main",
  params: card ? { session: s.session, card } : { session: s.session },
});
const words = (c: CardView, max: number = LIMITS.text) => cut(c.card.text.replace(/\s+/g, " ").trim(), max);
const stripNames = (says: Says): Says =>
  says.tasks
    ? {
        ...says,
        tasks: (card) => {
          const mark = says.tasks?.(card);
          return mark && { done: mark.done, column: mark.column };
        },
      }
    : says;

/**
 * Ask the Agent about the whole session: attaches the recap as clean Markdown (respecting veiled votes and stripping
 * people's names) and prefills a plain starter question that waits for the person to edit or send.
 */
export function sessionAskAgent(s: SessionRef, board: Board, veiled: boolean, day: string, says: Says = {}): AskAgentRequest {
  const title = name(s);
  const body = cut(outlineText(s.kind, veiled ? veil(board) : board, veiled, day, stripNames(says)), ASK_AGENT_LIMITS.text);
  return {
    intent: "ask.agent",
    data: {
      prompt: `Help me work through the session "${title}".`,
      attachments: [{ kind: "text", title, text: body }],
      back: back(s),
    },
  };
}

/**
 * Ask the Agent about the selected cards on the board: attaches only those cards (in board order, with lane headings
 * when from several lanes, never leaking authors or votes). Null when no selected card has words.
 */
export function pickedAskAgent(s: SessionRef, board: Board, ids: ReadonlySet<string>, veiled: boolean): AskAgentRequest | null {
  const safe = veiled ? veil(board) : board;
  const lanes = safe.lanes
    .map(({ lane, cards }) => ({ lane, cards: cards.filter((c) => ids.has(c.id) && c.card.text.trim() !== "") }))
    .filter((l) => l.cards.length > 0);
  const [first, second] = lanes;
  if (!first) return null;
  const list = (cards: readonly CardView[]) =>
    cards.map((c) => `- ${isLabel(c.card.label) ? `${LABEL_TEXT[c.card.label]}: ` : ""}${words(c)}`).join("\n");
  const text = cut(
    second ? lanes.map((l) => `## ${l.lane.title}\n\n${list(l.cards)}`).join("\n\n") : list(first.cards),
    ASK_AGENT_LIMITS.text,
  );
  const title = second ? name(s) : cut(`${name(s)} · ${first.lane.title}`, ASK_AGENT_LIMITS.title);
  const count = lanes.reduce((n, l) => n + l.cards.length, 0);
  return {
    intent: "ask.agent",
    data: {
      prompt: count === 1 ? `Help me think through this card from "${name(s)}".` : `Help me think through these ${count} cards from "${name(s)}".`,
      attachments: [{ kind: "text", title, text }],
      back: back(s),
    },
  };
}

/** Ask the Agent about one card (including its notes and checklist, never who wrote or voted for it). */
export function cardAskAgent(s: SessionRef, lane: string, c: CardView, more = ""): AskAgentRequest | null {
  const body = c.card.text.trim();
  if (!body) return null;
  const label = isLabel(c.card.label) ? `${LABEL_TEXT[c.card.label]}: ` : "";
  const text = cut(`${label}${body}${more ? `\n\n${more}` : ""}`, ASK_AGENT_LIMITS.text);
  const title = cut(`${name(s)} · ${lane}`, ASK_AGENT_LIMITS.title);
  return {
    intent: "ask.agent",
    data: {
      prompt: `Help me think through this card from "${name(s)}".`,
      attachments: [{ kind: "text", title, text }],
      back: back(s, c.id),
    },
  };
}

/** Send an `ask.agent` intent and turn missing/failed outcomes into plain words without throwing. */
export async function sendAskAgent(req: AskAgentRequest | null, host: AskAgentHost): Promise<AskAgentOutcome> {
  if (!req) return { ok: false, cancelled: true, message: "" };
  try {
    const r = await host.send(req);
    if (r.ok) return { ok: true, handler: r.handler };
    if (r.status === "cancelled") return { ok: false, cancelled: true, message: "" };
    if (r.status === "none") return { ok: false, message: AGENT_NOT_INSTALLED };
    return { ok: false, message: r.error?.message || "Agent could not be opened." };
  } catch (e) {
    return { ok: false, message: `Agent could not be opened: ${e instanceof Error ? e.message : String(e)}` };
  }
}
