// A commit message out of an answer: the Editor asked for one (`ask.agent` with `reply`, CONTRACT § 3.8), and the person's press
// sends it back there. Pure. What the answer says around the message is left out; the message itself is taken as it was written,
// and the person reads it in the Editor's box before anything is committed.
import type { Conversation, ReplyTo, Run } from "./types";
import { replyText } from "./chat-export";

/** The one kind of answer an app can ask to have back. */
export const COMMIT_MESSAGE = "commit.message";
const MAX_MESSAGE = 10_000;

/** What stands in the fenced blocks of `text`. One left open runs to the end. */
export function fencedBlocks(text: string): string[] {
  const out: string[] = [];
  let open: { mark: string; indent: number; lines: string[] } | null = null;
  for (const line of text.split("\n")) {
    const m = /^(\s{0,3})(`{3,}|~{3,})(.*)$/.exec(line), mark = m?.[2] ?? "", rest = m?.[3] ?? "";
    if (!open) { if (mark && !(mark[0] === "`" && rest.includes("`"))) open = { mark, indent: m?.[1]?.length ?? 0, lines: [] }; continue; }
    if (mark[0] === open.mark[0] && mark.length >= open.mark.length && !rest.trim()) { out.push(open.lines.join("\n")); open = null; continue; }
    open.lines.push(open.indent ? line.replace(new RegExp(`^ {1,${open.indent}}`), "") : line);
  }
  if (open) out.push(open.lines.join("\n"));
  return out;
}

/** "Here is a commit message:" before the message itself. A first line of a commit that ends in a colon but says none of this stays. */
const LEAD_IN = /\b(?:here|commit|message|suggest\w*)\b.*:\s*$/i;

/** The message in an answer: its one fenced block, else its words without a line that only announces them. "" when there is none. */
export function commitMessageIn(answer: string): string {
  const text = answer.replace(/\r\n?/g, "\n"), blocks = fencedBlocks(text).filter((b) => b.trim());
  let words = blocks.length === 1 ? blocks[0] ?? "" : text.replace(/^\s*\n/, "");
  if (blocks.length !== 1) {
    const [first = "", ...rest] = words.trim().split("\n");
    if (LEAD_IN.test(first) && rest.some((l) => l.trim())) words = rest.join("\n");
  }
  // Whole lines above and below go; the spaces a line begins with stay.
  return words.replace(/^(?:[ \t]*\n)+/, "").trimEnd().slice(0, MAX_MESSAGE);
}

/** What a run said last: after its steps, so "I'll look at the log first" is not part of it. */
export function lastWords(run: Pick<Run, "segments">): string {
  let from = 0;
  run.segments.forEach((s, i) => { if (s.type === "step") from = i + 1; });
  return replyText({ segments: run.segments.slice(from) }) || replyText(run);
}

export interface AnswerBack { runId: string; to: ReplyTo; text: string }

/** The newest answer of a chat an app started to have a commit message back; nothing in any other chat, or while the newest one is not finished. */
export function answerBack(conv: Pick<Conversation, "items"> | undefined, runs: Readonly<Record<string, Run | undefined>>): AnswerBack | undefined {
  let to: ReplyTo | undefined, last: string | undefined;
  for (const it of conv?.items ?? []) {
    if (it.kind === "user") to = it.attachments?.find((a) => a.reply)?.reply ?? to;
    else if (it.kind === "run" && to) last = it.runId;
  }
  const run = last ? runs[last] : undefined;
  if (!to || to.intent !== COMMIT_MESSAGE || run?.status !== "done") return undefined;
  const text = commitMessageIn(lastWords(run));
  return text ? { runId: run.id, to, text } : undefined;
}
