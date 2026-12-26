// What fills a chat's memory (the model's context), in the parts a person can act on: the split by kind, the pieces that take
// the most room, and making room by shortening old results. Works on the chat Mini already keeps: nothing is read from
// anywhere else, no model is called and nothing leaves this computer. Sizes are the Agent's own estimate (`estimateTokens`).
import { contextBreakdown, contextUse, estimateTokens } from "./compact";
import type { ContentBlock, ContextBreakdown, Conversation, ModelMessage } from "./types";

type ToolResult = Extract<ContentBlock, { type: "tool_result" }>;

/** The newest messages are never shortened: the work under way is still using them (as in `shrinkToolResults`). */
export const KEEP_NEWEST = 4;
/** A result shortened to make room keeps this much of its start. */
const KEPT_CHARS = 600;
/** Shortening something smaller than this saves nothing worth a press. */
export const MIN_PIECE_TOKENS = 500;

export interface Piece {
  /** The tool call it answers. */
  id: string;
  /** The tool's name as the model called it (`notes__list__v1`), when the call is still in the chat. */
  tool?: string;
  /** What the call was given, for a name a person knows it by (a site, a file). */
  input?: unknown;
  tokens: number;
  /** It is old enough to be shortened. */
  old: boolean;
  picture: boolean;
  /** Its content, to tell copies of the same result apart from different ones. */
  text: string;
}

const textOf = (b: ToolResult): string => (typeof b.content === "string" ? b.content : b.content.flatMap((x) => (x.type === "text" ? [x.text] : [])).join("\n"));
const hasPicture = (b: ToolResult): boolean => typeof b.content !== "string" && b.content.some((x) => x.type === "image");
const tokensOf = (b: ContentBlock): number => estimateTokens([{ role: "user", content: [b] }]);

/** Every tool result still in the chat's memory, in order. */
export function piecesOf(history: readonly ModelMessage[]): Piece[] {
  const calls = new Map<string, { name: string; input: unknown }>();
  const out: Piece[] = [];
  history.forEach((m, i) => {
    if (typeof m.content === "string") return;
    for (const b of m.content) {
      if (b.type === "tool_use") calls.set(b.id, { name: b.name, input: b.input });
      else if (b.type === "tool_result") {
        const call = calls.get(b.toolUseId);
        out.push({ id: b.toolUseId, ...(call ? { tool: call.name, input: call.input } : {}), tokens: tokensOf(b), old: i < history.length - KEEP_NEWEST, picture: hasPicture(b), text: textOf(b) });
      }
    }
  });
  return out;
}

/** The results that take the most room, largest first. */
export function biggestPieces(history: readonly ModelMessage[], limit = 5): Piece[] {
  return piecesOf(history).filter((p) => p.tokens >= MIN_PIECE_TOKENS).sort((a, b) => b.tokens - a.tokens).slice(0, limit);
}

/** The text a shortened result keeps: its start, closed again if it was marked as words from outside, and why it stops. */
function shortened(text: string): string {
  const head = text.slice(0, KEPT_CHARS);
  const open = /<untrusted\b/i.test(head) && !/<\/untrusted>/i.test(head) ? "\n</untrusted>" : "";
  return `${head}${open}\n…[${text.length - head.length} characters left out by the person to make room. If you need them, read it again.]`;
}

/**
 * Shorten the named results where they stand, leaving the newest messages and every call's pairing alone. Changes `history`
 * and answers with about how many tokens that took off; 0 when there was nothing to shorten.
 */
export function shortenResults(history: ModelMessage[], ids: ReadonlySet<string>): number {
  let saved = 0;
  for (let i = 0; i < history.length - KEEP_NEWEST; i++) {
    const m = history[i];
    if (typeof m.content === "string") continue;
    for (const b of m.content) {
      if (b.type !== "tool_result" || !ids.has(b.toolUseId)) continue;
      const before = tokensOf(b);
      if (before < MIN_PIECE_TOKENS) continue;
      const text = textOf(b), picture = hasPicture(b);
      b.content = text.length > KEPT_CHARS ? shortened(text) : `${text}${picture ? "\n[A picture was left out by the person to make room.]" : ""}`.trim();
      saved += Math.max(0, before - tokensOf(b));
    }
  }
  return saved;
}

/** Shorten results in a chat and bring its meter with it. The caller saves. */
export function makeRoom(conv: Conversation, ids: ReadonlySet<string>, now: number): number {
  const was = conv.context;
  const base = was?.used ?? estimateTokens(conv.history);
  const saved = shortenResults(conv.history, ids);
  if (!saved) return 0;
  const { history, toolResults } = contextBreakdown({ history: conv.history });
  conv.context = {
    ...was,
    ...contextUse(Math.max(estimateTokens(conv.history), base - saved), { window: was?.window, estimated: true, at: now }),
    ...(was?.breakdown ? { breakdown: { ...was.breakdown, history, toolResults } } : {}),
  };
  return saved;
}

/** The split the last run worked out, or what the chat itself shows before there is one. */
export function fillOf(conv: Pick<Conversation, "context" | "history">): ContextBreakdown {
  return conv.context?.breakdown ?? contextBreakdown({ history: conv.history });
}
