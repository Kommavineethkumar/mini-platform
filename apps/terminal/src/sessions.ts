// Pure helpers for session lists (no DOM, no SDK): titles, status words, ordering, output slicing.
import type { PtySession, SidebarEntry } from "@mini/sdk";
import type { WidgetData } from "@mini/types";
import type { KinLink } from "@mini/types/sidebar";
import { agentSidebarState, agentTitle, parseAgent, statusText, type AgentInfo, type WatchedSession } from "./agents";
import { tidyPath, tildePath } from "@mini/kit/src/nativePath";
import { fileName } from "./paths";
import type { Work } from "./atwork/model";

export interface SessionView {
  id: string; title: string; cwd: string; pid?: number; ended: boolean; exitCode: number | null; startedAt?: number;
  /** Shell integration (host-tracked): the last command's exit code, whether one runs now, and the name a person gave. */
  lastExit?: number | null; running?: boolean; customName?: string;
  /** When the host saw that command start, and end once it has. */
  cmdFrom?: number; cmdTo?: number;
  /** The program the session runs, as the host reports it (`/bin/zsh`); used to quote dropped paths for that shell. */
  shell?: string;
  /** A coding agent running in the session; `title` is then the agent's, and `shellTitle` is what the session is called without it. */
  agent?: AgentInfo; shellTitle?: string;
  /** The program in the foreground (vim, ssh, ...) while it is not the shell; the title names it. */
  fg?: string;
  /** Labs, Sessions by what they are doing: what that is. `title` is then said from it, and `plain` is the title without the lab. */
  work?: Work; plain?: string;
}

export const basename = (p: string) => fileName(p) || p.slice(0, 1) || "/";

/** The "bash · " of a name the shell and its folder made: a narrow tab leaves it out. Empty for any other name. */
export function shellPrefix(v: SessionView | undefined): string {
  if (!v || v.customName || v.agent || !v.shell) return "";
  const lead = `${shellName(v.shell)} · `;
  return v.title.startsWith(lead) && v.title.length > lead.length ? lead : "";
}

/** `~/mini`-style short folder name for titles. */
export function shortCwd(cwd: string | undefined, home?: string): string {
  return cwd ? tildePath(cwd, home) : "";
}

const WINDOWS_SHELLS: Record<string, string> = { cmd: "Command Prompt", powershell: "PowerShell", pwsh: "PowerShell", wsl: "WSL" };

/** The name people know a shell by. Only a Windows program (`…\cmd.exe`) has a second name: `/bin/zsh` stays `zsh`. */
export function shellName(shell: string): string {
  const file = basename(shell);
  const bare = file.replace(/\.exe$/i, "");
  if (bare !== file && bare.toLowerCase() === "bash") return /\\git\\/i.test(shell) ? "Git Bash" : "Bash";
  return (bare !== file && WINDOWS_SHELLS[bare.toLowerCase()]) || bare;
}

/**
 * What a program set as the window title, as a tab should say it, or "" when it says nothing. On Windows the console sets the
 * title itself: `C:\WINDOWS\system32\cmd.exe` at the prompt (nothing the tab needs) and `C:\…\cmd.exe - npm run dev` while a
 * command runs (the command is the news). `Administrator:` is kept in front, since it matters.
 */
export function oscTitleShown(raw: string): string {
  const t = raw.trim();
  const m = /^((?:Administrator|Select):\s+)?(?:[A-Za-z]:\\[^"<>|?*]*\\)?(?:cmd|powershell|pwsh)\.exe\s*(?:-\s+(.+))?$/i.exec(t);
  if (!m) return t;
  const admin = /^admin/i.test(m[1] ?? "") ? "Administrator: " : "";
  return m[2] ? `${admin}${m[2].trim()}` : admin ? `${admin}${shellName(t.replace(/^\w+:\s+/, "").replace(/\s+$/, ""))}` : "";
}

/** The name of the program in the foreground, when it is not the shell and the host could tell. */
function foregroundName(s: PtySession): string | undefined {
  const name = s.foreground?.name;
  return typeof name === "string" && name.trim() ? name.trim().slice(0, 40) : undefined;
}

export function titleFor(s: PtySession): string {
  // A name the person gave wins; then the program in the foreground; then what the shell set (OSC 0/2); then shell · folder.
  if (typeof s.customName === "string" && s.customName.trim()) return s.customName.trim();
  if (typeof s.title === "string" && s.title.trim()) return s.title.trim();
  const fg = foregroundName(s);
  if (fg) return fg;
  const osc = typeof s.oscTitle === "string" ? oscTitleShown(s.oscTitle) : "";
  if (osc) return osc.slice(0, 80);
  const shell = s.shell ? shellName(String(s.shell)) : "shell";
  return s.cwd ? `${shell} · ${basename(String(s.cwd))}` : shell;
}

/**
 * The same session with this agent (or none). A name the person gave still wins; otherwise the agent's latest prompt or
 * summary, else its name, is the title while it runs. An ended session has no agent.
 */
export function withAgent(v: SessionView, agent: AgentInfo | null): SessionView {
  const { agent: _was, shellTitle, work: _work, plain, ...rest } = v;
  const own = shellTitle ?? plain ?? v.title;
  if (!agent || v.ended) return { ...rest, title: own };
  return { ...rest, title: v.customName?.trim() || agentTitle(agent), agent, shellTitle: own };
}

/** `agents: false` (the person turned recognition off) ignores what the host says about agents. */
export function toView(s: PtySession, opts: { agents?: boolean } = {}): SessionView {
  const agent = opts.agents === false ? null : parseAgent(s.agent);
  return agent ? withAgent(plainView(s), agent) : plainView(s);
}

function plainView(s: PtySession): SessionView {
  const ended = s.status === "exited" || s.status === "ended" || (s.exitCode !== undefined && s.exitCode !== null && s.status !== "running");
  const at = Number(s.startedAt ?? s.createdAt ?? 0);
  const fg = foregroundName(s);
  return {
    id: s.id, title: titleFor(s), cwd: tidyPath(String(s.cwd ?? "")), pid: typeof s.pid === "number" ? s.pid : undefined, ended, exitCode: typeof s.exitCode === "number" ? s.exitCode : null, ...(at > 0 ? { startedAt: at } : {}),
    ...(typeof s.lastExitCode === "number" ? { lastExit: s.lastExitCode } : {}),
    ...(s.commandRunning === true ? { running: true } : {}),
    ...(typeof s.commandStartedAt === "number" ? { cmdFrom: s.commandStartedAt } : {}),
    ...(typeof s.commandEndedAt === "number" ? { cmdTo: s.commandEndedAt } : {}),
    ...(fg ? { fg } : {}),
    ...(typeof s.customName === "string" && s.customName ? { customName: s.customName } : {}),
    ...(typeof s.shell === "string" && s.shell ? { shell: s.shell } : {}),
  };
}

/** What a session is called apart from what it is doing: the name a person gave, else (with the lab) its folder. */
const placeName = (v: SessionView): string => (v.work ? v.customName?.trim() || basename(v.cwd) || v.title : v.shellTitle ?? v.title);

/** A session that ran at least this long (ms) and ended while you were looking elsewhere is worth an alert in the top bar (AK18). */
export const ALERT_MIN_RUN_MS = 30_000;

/**
 * What to tell the host when a shell ends (`mini.activities.trigger`). The manifest's `topbar.activities` decides how it looks and
 * whether it shows (Do Not Disturb, mute and the limits are the host's). Nothing when you were looking at Terminal, when the
 * session was short, or when its start is unknown: an alert for what you just saw happen is noise.
 */
export function endedAlert(v: SessionView | undefined, code: number | null, now: number, looking: boolean) {
  if (!v || looking || !v.startedAt || now - v.startedAt < ALERT_MIN_RUN_MS) return null;
  // What it did last is over too: the shell goes by its own name, or its folder.
  const title = (v.work ? placeName(v) : v.title).slice(0, 60);
  return {
    name: "session.ended",
    data: { title, exit: code === null ? "signal" : code, ran: Math.round((now - v.startedAt) / 1000) },
    // An older host has no proactive activities: the single line it can show.
    fallback: { title: `${title} ended`, priority: (code === 0 ? "normal" : "high") as "normal" | "high" },
  };
}

/** "under a minute", "12 min", "3 h", "2 days". */
function howLong(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000), h = Math.floor(min / 60);
  return min < 1 ? "under a minute" : min < 60 ? `${min} min` : h < 48 ? `${h} h` : `${Math.floor(h / 24)} days`;
}
type WidgetTint = "agent" | "ok" | "warn" | "danger";
/** What a session is doing, for a widget row: `rank` puts what waits for the person first, then what failed, runs, finished, is idle, ended. */
function widgetState(v: SessionView, now: number): { rank: number; words: string; badge?: string; tint?: WidgetTint } {
  const forLong = v.startedAt ? `open ${howLong(now - v.startedAt)}` : "";
  if (v.ended) return typeof v.exitCode === "number" && v.exitCode !== 0 ? { rank: 5, words: `Ended with an error (exit code ${v.exitCode})`, badge: "Ended" } : { rank: 5, words: "Ended", badge: "Ended" };
  if (v.agent) {
    const a = v.agent, words = [agentLine(a), a.since ? howLong(now - a.since) : ""].filter(Boolean).join(" · ");
    if (a.status === "waiting") return { rank: 0, words, badge: "Needs you", tint: "warn" };
    if (a.status === "failed") return { rank: 1, words, badge: "Failed", tint: "danger" };
    if (a.status === "working") return { rank: 2, words, badge: "Working", tint: "agent" };
    if (a.status === "done") return { rank: 3, words, badge: "Finished", tint: "ok" };
    return { rank: 4, words };
  }
  if (v.work) {
    // Labs, at work: the title says what it is, so here is only for how long.
    const w = v.work, ago = w.at === null ? "" : howLong(now - w.at);
    if (w.state === "running" || w.state === "up") return { rank: 2, words: ago && `Running for ${ago}`, badge: "Running", tint: "ok" };
    if (w.state === "failed") return { rank: 1, words: ago && `${ago} ago`, badge: "Failed", tint: "danger" };
    return { rank: 4, words: w.state === "idle" ? ["Ready", forLong].filter(Boolean).join(" · ") : ago && `${ago} ago` };
  }
  // The host names the program and not when it started, so the time is the session's.
  if (v.fg || v.running) return { rank: 2, words: [v.fg ? `Running ${v.fg}` : "Running a command", forLong].filter(Boolean).join(" · "), badge: "Running", tint: "ok" };
  if (typeof v.lastExit === "number" && v.lastExit !== 0) return { rank: 1, words: `Last command failed (exit code ${v.lastExit})`, badge: "Failed", tint: "danger" };
  return { rank: 4, words: ["Ready", forLong].filter(Boolean).join(" · ") };
}

/** The terminal sessions as a widget list (AK8): what each is doing and for how long, the ones that wait for the person first, with a button for a new one. */
export function sessionsWidget(list: PtySession[], now = Date.now(), opts: { agents?: boolean } = {}, views: SessionView[] = list.map((s) => toView(s, opts))): WidgetData {
  const title = "Terminals", fresh = { id: "terminal.start.v1", label: "New session", icon: "plus", input: {}, done: "Session started" };
  const home = { text: "Open Terminal", open: { app: "dev.mini.terminal", view: "main" } };
  const rows = views.map((v, i) => ({ v, i, state: widgetState(v, now) })).sort((a, b) => a.state.rank - b.state.rank || a.i - b.i);
  if (!rows.length) return { kind: "empty", title, updatedAt: now, empty: { text: "No terminal is open." }, actions: [fresh], footer: home, glance: { text: "No sessions", icon: "term" } };
  const waits = rows.filter((r) => r.state.rank === 0).length, busy = rows.filter((r) => r.state.rank === 2).length, open = rows.filter((r) => !r.v.ended).length;
  const need = `${waits > 99 ? "99+" : waits} ${waits === 1 ? "needs" : "need"} you`;
  return {
    kind: "list", title, updatedAt: now, ...(waits ? { value: waits, subtitle: waits === 1 ? "needs you" : "need you" } : busy ? { value: busy, subtitle: "running" } : { value: open, subtitle: "open" }),
    items: rows.slice(0, 8).map(({ v, state }) => ({
      // A shell that names itself after its prompt ("me@host: ~/work") goes by its folder: the start of the prompt fills a small card.
      id: v.id, title: /^[^\s@]+@[^\s:]+:/.test(v.title) && v.cwd ? basename(v.cwd) || v.title : v.title, subtitle: [state.words, v.cwd].filter(Boolean).join(" · "), icon: v.agent ? "agent" : "term",
      ...(state.badge ? { badge: state.badge } : {}), ...(state.tint ? { tint: state.tint } : {}),
      open: { app: "dev.mini.terminal", view: "main", params: { sessionId: v.id } },
    })),
    actions: [fresh], footer: home,
    glance: waits ? { text: need, icon: "term", tint: "warn" } : { text: busy ? `${busy} running` : `${open} open`, icon: "term" },
  };
}

/** Running sessions first, then ended ones; stable by creation order. */
export function orderSessions(list: PtySession[], opts: { agents?: boolean } = {}): SessionView[] {
  return list.map((s, i) => ({ v: toView(s, opts), i, at: Number(s.startedAt ?? s.createdAt ?? 0) })).sort((a, b) => Number(a.v.ended) - Number(b.v.ended) || a.at - b.at || a.i - b.i).map((x) => x.v);
}

/** When a session started, short: the time today, the day before that. */
function startedText(at: number, now: number): string {
  const d = new Date(at);
  return d.toDateString() === new Date(now).toDateString()
    ? `Started ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`
    : `Started ${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
}

/** What the agent is doing, without its name (the row's title or its tab says who): "Waiting for permission: Bash". */
function agentLine(a: AgentInfo): string {
  const t = statusText(a).slice(a.label.length + 1).replace(/^(?:is|was) /, "");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/**
 * The side list's quiet second line, in words; the process id and exit code live in the row's tooltip (`rowTip`). `inView`:
 * its pane is on the screen now. `serving`: where its running command serves (servers.tsx). `pane`: its place in a split tab, which tells panes with one name apart.
 */
export function subline(v: SessionView, inView: boolean, pane?: number, now = Date.now(), serving?: string): string {
  const state = v.ended ? (typeof v.exitCode === "number" && v.exitCode !== 0 ? "Ended with an error" : "Ended")
    : v.agent ? agentLine(v.agent)
    : serving ? `Serving ${serving}`
    : v.fg ? `Running ${v.fg}` : v.running ? "Running a command" : typeof v.lastExit === "number" && v.lastExit !== 0 ? "Last command failed"
    : inView ? "In view" : v.startedAt ? startedText(v.startedAt, now) : "Background";
  return pane ? `Pane ${pane} · ${state}` : state;
}

/** The side-list row's tooltip: the title, then the process id and exit code when they are known. */
export function rowTip(v: SessionView): string {
  const code = v.ended ? v.exitCode : v.lastExit;
  return [v.title, v.pid ? `process ${v.pid}` : "", typeof code === "number" ? `exit code ${code}` : ""].filter(Boolean).join(" · ");
}

/** The dot's state: ended, failed last command, running a command, or idle. */
export function dotState(v: SessionView | undefined): "ended" | "failed" | "busy" | "idle" {
  if (!v || v.ended) return "ended";
  if (v.work) return v.work.state === "running" ? "busy" : v.work.state === "failed" ? "failed" : "idle";
  if (v.running) return "busy";
  if (typeof v.lastExit === "number" && v.lastExit !== 0) return "failed";
  return "idle";
}

/** The Sessions list in the order of the tabs and their panes (`shown`), so a split tab's sessions stand together; the rest follow. */
export function inTabOrder(sessions: readonly SessionView[], shown: readonly string[]): SessionView[] {
  const at = new Map(shown.map((id, i) => [id, i]));
  return [...sessions].sort((a, b) => (at.get(a.id) ?? shown.length) - (at.get(b.id) ?? shown.length));
}

/** A tab's name in words: what its dot, its marks and its count draw, and not the close button inside it. */
export function tabSaid(t: { name: string; sessions: number; state: ReturnType<typeof dotState>; agent: string; broadcast: boolean; bell: boolean; repeats?: boolean; recording?: boolean; project?: string }): string {
  return [
    t.name,
    t.sessions > 1 ? `${t.sessions} sessions` : "",
    t.agent || { ended: "ended", failed: "last command failed", busy: "running a command", idle: "" }[t.state],
    t.repeats ? "repeats on save" : "",
    t.recording ? "recording" : "",
    t.broadcast ? "typing goes to every pane" : "",
    t.bell ? "rang the bell" : "",
    t.project,
  ].filter(Boolean).join(", ");
}

/** The side row's dot: an agent's own state while one runs (it would otherwise pulse as one long command), else the shell's. */
export function rowState(v: SessionView): ReturnType<typeof dotState> | "waiting" {
  if (!v.agent || v.ended || v.agent.status === "unknown") return dotState(v);
  return v.agent.status === "waiting" ? "waiting" : v.agent.status === "failed" ? "failed" : v.agent.status === "working" ? "busy" : "idle";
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
export function explainIntent(selection: string, title: string, cwd?: string, lastExit?: number | null, covered = false) {
  // The folder (OSC 7) and the title are set by whatever runs in the terminal: no control characters, and a bounded length.
  const clean = (v: string, max: number) => v.replace(/\p{Cc}+/gu, " ").trim().slice(0, max);
  const folder = cwd ? clean(cwd, 200) : "";
  title = clean(title, 80);
  const exit = typeof lastExit === "number" && Number.isInteger(lastExit) ? ` The last command exited with code ${lastExit}.` : "";
  return {
    intent: "ask.agent" as const,
    data: {
      prompt: `Explain this output from my terminal (${title}${folder ? `, in ${folder}` : ""}) and tell me what to do next.${exit}${covered ? " What looked like a secret is covered." : ""}`,
      attachments: [{ kind: "terminal", title, text: selection.replace(/\n+$/, "").slice(0, 40_000) }],
    },
  };
}

/** The title most shells set at each prompt: "ana@laptop: ~/work/site". */
const PROMPT_TITLE = /^[^\s@:]+@[^\s:]+:\s*(\S.*)$/u;

/**
 * A session's name in Mini's sidebar. A prompt's title is too long there and starts the same for every session, so its row says
 * the folder, and the program that runs in it: "site", "site · node". Any other title stays as it is.
 */
export function rowName(v: SessionView): string {
  if (v.work) return v.title;
  const at = v.agent || v.customName ? null : PROMPT_TITLE.exec(v.title)?.[1]?.trim();
  if (!at) return v.title;
  const folder = at === "/" || at === "~" ? at : basename(at.replace(/[\\/]+$/, "")) || at;
  return v.fg ? `${folder} · ${v.fg}` : folder;
}

/**
 * Running sessions as entries for Mini's sidebar (`shell.sidebar`, kind `session`). A session with a coding agent is
 * flagged like a chat in the Agent app: `agent`, `loading` while it works, `unread` while it waits for the person or
 * (`unseen`) finished while its tab was not being looked at. `placed` says which tab a session is in, so a row reads as its tab
 * does: the tab's name and number, and the pane when the tab is split.
 */
export function sidebarEntries(list: SessionView[], activeId: string | null, unseen: ReadonlySet<string> = new Set(), openedFrom: (id: string) => KinLink | undefined = () => undefined, placed: (id: string) => { name: string; dup: number; pane?: number } | undefined = () => undefined): SidebarEntry[] {
  const running = list.filter((v) => !v.ended), names = running.map((v) => {
    const at = placed(v.id), own = rowName(v);
    if (!at) return own;
    const name = at.pane ? own : at.name;
    return `${name}${at.dup && at.name === name ? ` ${at.dup}` : ""}${at.pane ? ` · Pane ${at.pane}` : ""}`;
  });
  const twice = (name: string) => names.indexOf(name) !== names.lastIndexOf(name);
  return running.map((v, i) => {
    const name = names[i] ?? v.title;
    // Kin (round ninety-three, src/kinStarted.ts): the row in another app that started this session, ids only.
    const from = openedFrom(v.id);
    return {
      id: v.id,
      kind: "session" as const,
      // Names that are the same are counted, as on the tabs.
      title: twice(name) ? `${name} ${names.slice(0, i + 1).filter((n) => n === name).length}` : name,
      ...(v.cwd ? { subtitle: v.cwd } : {}),
      ...(v.startedAt ? { openedAt: v.startedAt } : {}),
      state: { active: v.id === activeId, ...(v.agent ? agentSidebarState(v.agent, unseen.has(v.id)) : v.work?.state === "running" ? { loading: true } : {}) },
      ...(from ? { from: [from] } : {}),
    };
  });
}

/** The same list with one session's agent replaced (the host's `pty.agent` event), or the list itself when nothing changes. */
export function applyAgent(list: SessionView[], id: string, agent: AgentInfo | null): SessionView[] {
  const was = list.find((v) => v.id === id);
  if (!was || (!agent && !was.agent)) return list;
  return list.map((v) => (v === was ? withAgent(v, agent) : v));
}

/**
 * What to say when a prompt jump has nowhere to go because the session has no marked prompts. With shell integration off
 * the answer is the setting; with it on, the session predates it (or runs a shell it has no hooks for).
 */
export const promptJumpHint = (integration: boolean): string =>
  integration
    ? "No prompts are marked in this session yet. Sessions opened before shell integration was on pick it up when you reopen them."
    : "Prompt jumps need shell integration. Turn it on in Terminal's settings, then open a new session.";

/** Whether two sessions show the same agent, in the same state (so a poll that changes nothing repaints nothing). */
export const sameAgent = (a: SessionView, b: SessionView): boolean => a.shellTitle === b.shellTitle && JSON.stringify(a.agent ?? null) === JSON.stringify(b.agent ?? null);

/** What the watcher (`watchAgents`) needs to know about each session: `front` are the sessions of the tab in front. */
export function watched(list: readonly SessionView[], front: ReadonlySet<string>, looking: boolean): WatchedSession[] {
  return list.map((v) => ({ id: v.id, name: placeName(v), agent: v.agent ?? null, front: front.has(v.id), viewed: looking && front.has(v.id) }));
}

/**
 * Kin (CONTRACT § 3.8 `open.url`): the data for a link followed in session `id`. It names the session's sidebar row as
 * `kinFrom` only while that row is listed (a live session), so the tab the Browser opens reads "Opened from" it. Who sent it
 * is stamped by the host, never by the Terminal. Pure.
 */
export function linkData(url: string, id: string | null, list: readonly SessionView[]): { url: string; kinFrom?: string } {
  return id && list.some((v) => v.id === id && !v.ended) ? { url, kinFrom: id } : { url };
}
