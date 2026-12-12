// The chat view: the coding agent's session in a terminal, shown as a conversation instead of its full-screen interface.
// The terminal stays the truth and keeps running underneath; this is built from what the Terminal already knows: the
// agent's state as it changes (agents.ts), the messages sent from the agent bar, and the text the agent printed during
// each turn. Pure (no DOM, no SDK), so it is unit-tested.
import type { AgentInfo, AgentStatus } from "./agents";

export const CHAT_TURNS_MAX = 50;
export const CHAT_STEPS_MAX = 40;
export const CHAT_REPLY_MAX_LINES = 300;
export const CHAT_REPLY_MAX_CHARS = 20_000;

export interface ChatStep {
  kind: "tool" | "permission" | "question" | "input" | "note";
  /** One line: the tool's name, what is being asked, or (`note`) a message the person sent while the agent worked. */
  text: string;
}

export interface ChatTurn {
  /** Tells turns apart: when the turn began. */
  key: number;
  /** What the person asked, when the Terminal knows it: a message sent from the bar, or the title the agent reported. */
  you: string | null;
  steps: ChatStep[];
  state: AgentStatus;
  /** What the agent printed during the turn, read from the terminal once the turn ended. */
  reply: string | null;
  error: string | null;
}

export interface ChatLog {
  turns: readonly ChatTurn[];
  /** A message sent from the bar that no turn has picked up yet. */
  pending: string | null;
  /** The agent as it was last seen, to tell a change from a repeat. */
  last: { status: AgentInfo["status"]; since: number; tool: string | null; title: string | null } | null;
}
export const NO_CHAT: ChatLog = { turns: [], pending: null, last: null };

const inTurn = (s: AgentInfo["status"] | undefined): boolean => s === "working" || s === "waiting";
const oneLine = (v: string, max: number): string => v.replace(/[\p{Cc}\s]+/gu, " ").trim().slice(0, max);

/** A message the person sent from the agent bar: the next turn is theirs, or it joins the turn that is running. */
export function chatNote(log: ChatLog, text: string): ChatLog {
  const you = oneLine(text, 2000);
  if (!you) return log;
  const open = log.turns.at(-1);
  if (!open || !inTurn(open.state)) return { ...log, pending: you };
  return { ...log, turns: [...log.turns.slice(0, -1), { ...open, steps: [...open.steps, { kind: "note" as const, text: you }].slice(-CHAT_STEPS_MAX) }] };
}

/** True while a turn is running: a message sent now joins it, and the terminal is not marked again. */
export const chatInTurn = (log: ChatLog): boolean => inTurn(log.turns.at(-1)?.state);

function stepFor(a: AgentInfo): ChatStep | null {
  if (a.status === "waiting") {
    if (a.reason === "permission") return { kind: "permission", text: [a.tool, a.detail].filter(Boolean).join(": ") || "a permission" };
    if (a.reason === "question") return { kind: "question", text: a.detail ?? "a question" };
    return { kind: "input", text: a.detail ?? "your input" };
  }
  return a.status === "working" && a.tool ? { kind: "tool", text: a.tool } : null;
}

const sameStep = (a: ChatStep | undefined, b: ChatStep): boolean => !!a && a.kind === b.kind && a.text === b.text;

/**
 * One look at a session's agent. `started`: a turn began (mark where the terminal is now); `ended`: the key of a turn
 * that just finished (read what was printed since the mark, and hand it to `chatReply`).
 *
 * A turn begins when the agent goes to work from rest, and ends when it finishes, fails, is stopped or leaves. An agent
 * first met at rest starts no turn: nothing is known about what came before.
 */
export function chatStep(log: ChatLog, a: AgentInfo | null): { log: ChatLog; started: boolean; ended: number | null } {
  const was = log.last;
  if (!a) {
    if (!was) return { log, started: false, ended: null };
    const open = log.turns.at(-1);
    const closing = open && inTurn(open.state);
    const turns = closing ? [...log.turns.slice(0, -1), { ...open, state: "cancelled" as const }] : log.turns;
    return { log: { turns, pending: null, last: null }, started: false, ended: closing ? open.key : null };
  }
  const last = { status: a.status, since: a.since, tool: a.tool, title: a.title };
  if (was && was.status === a.status && was.since === a.since && was.tool === a.tool) return { log, started: false, ended: null };
  let turns = log.turns;
  let pending = log.pending;
  let started = false;
  let ended: number | null = null;
  const open = turns.at(-1);
  if (inTurn(a.status)) {
    if (!open || !inTurn(open.state) || !inTurn(was?.status)) {
      // A title the agent already had before this turn is the last turn's prompt, not this one's.
      const title = a.title && a.title !== was?.title ? a.title : null;
      const step = stepFor(a);
      turns = [...turns, { key: a.since || Date.now(), you: pending ?? title, steps: step ? [step] : [], state: a.status as "working" | "waiting", reply: null, error: null }].slice(-CHAT_TURNS_MAX);
      pending = null;
      started = true;
    } else {
      const step = stepFor(a);
      const steps = step && !sameStep(open.steps.at(-1), step) ? [...open.steps, step].slice(-CHAT_STEPS_MAX) : open.steps;
      turns = [...turns.slice(0, -1), { ...open, steps, state: a.status as "working" | "waiting", you: open.you ?? (a.title && a.title !== was?.title ? a.title : null) }];
    }
  } else if (open && inTurn(open.state) && (a.status === "done" || a.status === "failed" || a.status === "cancelled")) {
    turns = [...turns.slice(0, -1), { ...open, state: a.status, error: a.status === "failed" ? (a.error ?? a.detail) : null }];
    ended = open.key;
  }
  return { log: { turns, pending, last }, started, ended };
}

// Lines that are only frame: box-drawing characters, block elements and space.
const FRAME_ONLY = /^[\s─-▟]*$/u;

/**
 * What the agent printed during a turn, tidied for reading: frame-only lines go (the borders of its input box), the
 * frame's side bars come off the lines that have text, runs of blank lines fold to one, and it is capped from the end.
 */
export function cleanReply(screen: string): string {
  const out: string[] = [];
  for (const raw of screen.replace(/\r/g, "").split("\n")) {
    const framed = /[─-╿]/u.test(raw);
    const line = (framed ? raw.replace(/^[\s─-╿]+|[\s─-╿]+$/gu, "") : raw.trimEnd());
    if (framed && FRAME_ONLY.test(raw)) continue;
    if (!line.trim()) { if (out.length && out.at(-1) !== "") out.push(""); continue; }
    out.push(line);
  }
  while (out.at(-1) === "") out.pop();
  const kept = out.slice(-CHAT_REPLY_MAX_LINES).join("\n");
  return kept.length > CHAT_REPLY_MAX_CHARS ? kept.slice(-CHAT_REPLY_MAX_CHARS) : kept;
}

/** Attach what the terminal showed to the turn that ended; a turn that is gone, or already has it, is left alone. */
export function chatReply(log: ChatLog, key: number, screen: string): ChatLog {
  const i = log.turns.findIndex((t) => t.key === key);
  const turn = log.turns[i];
  if (!turn || turn.reply !== null) return log;
  const reply = cleanReply(screen);
  if (!reply) return log;
  return { ...log, turns: [...log.turns.slice(0, i), { ...turn, reply }, ...log.turns.slice(i + 1)] };
}

/** A step in words. */
export function stepText(s: ChatStep): string {
  if (s.kind === "tool") return `Used ${s.text}`;
  if (s.kind === "permission") return `Asked permission for ${s.text}`;
  if (s.kind === "question") return `Asked: ${s.text}`;
  if (s.kind === "note") return `You added: ${s.text}`;
  return `Waited for ${s.text}`;
}

/** The word beside the turning star while the agent works: what it is doing when it said, else that it is thinking. */
export function workingWord(t: ChatTurn): string {
  const s = t.steps.at(-1);
  return s?.kind === "tool" ? `Running ${s.text}` : "Thinking";
}

/** How a turn that has no reply text reads. */
export function turnNote(t: ChatTurn, label: string): string | null {
  if (t.state === "working") return `${label} is working…`;
  if (t.state === "waiting") return `${label} is waiting for you`;
  if (t.state === "failed") return t.error ? `Failed: ${t.error}` : "Failed";
  if (t.state === "cancelled") return "Stopped";
  return t.reply ? null : "Finished. Its answer is in the terminal.";
}

/** The conversation as plain text, for handing it to Mini's own Agent. */
export function chatTranscript(log: ChatLog, label: string): string {
  return log.turns.map((t) => [
    `You: ${t.you ?? "(typed in the terminal)"}`,
    ...t.steps.map((s) => `  - ${stepText(s)}`),
    `${label}: ${t.reply ?? turnNote(t, label) ?? ""}`,
  ].join("\n")).join("\n\n");
}

/**
 * "Continue in Mini's Agent": the conversation so far goes to the Agent app as an attachment, with a prompt the person
 * can edit before anything is sent. The terminal session is left running as it is.
 */
export function handoffIntent(log: ChatLog, label: string, cwd?: string) {
  const folder = cwd ? oneLine(cwd, 200) : "";
  const name = oneLine(label, 40) || "a coding agent";
  return {
    intent: "ask.agent" as const,
    data: {
      prompt: `I was working with ${name} in my terminal${folder ? `, in ${folder}` : ""}. Read the conversation so far and help me continue from where it stopped.`,
      attachments: [{ kind: "terminal", title: `${name} conversation`, text: chatTranscript(log, name).slice(-40_000) }],
    },
  };
}

// ------------------------------------------------------------------ reading a reply as blocks

/** One piece of what the agent printed: something it said, or a tool it ran with what came back. */
export type ReplyBlock =
  | { kind: "text"; text: string }
  | { kind: "tool"; name: string; args: string; result: string };

const BULLET = /^\s*[⏺●]\s?(.*)$/u;
const RESULT = /^\s*⎿\s?(.*)$/u;
const TOOL = /^([A-Z][\w-]*(?: [A-Z][\w-]*)?)\((.*?)\)?$/u;
// The agent's own chrome around a reply: its turning star with a status, and the hint under its input box.
const CHROME = /^\s*(?:[✻✽✶✳✢·*]\s.*…|.*\besc to interrupt\b.*|\? for shortcuts.*)$/u;

/** Remove the indent every non-empty line shares (a reply's continuation lines hang under its bullet). */
function dedent(lines: string[]): string {
  const depth = Math.min(...lines.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
  return lines.map((l) => l.slice(Number.isFinite(depth) ? depth : 0)).join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
}

/**
 * A reply read from the terminal, split the way Claude Code prints it: each bullet starts a block, `Name(arguments)`
 * after a bullet is a tool, and the lines under its corner mark are what came back. The prompt it echoes first and its
 * status lines are left out. Text with no bullets (another agent's) comes back as one block, untouched.
 */
export function replyBlocks(reply: string): ReplyBlock[] {
  const lines = reply.split("\n");
  if (!lines.some((l) => BULLET.test(l))) return reply.trim() ? [{ kind: "text", text: reply }] : [];
  const blocks: { kind: "text" | "tool"; name: string; args: string; first: string; rest: string[]; result: string[]; inResult: boolean }[] = [];
  for (const line of lines) {
    if (CHROME.test(line)) continue;
    const b = BULLET.exec(line);
    if (b) {
      const tool = TOOL.exec((b[1] ?? "").trim());
      blocks.push(tool
        ? { kind: "tool", name: tool[1] ?? "", args: tool[2] ?? "", first: "", rest: [], result: [], inResult: false }
        : { kind: "text", name: "", args: "", first: b[1] ?? "", rest: [], result: [], inResult: false });
      continue;
    }
    const cur = blocks.at(-1);
    if (!cur) continue; // before the first bullet: the echoed prompt
    const r = RESULT.exec(line);
    if (cur.kind === "tool") {
      if (r) { cur.inResult = true; cur.result.push(r[1] ?? ""); }
      else if (cur.inResult) cur.result.push(line.trim());
      else if (line.trim()) cur.args += ` ${line.trim()}`;
    } else cur.rest.push(line);
  }
  // What follows the last thing it said is its input box: a line that starts with the prompt mark, and anything after.
  const last = blocks.at(-1);
  if (last?.kind === "text") {
    const at = last.rest.findIndex((l) => /^\s*>(\s|$)/.test(l));
    if (at >= 0) last.rest = last.rest.slice(0, at);
  }
  return blocks.map((b): ReplyBlock => (b.kind === "tool"
    ? { kind: "tool", name: b.name, args: b.args.trim(), result: b.result.join("\n").trim() }
    : { kind: "text", text: [b.first, dedent(b.rest)].filter((part) => part.trim()).join("\n").trim() }))
    .filter((b) => b.kind === "tool" || b.text);
}

/** A text block as paragraphs: a list, a block to keep as printed (code, a table), or prose whose wrapped lines are joined. */
export type Para = { kind: "prose"; text: string } | { kind: "list"; items: string[] } | { kind: "pre"; text: string };
const ITEM = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/u;

export function paragraphs(text: string): Para[] {
  return text.split(/\n\s*\n/).filter((p) => p.trim()).map((p): Para => {
    const lines = p.split("\n");
    if (ITEM.test(lines[0] ?? "") && lines.every((l) => ITEM.test(l) || /^\s{2,}\S/.test(l))) {
      const items: string[] = [];
      for (const l of lines) { const m = ITEM.exec(l); if (m) items.push(m[1] ?? ""); else items[items.length - 1] += ` ${l.trim()}`; }
      return { kind: "list", items };
    }
    if (lines.some((l) => /^\s{2,}\S/.test(l) || /[│|┃]/u.test(l))) return { kind: "pre", text: p };
    return { kind: "prose", text: lines.map((l) => l.trim()).join(" ") };
  });
}

// A bare address in prose. It stops at space, angle brackets and a backtick, so it never runs into a code span.
const INLINE = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|https?:\/\/[^\s<>`]+/g;

/**
 * Prose split at `code` and **bold** marks and at bare web addresses, for drawing; the marks themselves are dropped.
 * Punctuation that ends an address belongs to the sentence, so it stays in the text that follows.
 */
export function inline(text: string): { kind: "text" | "code" | "bold" | "link"; text: string }[] {
  const out: { kind: "text" | "code" | "bold" | "link"; text: string }[] = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    const url = m[1] === undefined && m[2] === undefined ? m[0].replace(/[.,;:!?)]+$/, "") : null;
    if (url !== null && !/^https?:\/\/./.test(url)) continue; // only the scheme: not an address
    if (m.index > at) out.push({ kind: "text", text: text.slice(at, m.index) });
    if (url !== null) out.push({ kind: "link", text: url });
    else out.push(m[1] !== undefined ? { kind: "code", text: m[1] } : { kind: "bold", text: m[2] ?? "" });
    at = m.index + (url ?? m[0]).length;
  }
  if (at < text.length) out.push({ kind: "text", text: text.slice(at) });
  return out;
}

// ------------------------------------------------------------------ the tools of a turn, as a card

export type ToolBlock = Extract<ReplyBlock, { kind: "tool" }>;

/** How many tool rows a card shows before "Show N more". */
export const TOOLS_SHOWN = 4;

const EDITS = new Set(["Update", "Edit", "MultiEdit", "Write", "NotebookEdit", "Create"]);

/** True for a tool that changes a file, whose `args` is the file's path. */
export const isEdit = (t: ToolBlock): boolean => EDITS.has(t.name);

/**
 * Lines an edit added and removed, read from what Claude Code prints under it ("Updated a.ts with 3 additions and 1
 * removal", "Wrote 84 lines to a.ts"). Null when the result says nothing of the kind, so no count is made up.
 */
export function toolDelta(t: ToolBlock): { added: number; removed: number } | null {
  const added = /(\d+)\s+additions?\b/i.exec(t.result);
  const removed = /(\d+)\s+removals?\b/i.exec(t.result);
  if (added || removed) return { added: Number(added?.[1] ?? 0), removed: Number(removed?.[1] ?? 0) };
  const wrote = /\bwrote\s+(\d+)\s+lines?\b/i.exec(t.result);
  return wrote ? { added: Number(wrote[1] ?? 0), removed: 0 } : null;
}

/** The card's heading: the files changed when the tools were all edits (a file edited twice counts once), else how many tools ran. */
export function toolsHeading(tools: readonly ToolBlock[]): string {
  if (tools.length && tools.every(isEdit)) {
    const files = new Set(tools.map((t) => t.args.trim())).size;
    return `Edited ${files} ${files === 1 ? "file" : "files"}`;
  }
  return `Used ${tools.length} ${tools.length === 1 ? "tool" : "tools"}`;
}

/** Lines added and removed across the tools that said; null when none did. */
export function toolsTotal(tools: readonly ToolBlock[]): { added: number; removed: number } | null {
  const deltas = tools.map(toolDelta).filter((d) => d !== null);
  if (!deltas.length) return null;
  return { added: deltas.reduce((n, d) => n + d.added, 0), removed: deltas.reduce((n, d) => n + d.removed, 0) };
}

/**
 * How long ago a turn began, for the small line under the person's message. Null when `from` is not a believable time
 * (ahead of now, over a week back, or not a number): a turn's key is not always a clock time.
 */
export function agoText(from: number, now: number): string | null {
  const s = (now - from) / 1000;
  if (!Number.isFinite(s) || s < 0 || s > 7 * 86_400) return null;
  if (s < 60) return "Just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86_400)} d ago`;
}
