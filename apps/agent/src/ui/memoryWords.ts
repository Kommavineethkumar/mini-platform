// The words for a chat's memory (what the model is given again with each message) and for the ways to save in it. Pure.
import type { Piece } from "../core/context-fill";
import type { Waste, WasteReport } from "../core/session-waste";
import type { ContextBreakdown, Run, Step } from "../core/types";
import { kTokens } from "./common";
import { shownMasked } from "./numbersShown";

export type FillPart = keyof ContextBreakdown;
/** Every part in the order it is drawn, with the words a person would use. The exact names stay in the docs. */
export const FILL_PARTS: readonly { part: FillPart; label: string }[] = [
  { part: "history", label: "Your conversation" },
  { part: "toolResults", label: "What tools brought back" },
  { part: "tools", label: "Tools it can use" },
  { part: "system", label: "Mini's instructions" },
  { part: "memory", label: "Saved notes" },
  { part: "pinned", label: "Pinned" },
];

export interface FillRow { part: FillPart; label: string; tokens: number; pct: number }

/** The parts that hold something, with each one's share of the whole. Shares are whole numbers that add up to 100. */
export function fillRows(b: ContextBreakdown): FillRow[] {
  const all = FILL_PARTS.map((p) => ({ ...p, tokens: Math.max(0, b[p.part] ?? 0) })).filter((r) => r.tokens > 0);
  const sum = all.reduce((n, r) => n + r.tokens, 0);
  if (!sum) return [];
  const rows = all.map((r) => ({ ...r, pct: Math.floor((r.tokens / sum) * 100) }));
  // What rounding down left goes to the parts that lost the most by it.
  let left = 100 - rows.reduce((n, r) => n + r.pct, 0);
  for (const r of [...rows].sort((x, y) => (y.tokens / sum) * 100 - y.pct - ((x.tokens / sum) * 100 - x.pct))) {
    if (left-- <= 0) break;
    r.pct++;
  }
  return rows;
}

export const shareWords = (pct: number): string => (pct < 1 ? "under 1%" : `${pct}%`);

export type Room = "plenty" | "filling" | "near";
export const roomOf = (ratio: number, near: boolean): Room => (near ? "near" : ratio >= 0.5 ? "filling" : "plenty");
/** What to make of it, and what happens by itself. */
export function roomWords(room: Room, auto: boolean): string {
  if (room === "plenty") return "Plenty of room left.";
  if (room === "filling") return "Filling up. Long chats cost more with each message.";
  return auto ? "Nearly full. Mini sums up older messages when you send." : "Nearly full. Summarise older messages to make room.";
}

/** A result by the name its step has in the chat ("Read page · example.com"), else by the tool's own name. */
export function pieceName(p: Pick<Piece, "id" | "tool">, steps: ReadonlyMap<string, Step>): string {
  const title = steps.get(p.id)?.title;
  if (title) return shownMasked(title);
  const plain = (p.tool ?? "").replace(/__v\d+$/, "").replace(/^[a-z]+_/, "").replace(/[_-]+/g, " ").trim();
  return plain ? plain.charAt(0).toUpperCase() + plain.slice(1) : "A result";
}

/** The steps of these runs by the call they answered. */
export function stepsByCall(runs: readonly Run[]): Map<string, Step> {
  return new Map(runs.flatMap((r) => r.steps.flatMap((s) => (s.toolUseId ? [[s.toolUseId, s] as const] : []))));
}

export interface WayWords { title: string; why: string; action?: string; size: string }
const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const pct = (x: number) => (x < 0.01 ? "under 1%" : `${Math.round(x * 100)}%`);

function sizeWords(w: Waste): string {
  const share = w.kind === "thinking" ? `${pct(w.share)} of what it wrote` : `${pct(w.share)} of ${w.of === "memory" ? "its memory" : "what this chat used"}`;
  const money = w.usd !== undefined && w.usd >= 0.01 ? `about $${w.usd.toFixed(2)}` : "";
  return [`${w.basis === "estimated" ? "About " : ""}${kTokens(w.tokens)} tokens`, share, money, w.basis === "estimated" ? "estimated" : ""].filter(Boolean).join(" · ");
}

/** One finding in plain words: what happened, why it matters, and what the button does. */
export function wayWords(w: Waste): WayWords {
  const size = sizeWords(w), mostly = w.step ? `Mostly ${shownMasked(w.step)}. ` : "";
  switch (w.kind) {
    case "repeats":
      return { size, title: "It holds the same thing more than once", why: `${mostly}${n(w.count, "extra copy", "extra copies")} ${w.count === 1 ? "goes" : "go"} out again with every message. Only the newest is needed.`, action: "Shorten the copies" };
    case "old_results":
      return { size, title: `${n(w.count, "old result")} ${w.count === 1 ? "takes" : "take"} up room`, why: "What tools brought back earlier goes out again with every message. Shortened, the start of each stays. The chat still shows them in full.", action: w.count === 1 ? "Shorten it" : "Shorten them" };
    case "cold": {
      const breaks = w.breaks ?? 0, switches = w.switches ?? 0;
      const when = breaks >= switches && breaks > 0 ? "after a break of 5 minutes or more" : switches > 0 ? "after the model was changed" : "because the start of the chat had changed";
      const times = w.count === 1 ? "This happened once" : `This happened ${w.count} times, mostly`;
      return { size, title: "It read the whole chat again at full price", why: `${times} ${when}. Otherwise the provider keeps a chat ready for a short while, at a lower price. A shorter chat costs less to come back to.`, ...(w.fix ? { action: "Summarise older messages" } : {}) };
    }
    case "failed_answers":
      return { size, title: `${n(w.count, "answer")} failed`, why: "It used tokens and gave nothing back. See why before you try again.", action: w.count === 1 ? "See what happened" : "See the last one" };
    case "failed_steps":
      return { size, title: `${n(w.count, "try", "tries")} did not work`, why: `${mostly}Each try reads the whole chat again.`, action: "See the steps" };
    case "long_chat":
      return { size, title: "This chat has grown long", why: "Each message sends the conversation again. A summary keeps the main points, or start a new chat for a new subject.", action: "Summarise older messages" };
    case "thinking":
      return { size, title: "Most of the writing was thinking", why: "Simple questions need less of it. Less effort answers faster and costs less.", action: "Use less effort" };
  }
}

/** "2 ways to save", for the row that leads to them. Nothing when there are none. */
export function waysLine(r: WasteReport | undefined): string {
  const fixable = r?.found.length ?? 0;
  return fixable ? `${n(fixable, "way")} to save in this chat` : "";
}
