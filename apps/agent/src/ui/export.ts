// A chat or one run as Markdown, and the two ways out of the app: the clipboard and a `.md` file.
import type { Conversation, Run, Step } from "../core/types";
import { copyText, replyText } from "./copy";

type RunMap = Readonly<Record<string, Run | undefined>>;

export interface ExportOptions {
  /** Under each reply, list what the run did (its actions and their outcome). */
  steps?: boolean;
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
 * (`{ conv, runs }`). With `steps`, each reply is followed by what the run did.
 */
export function chatMarkdown(conv: Conversation | undefined, runs: RunMap, o?: ExportOptions): string;
export function chatMarkdown(state: { conv?: Conversation; runs: RunMap }, o?: ExportOptions): string;
export function chatMarkdown(a: Conversation | { conv?: Conversation; runs: RunMap } | undefined, b?: RunMap | ExportOptions, c?: ExportOptions): string {
  const isState = !!a && "runs" in a && !("items" in a);
  const conv = isState ? (a as { conv?: Conversation }).conv : (a as Conversation | undefined);
  const runs = (isState ? (a as { runs: RunMap }).runs : (b as RunMap | undefined)) ?? {};
  const o = (isState ? (b as ExportOptions | undefined) : c) ?? {};
  if (!conv) return "";
  const parts = [`# ${conv.title}`];
  for (const it of conv.items) {
    if (it.kind === "user") {
      const att = it.attachments?.length ? `\n\n_Attached: ${it.attachments.map((x) => x.label).join(", ")}_` : "";
      parts.push(`## You\n\n${it.text}${o.steps ? att : ""}`);
    } else if (it.kind === "run") {
      const run = runs[it.runId];
      if (!run) continue;
      const reply = replyText(run);
      const steps = o.steps ? stepsMarkdown(run) : "";
      if (reply || steps) parts.push(["## Agent", steps ? `<details><summary>${run.steps.filter((s) => s.kind === "tool").length} actions</summary>\n\n${steps}\n\n</details>` : "", reply].filter(Boolean).join("\n\n"));
    } else if (o.steps) parts.push(`> ${it.text}`);
  }
  return parts.join("\n\n") + "\n";
}

/** A file name made from a title: "Tidy my notes" becomes "tidy-my-notes.md". */
export function exportFileName(title: string | undefined, fallback = "chat"): string {
  const base = (title ?? "").normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").toLowerCase().slice(0, 60).replace(/^-+|-+$/g, "");
  return `${base || fallback}.md`;
}

/** Hand the person a text file to save. False when this frame cannot. */
export function downloadText(name: string, text: string, type = "text/markdown;charset=utf-8"): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

/** What an export did, in words for the composer's info or error line. */
export interface ExportOutcome { ok: boolean; message: string }

export async function copyMarkdown(md: string, what: string): Promise<ExportOutcome> {
  if (!md) return { ok: false, message: "There is nothing to export yet." };
  const ok = await copyText(md);
  return ok ? { ok, message: `Copied ${what} as Markdown.` } : { ok, message: `Could not copy ${what} to the clipboard.` };
}

export function downloadMarkdown(md: string, name: string, what: string): ExportOutcome {
  if (!md) return { ok: false, message: "There is nothing to export yet." };
  const ok = downloadText(name, md);
  return ok ? { ok, message: `Saved ${what} as ${name}.` } : { ok, message: `Could not save ${what} as a file here.` };
}
