// A chat or one run as Markdown. Pure (what it imports at run time is pure too), so the view
// (ui/export.ts), the command palette and the worker action `agent.chat.export.v1` all write the same text.
import { MONTHS, sayDate } from "@mini/sdk/days";
import { speaker } from "./brought";
import { redactSecrets } from "./memory/safety";
import { shownSources, sourceMarkdown } from "./sources";
import type { Conversation, Run, Step } from "./types";

/** A run's reply as the person reads it: its text segments, without reasoning or steps. */
export function replyText(run: Pick<Run, "segments">): string {
  return run.segments
    .filter((s): s is Extract<Run["segments"][number], { type: "text" }> => s.type === "text")
    .map((s) => s.text.trim())
    .filter(Boolean)
    .join("\n\n");
}

type RunMap = Readonly<Record<string, Run | undefined>>;

export interface ExportOptions {
  /** Under each reply, list what the run did (its actions and their outcome). */
  steps?: boolean;
  /** Under the title, say the day the chat was held (both days when it went on past the first). */
  date?: boolean;
  /** The reader's time zone as minutes east of UTC, for `date`. Absent: this machine's. */
  tzOffsetMinutes?: number;
}


/** A day in words, so that nobody reads it as another: "16 December 2026", "December 16, 2026". Empty for a time that is not one. */
function dayWords(at: number, tzOffsetMinutes: number): string {
  const d = new Date(at + tzOffsetMinutes * 60_000);
  return Number.isFinite(d.getTime()) ? sayDate(d.getUTCDate(), MONTHS[d.getUTCMonth()] ?? "", d.getUTCFullYear()) : "";
}

/** When a chat was held, for the line under an export's title: its first day, and its last when that is another day. */
export function chatExportDate(conv: Pick<Conversation, "createdAt" | "updatedAt">, tzOffsetMinutes = -new Date().getTimezoneOffset()): string {
  const first = dayWords(conv.createdAt, tzOffsetMinutes);
  const last = dayWords(conv.updatedAt, tzOffsetMinutes);
  return first && last && last !== first ? `${first} to ${last}` : first || last;
}

const dur = (ms: number) => (ms < 1000 ? `${Math.max(0, Math.round(ms))} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(Math.round(ms / 1000) / 60)} min ${Math.round(ms / 1000) % 60} s`);
const oneLine = (s: string, max = 200) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
/**
 * One line about an action, for a file that leaves the chat: an action's title carries part of its input, and its result
 * or error the start of what a tool returned, so anything that looks like a credential is replaced first.
 */
const safeLine = (s: string, max: number) => oneLine(redactSecrets(s).text, max);

/**
 * A turn's text with a code fence it left open closed, so the fence ends with the turn and not somewhere in the next one.
 * The closing fence is the character and length the open one started with (CommonMark: up to three spaces of indent, at
 * least three backticks or tildes; a backtick fence has no backtick in its info text).
 */
export function closeOpenFence(text: string): string {
  let open: { char: string; length: number } | null = null;
  for (const line of text.split(/\r?\n/)) {
    const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!m) continue;
    const [, fence = "", rest = ""] = m;
    const char = fence.charAt(0);
    if (!open) { if (char === "~" || !rest.includes("`")) open = { char, length: fence.length }; }
    else if (char === open.char && fence.length >= open.length && !rest.trim()) open = null;
  }
  return open ? `${text.replace(/\n+$/, "")}\n${open.char.repeat(open.length)}` : text;
}

const STEP_MARK: Record<Step["status"], string> = { ok: "x", running: " ", waiting: " ", error: "!", denied: "!", stopped: " " };
const STEP_NOTE: Partial<Record<Step["status"], string>> = { error: "failed", denied: "not allowed", stopped: "stopped", waiting: "waiting for you", running: "running" };

/** One action of a run as a list line: its title, what it called, and how it ended. */
function stepLine(s: Step): string {
  const what = s.action ? ` \`${s.action.replace(/\.v\d+$/, "")}\`` : "";
  const note = [STEP_NOTE[s.status], s.simulated ? "simulated" : "", s.error ? safeLine(s.error, 160) : s.status === "ok" && s.summary ? safeLine(s.summary, 160) : ""].filter(Boolean).join(": ");
  const head = `- [${STEP_MARK[s.status]}] ${safeLine(s.title, 160)}${what}${note ? ` — ${note}` : ""}`;
  const kids = (s.children ?? []).map((k) => `  - ${k.role ? `**${k.role}** ` : ""}${safeLine(k.task, 140)} (${k.status}${k.summary ? `: ${safeLine(k.summary, 140)}` : ""})`);
  const diff = s.diff ? [`  - \`${s.diff.path}\` +${s.diff.additions} −${s.diff.deletions}`] : [];
  return [head, ...diff, ...kids].join("\n");
}

function stepsMarkdown(run: Run): string {
  return run.steps.filter((s) => s.kind === "tool").map(stepLine).join("\n");
}

/** One run as Markdown: what was asked, how it went, what it did, its checklist, and the reply. */
export function runMarkdown(run: Run): string {
  const t = run.tokens;
  const facts = [
    `- Status: ${run.status}${run.reason ? ` (${run.reason})` : ""}`,
    run.model ? `- Model: ${run.model}` : "",
    `- Mode: ${run.interactionMode ?? "act"} · ${run.mode}${run.dryRun ? " · dry run" : ""}`,
    run.endedAt ? `- Time: ${dur(run.endedAt - run.startedAt)}` : "",
    t && (t.inputTokens || t.outputTokens) ? `- Tokens: ${t.inputTokens.toLocaleString("en-US")} in / ${t.outputTokens.toLocaleString("en-US")} out` : "",
    run.escalatedAt ? `- Escalated to the primary model${run.escalationReason ? `: ${oneLine(run.escalationReason)}` : ""}` : "",
  ].filter(Boolean);
  const parts = [`# ${run.title || "Run"}`, facts.join("\n")];
  if (run.prompt) parts.push(`## Prompt\n\n${closeOpenFence(run.prompt)}`);
  const steps = stepsMarkdown(run);
  if (steps) parts.push(`## Actions\n\n${steps}`);
  if (run.todo?.length) {
    parts.push(`## Checklist\n\n${run.todo.map((i) => `- [${i.status === "done" ? "x" : " "}] ${i.text}${i.status === "blocked" ? ` (blocked${i.blockedReason ? `: ${oneLine(i.blockedReason)}` : ""})` : i.status === "in_progress" ? " (in progress)" : ""}`).join("\n")}`);
  }
  const reply = replyText(run);
  if (reply) parts.push(`## Reply\n\n${closeOpenFence(reply)}`);
  if (run.error) parts.push(`## Error\n\n${redactSecrets(run.error).text}`);
  const { read } = shownSources(run);
  const cited = read.map(sourceMarkdown).filter(Boolean);
  if (cited.length) parts.push(`## Sources\n\n${cited.map((s) => `- ${s}`).join("\n")}`);
  return parts.join("\n\n") + "\n";
}

/**
 * A chat as Markdown: your messages and the agent's replies, in order. Takes the chat and its runs, or the view's state
 * (`{ conv, runs }`). With `steps`, each reply follows a short line per action the run took and each message names what
 * was attached to it; with `date`, the day of the chat is under its title.
 */
export function chatMarkdown(conv: Conversation | undefined, runs: RunMap, o?: ExportOptions): string;
export function chatMarkdown(state: { conv?: Conversation; runs: RunMap }, o?: ExportOptions): string;
export function chatMarkdown(a: Conversation | { conv?: Conversation; runs: RunMap } | undefined, b?: RunMap | ExportOptions, c?: ExportOptions): string {
  const isState = !!a && "runs" in a && !("items" in a);
  const conv = isState ? (a as { conv?: Conversation }).conv : (a as Conversation | undefined);
  const runs = (isState ? (a as { runs: RunMap }).runs : (b as RunMap | undefined)) ?? {};
  const o = (isState ? (b as ExportOptions | undefined) : c) ?? {};
  if (!conv) return "";
  // A bot answers under its own name; the title (the bot's name, there) is kept to one line so it stays a heading.
  const title = oneLine(conv.title, 200) || "Chat";
  const who = conv.bot ? title : "Agent";
  const parts = [`# ${title}`];
  const day = o.date ? chatExportDate(conv, o.tzOffsetMinutes) : "";
  if (day) parts.push(`_${day}_`);
  for (const t of conv.brought?.turns ?? []) parts.push(`## ${conv.brought ? speaker(conv.brought, t.who) : "You"}\n\n${closeOpenFence(t.text)}`);
  for (const it of conv.items) {
    if (it.kind === "user") {
      // An attachment is named, never included: its contents (an image, a file's text) stay in the chat.
      const att = it.attachments?.length ? `\n\n_Attached: ${it.attachments.map((x) => `${oneLine(x.label, 120)}${x.private ? " (private)" : ""}`).join(", ")}_` : "";
      parts.push(`## You\n\n${closeOpenFence(it.text)}${o.steps ? att : ""}`);
    } else if (it.kind === "run") {
      const run = runs[it.runId];
      if (!run) continue;
      const reply = closeOpenFence(replyText(run));
      const steps = o.steps ? stepsMarkdown(run) : "";
      if (reply || steps) parts.push([`## ${who}`, steps ? `<details><summary>${run.steps.filter((s) => s.kind === "tool").length} actions</summary>\n\n${steps}\n\n</details>` : "", reply].filter(Boolean).join("\n\n"));
    } else if (o.steps) parts.push(it.text.split("\n").map((line) => (line.trim() ? `> ${line}` : ">")).join("\n"));
  }
  return parts.join("\n\n") + "\n";
}

/** A file name made from a title, in the title's own script: "Tidy my notes" becomes "tidy-my-notes.md". Latin letters lose their accents. */
export function exportFileName(title: string | undefined, fallback = "chat"): string {
  const words = (title ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").normalize("NFC").replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").toLowerCase();
  const base = Array.from(words).slice(0, 60).join("").replace(/^-+|-+$/g, "");
  return `${base || fallback}.md`;
}
