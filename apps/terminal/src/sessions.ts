// Pure helpers for session lists (no DOM, no SDK): titles, status words, ordering, output slicing.
import type { PtySession } from "@mini/sdk";

export interface SessionView {
  id: string; title: string; cwd: string; pid?: number; ended: boolean; exitCode: number | null;
}

export const basename = (p: string) => p.replace(/\/+$/, "").split("/").pop() || "/";

/** `~/mini`-style short folder name for titles. */
export function shortCwd(cwd: string | undefined, home?: string): string {
  if (!cwd) return "";
  if (home && (cwd === home || cwd.startsWith(home + "/"))) return "~" + cwd.slice(home.length);
  return cwd;
}

export function titleFor(s: PtySession): string {
  if (typeof s.title === "string" && s.title.trim()) return s.title.trim();
  const shell = s.shell ? basename(String(s.shell)) : "shell";
  return s.cwd ? `${shell} · ${basename(String(s.cwd))}` : shell;
}

export function toView(s: PtySession): SessionView {
  const ended = s.status === "exited" || s.status === "ended" || (s.exitCode !== undefined && s.exitCode !== null && s.status !== "running");
  return { id: s.id, title: titleFor(s), cwd: String(s.cwd ?? ""), pid: typeof s.pid === "number" ? s.pid : undefined, ended, exitCode: typeof s.exitCode === "number" ? s.exitCode : null };
}

/** Running sessions first, then ended ones; stable by creation order. */
export function orderSessions(list: PtySession[]): SessionView[] {
  return list.map((s, i) => ({ v: toView(s), i, at: Number(s.startedAt ?? s.createdAt ?? 0) })).sort((a, b) => Number(a.v.ended) - Number(b.v.ended) || a.at - b.at || a.i - b.i).map((x) => x.v);
}

export function subline(v: SessionView, active: boolean): string {
  if (v.ended) return `Ended${v.exitCode !== null ? ` · exit ${v.exitCode}` : ""}`;
  return `${active ? "In view" : "Background"}${v.pid ? ` · pid ${v.pid}` : ""}`;
}

/** Last `n` lines of a text block, trailing blank lines removed. */
export function lastLines(text: string, n: number): string {
  const lines = text.replace(/\s+$/, "").split("\n");
  return lines.slice(Math.max(0, lines.length - n)).join("\n");
}

/** Prompt text handed to the agent for a selection. */
export function agentPrompt(selection: string, title: string): string {
  return `Here is some output from my terminal (${title}). Explain it and tell me what to do next:\n\n\`\`\`\n${selection.replace(/\n+$/, "")}\n\`\`\``;
}
