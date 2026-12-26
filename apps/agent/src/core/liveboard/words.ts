// Live board: an agent that Mini starts (Claude Code, Codex, ACP) has none of Mini's tools and only sends words back. It draws with a
// ```board block in its reply: Mini takes the block out of what the person reads, and does with it what board_draw and board_respond do.
import type { TodoItem, TodoStatus } from "../types";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** The host registers the agents it starts as model providers under this name (agent_autoreg::model_providers). */
export const drawsInWords = (provider: string | undefined): boolean => provider?.startsWith("acp_") === true;

const OPENS = /^ {0,3}```board[ \t]*$/;
const CLOSES = /^ {0,3}```+[ \t]*$/;
/** The start of a line that may still turn into an opening fence. */
const MAY_OPEN = /^ {0,3}(?:`{1,3}|```b(?:o(?:a(?:r(?:d[ \t]*\r?)?)?)?)?)$|^ {1,3}$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Where the JSON object that `s` starts with ends, or -1. */
function objectEnd(s: string): number {
  let depth = 0, quoted = false;
  for (let i = s.search(/\S/); i >= 0 && i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c === "\\") i++; else if (c === '"') quoted = false; continue; }
    if (c === '"') quoted = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i + 1;
    if (!depth) return -1;
  }
  return -1;
}

/** Splits a reply, as it arrives, into the words to show and the board blocks in it. A block inside other code is only code. */
export class BoardBlocks {
  /** The text of each block; undefined for one that was left open and holds no whole JSON object. */
  readonly blocks: (string | undefined)[] = [];
  /** What has arrived of the line being read, and how much of it is already shown. */
  private line = "";
  private shown = 0;
  /** The opening line of the block being read, and its lines. */
  private open: { fence: string; body: string } | undefined;
  /** The fence of other code being shown: only one as long, of the same kind, ends it. */
  private code: string | undefined;

  push(delta: string): string {
    let out = "", rest = delta;
    for (let at = rest.indexOf("\n"); at >= 0; at = rest.indexOf("\n")) {
      this.line += rest.slice(0, at + 1);
      rest = rest.slice(at + 1);
      out += this.endLine();
    }
    this.line += rest;
    if (this.open || (!this.code && !this.shown && MAY_OPEN.test(this.line))) return out;
    out += this.line.slice(this.shown);
    this.shown = this.line.length;
    return out;
  }

  /** The reply is over: what was still held back and is no block. */
  end(): string {
    const last = this.endLine(), open = this.open;
    this.open = undefined;
    if (!open) return last;
    const at = objectEnd(open.body);
    this.blocks.push(at < 0 ? undefined : open.body.slice(0, at).trim());
    return at < 0 ? open.fence + open.body : open.body.slice(at).replace(/^\s+/, "");
  }

  private endLine(): string {
    const line = this.line, text = line.replace(/\r?\n$/, ""), out = line.slice(this.shown);
    this.line = "";
    this.shown = 0;
    if (this.open) {
      if (!CLOSES.test(text)) { this.open.body += line; return ""; }
      this.blocks.push(this.open.body.trim());
      this.open = undefined;
      return "";
    }
    const fence = FENCE.exec(text)?.[1];
    if (this.code) { if (fence?.startsWith(this.code) && !text.trim().slice(fence.length)) this.code = undefined; }
    else if (OPENS.test(text)) { this.open = { fence: line, body: "" }; return ""; }
    // Ticks with more ticks after them on the line are words in code type, not the start of a block.
    else if (fence && !(fence[0] === "`" && text.trim().slice(fence.length).includes("`"))) this.code = fence;
    return out;
  }
}

/** A whole reply without its board blocks. */
export function shownWords(reply: string): string { const b = new BoardBlocks(); return b.push(reply) + b.end(); }

export interface BoardWords { /** What board_draw takes. */ draw?: Obj; /** What board_respond takes, each. */ answers: unknown[] }

/** What a block asks for: a drawing, answers to people's edits, or both. */
export function readBlock(text: string | undefined): BoardWords | { error: string } {
  if (text === undefined) return { error: "A ```board block was never closed. End it with ``` on a line of its own." };
  let v: unknown;
  try { v = JSON.parse(text); } catch (e) { return { error: `A \`\`\`board block is not JSON: ${e instanceof Error ? e.message.slice(0, 160) : "it cannot be read"}` }; }
  if (!isObj(v)) return { error: "A ```board block must hold one JSON object." };
  const { answers, ...rest } = v, list = Array.isArray(answers) ? answers : [];
  if (answers !== undefined && !Object.keys(rest).length) return { answers: list };
  return { draw: isObj(rest.board) ? rest : { board: rest }, answers: list };
}

const STATUS: Readonly<Record<string, TodoStatus>> = { completed: "done", in_progress: "in_progress" };
/** An agent's own plan as checklist items. An item keeps its id while its words stay, or while it is only reworded in its place. */
export function planItems(was: readonly TodoItem[], entries: unknown): TodoItem[] {
  const now = (Array.isArray(entries) ? entries : []).filter(isObj).map((e) => ({ text: typeof e.text === "string" ? e.text.trim() : "", status: STATUS[String(e.status)] ?? "pending" })).filter((e) => e.text);
  const ids: (string | undefined)[] = now.map(() => undefined), used = new Set<string>();
  const give = (i: number, id: string | undefined): void => { if (!ids[i] && id && !used.has(id)) { ids[i] = id; used.add(id); } };
  now.forEach((e, i) => { give(i, was.find((w) => w.text === e.text && !used.has(w.id ?? ""))?.id); });
  now.forEach((_, i) => { give(i, was[i]?.id); });
  let n = 0;
  const fresh = (): string => { do n++; while (used.has(`p${n}`) || was.some((w) => w.id === `p${n}`)); used.add(`p${n}`); return `p${n}`; };
  return now.map((e, i) => ({ id: ids[i] ?? fresh(), ...e }));
}
