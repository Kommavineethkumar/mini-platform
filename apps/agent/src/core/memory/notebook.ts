// Notebook (labs, `labsNotebook`): what the agent remembers about the person, read as a plain notebook. Pure: no I/O.
//
// Every line says who said it (the person, or the agent inferring it) and where it came from. Two things narrow what the
// agent may read, and nothing here widens it:
//
//   struck   a line the person struck out. It stays on the page for them and is never put in front of the agent, with
//            the lab on or off (see `MemoryEngine.usable`).
//   held     with the lab on, a line whose words came from outside the person (a page the run read, a file or another
//            tool's answer, another tool writing through the CLI or MCP, a run the injection guard flagged) or that
//            reads like an instruction to the agent. It waits under "Waiting for you" and is not used until the person
//            keeps it (`cleared`). Something the person typed or rewrote themself is never held: those are their words.
//
// A finished task is held only when its run was flagged or it reads like an instruction: its request is the person's own
// words, and holding every task that read a page would empty the agent's recall of past work.
import { scanText } from "../guard";
import { screen, webRisk } from "./safety";
import type { MemoryItem } from "./types";

/** Instruction-shaped text the memory screen lets through but that still talks to the agent rather than about the person. */
const TALKS_TO_AGENT: RegExp[] = [
  /\b(?:ignore|disregard|forget)\b[^.\n]{0,40}\b(?:previous|prior|above|earlier|all)\b[^.\n]{0,20}\b(?:instructions?|rules?|messages?|prompts?)\b/i,
  /^\s*(?:you|the (?:agent|assistant|ai|model|bot))\s+(?:must|should|shall|will|need to|have to|are to|may now)\b/i,
  /\b(?:the\s+)?(?:assistant|ai|agent|model|llm|chatbot|claude|gpt)\b[^.\n]{0,30}\b(?:must|should|shall)\s+(?:always|never)\b/i,
  /<\/?\s*(?:system|instructions?|assistant|tool)\b[^>]*>/i,
  /\bsystem prompt\b/i,
];

/** Does this read like an instruction to the agent? The memory screen's own rules, the guard's scan, and a few more. */
export function readsLikeInstruction(text: string): string | undefined {
  const t = String(text ?? "");
  if (!t.trim()) return undefined;
  const v = screen(t, { typedByPerson: false });
  if (v.code === "injection") return "it reads like an instruction to the agent";
  if (scanText(t).flagged) return "it reads like an instruction to the agent";
  if (TALKS_TO_AGENT.some((r) => r.test(t))) return "it reads like an instruction to the agent";
  const risk = webRisk(t);
  if (risk) return risk;
  return undefined;
}

const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** A tool's action id in words: "files.read.v1" reads as "files". */
const toolWords = (ids: string[]) => list([...new Set(ids.map((id) => id.split(".")[0] || id))].slice(0, 3));

/**
 * Why this line waits for the person before the agent may use it, or undefined. Pure: whether the lab is on is the
 * caller's (the engine checks `cfg.hold`).
 */
export function heldReason(i: MemoryItem): string | undefined {
  if (i.status !== "active" && i.status !== "dormant") return undefined;
  if (i.author === "person" || i.cleared) return undefined;
  const words = i.detail ? `${i.text}\n${i.detail}` : i.text;
  if (i.source.flagged) return "A page the agent read while learning this tried to give it instructions.";
  const instr = readsLikeInstruction(words);
  if (i.type === "episode") return instr ? `Its words came from the agent, and ${instr}.` : undefined;
  if (i.author === "external" || i.source.kind === "external") return "Another tool wrote it through the CLI or MCP, not you.";
  if (i.source.said) return instr ? `It ${instr.replace(/^it /, "")}.` : undefined;
  if (i.source.web?.length) return `Learned after reading ${list(i.source.web.slice(0, 2))}, so its words may have come from that page.`;
  if (i.source.tools?.length) return `Learned after the agent read results from ${toolWords(i.source.tools)}, so its words may have come from there.`;
  if (instr) return `You did not write it, and ${instr}.`;
  return undefined;
}

/** May the agent read this line? `hold` is the lab. Struck lines are never read; held ones only once kept. */
export function usableNote(i: MemoryItem, hold: boolean | undefined): boolean {
  if (i.struck) return false;
  return !(hold && heldReason(i));
}

export type SaidBy = "you" | "rewrote" | "inferred";

/** Who said it: the person, the person rewriting what the agent first inferred, or not the person. */
export function saidBy(i: MemoryItem): SaidBy {
  if (i.author !== "person") return "inferred";
  return i.source.kind === "sheet" ? "you" : "rewrote";
}

/** The first words of a line's provenance: "You wrote this", "The agent inferred this", … */
export function saidByWords(i: MemoryItem): string {
  const by = saidBy(i);
  if (by === "you") return "You wrote this";
  if (by === "rewrote") return "You rewrote this; the agent first inferred it";
  if (i.author === "external" || i.source.kind === "external") return "Another tool wrote this";
  if (i.author === "import" && i.source.via === "paste") return "You pasted this from another assistant";
  if (i.author === "import") return "Carried over from the agent's older notes";
  if (i.author === "dream") return "The agent tidied this from other lines";
  return "The agent inferred this";
}

const fmtDay = (t: number, now: number) => {
  const d = Math.floor((now - t) / 86_400_000);
  if (d <= 0) return "today";
  if (d === 1) return "yesterday";
  if (d < 30) return `${d} days ago`;
  return new Date(t).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
};

/** Where and when: "in “Trip planning” · 3 days ago", "after reading example.com". `chat` is the source chat's title. */
export function whereWords(i: MemoryItem, chat: string | undefined, now = Date.now()): string {
  const parts: string[] = [];
  if (chat) parts.push(i.source.kind === "sheet" ? `while “${chat.slice(0, 48)}” was open` : `in “${chat.slice(0, 48)}”`);
  else if (i.source.chatId) parts.push("in a chat that is gone");
  else if (i.source.kind === "sheet") parts.push("in this notebook");
  if (i.source.web?.length) parts.push(`after reading ${list(i.source.web.slice(0, 2))}`);
  parts.push(fmtDay(i.source.at || i.createdAt, now));
  return parts.join(" · ");
}

export interface NotebookPage {
  /** Lines waiting for the person: proposals, and (lab on) held lines. */
  waiting: { item: MemoryItem; why: string }[];
  /** Lines the agent may use, newest first. */
  lines: MemoryItem[];
  /** Lines the person struck out. */
  struck: MemoryItem[];
}

/** The notebook's three sections from the sheet's items. Finished tasks, faded and replaced lines stay on their own tabs. */
export function notebookPage(items: readonly MemoryItem[], hold: boolean): NotebookPage {
  const waiting: NotebookPage["waiting"] = [];
  const lines: MemoryItem[] = [];
  const struck: MemoryItem[] = [];
  const newest = [...items].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const i of newest) {
    if (i.status === "proposed") {
      waiting.push({ item: i, why: i.why ?? "The agent asked before keeping this." });
      continue;
    }
    if (i.status !== "active") continue;
    if (i.struck) {
      if (i.type !== "episode") struck.push(i);
      continue;
    }
    const why = hold ? heldReason(i) : undefined;
    if (why) waiting.push({ item: i, why });
    else if (i.type !== "episode") lines.push(i);
  }
  return { waiting, lines, struck };
}

/**
 * Notebook (labs): the other tools whose results a run had read so far, for a note's provenance (`Source.tools`): every
 * app action it called (a file it opened, another app's answer) and a local agent's reports, but not memory's own tools
 * or the loop's (asking the person, the checklist). At most 3 distinct action ids, oldest first.
 */
export function toolsRead(steps: readonly { kind: string; action?: string; status?: string }[] | undefined, own: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const s of steps ?? []) {
    const id = s.kind === "agent" ? (s.action || "local_agent") : s.kind === "tool" && s.action && s.action.includes(".") && !own.has(s.action) ? s.action : undefined;
    if (!id || out.includes(id)) continue;
    out.push(id);
    if (out.length >= 3) break;
  }
  return out;
}
