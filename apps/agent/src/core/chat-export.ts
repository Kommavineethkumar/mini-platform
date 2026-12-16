// A chat or one run as Markdown. Pure, with no imports at run time, so the view (ui/export.ts), the command palette and
// the worker action `agent.chat.export.v1` all write the same text.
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

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A day in words that mean the same everywhere: "16 December 2026". Empty for a time that is not one. */
function dayWords(at: number, tzOffsetMinutes: number): string {
  const d = new Date(at + tzOffsetMinutes * 60_000);
  return Number.isFinite(d.getTime()) ? `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : "";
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
const STEP_MARK: Record<Step["status"], string> = { ok: "x", running: " ", waiting: " ", error: "!", denied: "!", stopped: " " };
const STEP_NOTE: Partial<Record<Step["status"], string>> = { error: "failed", denied: "not allowed", stopped: "stopped", waiting: "waiting for you", running: "running" };

/** One action of a run as a list line: its title, what it called, and how it ended. */
function stepLine(s: Step): string {
  const what = s.action ? ` \`${s.action.replace(/\.v\d+$/, "")}\`` : "";
  const note = [STEP_NOTE[s.status], s.simulated ? "simulated" : "", s.error ? oneLine(s.error, 160) : s.status === "ok" && s.summary ? oneLine(s.summary, 160) : ""].filter(Boolean).join(": ");
  const head = `- [${STEP_MARK[s.status]}] ${oneLine(s.title, 160)}${what}${note ? ` — ${note}` : ""}`;
  const kids = (s.children ?? []).map((k) => `  - ${k.role ? `**${k.role}** ` : ""}${oneLine(k.task, 140)} (${k.status}${k.summary ? `: ${oneLine(k.summary, 140)}` : ""})`);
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
  if (run.prompt) parts.push(`## Prompt\n\n${run.prompt}`);
  const steps = stepsMarkdown(run);
  if (steps) parts.push(`## Actions\n\n${steps}`);
  if (run.todo?.length) {
    parts.push(`## Checklist\n\n${run.todo.map((i) => `- [${i.status === "done" ? "x" : " "}] ${i.text}${i.status === "blocked" ? ` (blocked${i.blockedReason ? `: ${oneLine(i.blockedReason)}` : ""})` : i.status === "in_progress" ? " (in progress)" : ""}`).join("\n")}`);
  }
  const reply = replyText(run);
  if (reply) parts.push(`## Reply\n\n${reply}`);
  if (run.error) parts.push(`## Error\n\n${run.error}`);
  if (run.sources.length) parts.push(`## Sources\n\n${run.sources.map((s) => `- [${s.title ?? s.url}](${s.url})`).join("\n")}`);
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
  for (const it of conv.items) {
    if (it.kind === "user") {
      // An attachment is named, never included: its contents (an image, a file's text) stay in the chat.
      const att = it.attachments?.length ? `\n\n_Attached: ${it.attachments.map((x) => oneLine(x.label, 120)).join(", ")}_` : "";
      parts.push(`## You\n\n${it.text}${o.steps ? att : ""}`);
    } else if (it.kind === "run") {
      const run = runs[it.runId];
      if (!run) continue;
      const reply = replyText(run);
      const steps = o.steps ? stepsMarkdown(run) : "";
      if (reply || steps) parts.push([`## ${who}`, steps ? `<details><summary>${run.steps.filter((s) => s.kind === "tool").length} actions</summary>\n\n${steps}\n\n</details>` : "", reply].filter(Boolean).join("\n\n"));
    } else if (o.steps) parts.push(`> ${it.text}`);
  }
  return parts.join("\n\n") + "\n";
}

/** A file name made from a title: "Tidy my notes" becomes "tidy-my-notes.md". */
export function exportFileName(title: string | undefined, fallback = "chat"): string {
  const base = (title ?? "").normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").toLowerCase().slice(0, 60).replace(/^-+|-+$/g, "");
  return `${base || fallback}.md`;
}
