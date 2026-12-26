// The last thing a bot wrote, on one line, as a list shows it: the Bots page's cards and the row of a bot in the chat list. Pure.
import type { Conversation } from "./types";

/** The longest a row of the chat list keeps of it: two short lines at the widest list. */
export const ROW_SAID_MAX = 90;

/** An answer's words without the marks they are written with: no fences, headings, bullets, emphasis or link addresses. */
const inWords = (text: string): string =>
  text
    .replace(/```[^\n]*\n?/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * The last thing the bot wrote, on one line and cut to `max`. Only its own words: what the person typed and what a trigger
 * sent it are not the bot speaking, and neither are its tool calls or its reasoning. Empty when it has said nothing.
 */
export function lastSaid(conv: Pick<Conversation, "history">, max: number): string {
  const history = conv.history ?? [];
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m?.role !== "assistant") continue;
    const wrote = typeof m.content === "string" ? m.content : m.content.map((b) => (b.type === "text" ? b.text : "")).join("\n");
    const text = inWords(wrote.trim().slice(0, max * 20));
    if (text) return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
  }
  return "";
}
