// Pure helpers for session lists (no DOM, no SDK): titles, status words, ordering, output slicing.
import type { PtySession, SidebarEntry } from "@mini/sdk";

export interface SessionView {
  id: string; title: string; cwd: string; pid?: number; ended: boolean; exitCode: number | null; startedAt?: number;
  /** Shell integration (host-tracked): the last command's exit code, whether one runs now, and the name a person gave. */
  lastExit?: number | null; running?: boolean; customName?: string;
  /** The program the session runs, as the host reports it (`/bin/zsh`); used to quote dropped paths for that shell. */
  shell?: string;
}

export const basename = (p: string) => p.replace(/\/+$/, "").split("/").pop() || "/";

/** `~/mini`-style short folder name for titles. */
export function shortCwd(cwd: string | undefined, home?: string): string {
  if (!cwd) return "";
  if (home && (cwd === home || cwd.startsWith(`${home}/`))) return `~${cwd.slice(home.length)}`;
  return cwd;
}

export function titleFor(s: PtySession): string {
  // A name the person gave wins; then what the shell set (OSC 0/2); then shell · folder.
  if (typeof s.customName === "string" && s.customName.trim()) return s.customName.trim();
  if (typeof s.title === "string" && s.title.trim()) return s.title.trim();
  if (typeof s.oscTitle === "string" && s.oscTitle.trim()) return s.oscTitle.trim().slice(0, 80);
  const shell = s.shell ? basename(String(s.shell)) : "shell";
  return s.cwd ? `${shell} · ${basename(String(s.cwd))}` : shell;
}

export function toView(s: PtySession): SessionView {
  const ended = s.status === "exited" || s.status === "ended" || (s.exitCode !== undefined && s.exitCode !== null && s.status !== "running");
  const at = Number(s.startedAt ?? s.createdAt ?? 0);
  return {
    id: s.id, title: titleFor(s), cwd: String(s.cwd ?? ""), pid: typeof s.pid === "number" ? s.pid : undefined, ended, exitCode: typeof s.exitCode === "number" ? s.exitCode : null, ...(at > 0 ? { startedAt: at } : {}),
    ...(typeof s.lastExitCode === "number" ? { lastExit: s.lastExitCode } : {}),
    ...(s.commandRunning === true ? { running: true } : {}),
    ...(typeof s.customName === "string" && s.customName ? { customName: s.customName } : {}),
    ...(typeof s.shell === "string" && s.shell ? { shell: s.shell } : {}),
  };
}

/** A session that ran at least this long (ms) and ended while you were looking elsewhere is worth an alert in the top bar (AK18). */
export const ALERT_MIN_RUN_MS = 30_000;

/**
 * What to tell the host when a shell ends (`mini.activities.trigger`). The manifest's `topbar.activities` decides how it looks and
 * whether it shows (Do Not Disturb, mute and the limits are the host's). Nothing when you were looking at Terminal, when the
 * session was short, or when its start is unknown: an alert for what you just saw happen is noise.
 */
export function endedAlert(v: SessionView | undefined, code: number | null, now: number, looking: boolean) {
  if (!v || looking || !v.startedAt || now - v.startedAt < ALERT_MIN_RUN_MS) return null;
  const title = v.title.slice(0, 60);
  return {
    name: "session.ended",
    data: { title, exit: code === null ? "signal" : code, ran: Math.round((now - v.startedAt) / 1000) },
    // An older host has no proactive activities: the single line it can show.
    fallback: { title: `${title} ended`, priority: (code === 0 ? "normal" : "high") as "normal" | "high" },
  };
}

/** The running shells as a widget list (AK8): title, folder and when each started. Ended sessions are not "running", so they are left out. */
export function sessionsWidget(list: PtySession[], now = Date.now()) {
  const running = list.map(toView).filter((v) => !v.ended);
  if (!running.length) return { kind: "empty" as const, title: "Running sessions", updatedAt: now, empty: { text: "No shells are running." } };
  return {
    kind: "list" as const, title: "Running sessions", subtitle: `${running.length} running`, updatedAt: now,
    items: running.slice(0, 8).map((v) => ({ id: v.id, title: v.title, ...(v.cwd ? { subtitle: v.cwd } : {}), icon: "term", ...(v.startedAt ? { time: v.startedAt } : {}), open: { app: "dev.mini.terminal", view: "main" } })),
    footer: { text: "Open Terminal", open: { app: "dev.mini.terminal", view: "main" } },
  };
}

/** Running sessions first, then ended ones; stable by creation order. */
export function orderSessions(list: PtySession[]): SessionView[] {
  return list.map((s, i) => ({ v: toView(s), i, at: Number(s.startedAt ?? s.createdAt ?? 0) })).sort((a, b) => Number(a.v.ended) - Number(b.v.ended) || a.at - b.at || a.i - b.i).map((x) => x.v);
}

export function subline(v: SessionView, active: boolean): string {
  if (v.ended) return `Ended${v.exitCode !== null ? ` · exit ${v.exitCode}` : ""}`;
  const state = v.running ? "Running a command" : typeof v.lastExit === "number" && v.lastExit !== 0 ? `Last command failed (${v.lastExit})` : active ? "In view" : "Background";
  return `${state}${v.pid ? ` · pid ${v.pid}` : ""}`;
}

/** The dot's state: ended, failed last command, running a command, or idle. */
export function dotState(v: SessionView | undefined): "ended" | "failed" | "busy" | "idle" {
  if (!v || v.ended) return "ended";
  if (v.running) return "busy";
  if (typeof v.lastExit === "number" && v.lastExit !== 0) return "failed";
  return "idle";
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

/**
 * "Explain this error": the selection as an `ask.agent` intent (CONTRACT § 3.8). The output goes as a terminal
 * attachment (context for the model, shown as a chip) and the prompt is prefilled, not sent.
 */
export function explainIntent(selection: string, title: string) {
  return {
    intent: "ask.agent" as const,
    data: {
      prompt: `Explain this output from my terminal (${title}) and tell me what to do next.`,
      attachments: [{ kind: "terminal", title, text: selection.replace(/\n+$/, "").slice(0, 40_000) }],
    },
  };
}

/** Running sessions as entries for Mini's sidebar (`shell.sidebar`, kind `session`). */
export function sidebarEntries(list: SessionView[], activeId: string | null): SidebarEntry[] {
  return list.filter((v) => !v.ended).map((v) => ({
    id: v.id,
    kind: "session" as const,
    title: v.title,
    ...(v.cwd ? { subtitle: v.cwd } : {}),
    ...(v.startedAt ? { openedAt: v.startedAt } : {}),
    state: { active: v.id === activeId },
  }));
}

/**
 * Kin (CONTRACT § 3.8 `open.url`): the data for a link followed in session `id`. It names the session's sidebar row as
 * `kinFrom` only while that row is listed (a live session), so the tab the Browser opens reads "Opened from" it. Who sent it
 * is stamped by the host, never by the Terminal. Pure.
 */
export function linkData(url: string, id: string | null, list: readonly SessionView[]): { url: string; kinFrom?: string } {
  return id && list.some((v) => v.id === id && !v.ended) ? { url, kinFrom: id } : { url };
}
