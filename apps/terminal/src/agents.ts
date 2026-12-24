// Coding agents running inside terminal sessions (Claude Code, Codex, Gemini CLI and so on): reading what the host says
// about one, how it is named and drawn, and when to tell the person. Pure (no DOM, no SDK), so it is unit-tested.
// The host may be older than this app: every reader here treats a missing or odd value as "no agent" or a safe default.

export const AGENT_STATUSES = ["working", "waiting", "done", "failed", "cancelled"] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];
export const AGENT_REASONS = ["permission", "question", "input"] as const;
export type AgentReason = (typeof AGENT_REASONS)[number];

/** Name and a two-letter mark per agent. Marks are plain monograms: no logos, no brand artwork. */
export const AGENTS = {
  claude: { label: "Claude Code", mark: "CC" },
  codex: { label: "Codex", mark: "CX" },
  gemini: { label: "Gemini CLI", mark: "GE" },
  opencode: { label: "OpenCode", mark: "OC" },
  amp: { label: "Amp", mark: "AM" },
  copilot: { label: "Copilot", mark: "CP" },
  cursor: { label: "Cursor", mark: "CU" },
  aider: { label: "Aider", mark: "AI" },
  goose: { label: "Goose", mark: "GO" },
  droid: { label: "Droid", mark: "DR" },
  pi: { label: "Pi", mark: "PI" },
  auggie: { label: "Auggie", mark: "AU" },
  kiro: { label: "Kiro", mark: "KI" },
  grok: { label: "Grok", mark: "GR" },
  unknown: { label: "Agent", mark: "AG" },
} as const satisfies Record<string, { label: string; mark: string }>;
export type AgentId = keyof typeof AGENTS;
/** The agents a person can map a pattern to (everything but the catch-all). */
export const KNOWN_AGENT_IDS = (Object.keys(AGENTS) as AgentId[]).filter((id) => id !== "unknown");

const isAgentId = (v: unknown): v is AgentId => typeof v === "string" && Object.hasOwn(AGENTS, v);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(v: unknown, ok: readonly T[]): T | null => (typeof v === "string" && (ok as readonly string[]).includes(v) ? (v as T) : null);
/** One line of text from the host: control characters out, runs of space folded, trimmed, capped; nothing left is `null`. */
const text = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const t = v.replace(/[\p{Cc}\s]+/gu, " ").trim().slice(0, max).trim();
  return t || null;
};
const time = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

export interface AgentInfo {
  id: AgentId;
  label: string;
  mark: string;
  /** `unknown`: a status this app does not know (a newer host). Shown without a state and never alerted. */
  status: AgentStatus | "unknown";
  reason: AgentReason | null;
  title: string | null;
  tool: string | null;
  detail: string | null;
  error: string | null;
  /** False: recognised by its command name only, so `status` is the host's best guess. */
  rich: boolean;
  /** Milliseconds: when `status` last changed, and when the agent was first seen. 0 when the host did not say. */
  since: number;
  startedAt: number;
}

/** The host's `agent` value, checked. Absent, null or malformed is `null` (no agent); it never throws. */
export function parseAgent(raw: unknown): AgentInfo | null {
  if (!isRecord(raw)) return null;
  const id: AgentId = isAgentId(raw.id) ? raw.id : "unknown";
  const since = time(raw.since);
  return {
    id,
    label: text(raw.label, 40) ?? AGENTS[id].label,
    mark: AGENTS[id].mark,
    status: oneOf(raw.status, AGENT_STATUSES) ?? "unknown",
    reason: oneOf(raw.reason, AGENT_REASONS),
    title: text(raw.title, 80),
    tool: text(raw.tool, 60),
    detail: text(raw.detail, 200),
    error: text(raw.error, 200),
    rich: raw.rich === true,
    since,
    startedAt: time(raw.startedAt) || since,
  };
}

/** What a tab or sidebar row is called while an agent runs in it: its latest prompt or summary, else its name. */
export const agentTitle = (a: AgentInfo): string => a.title ?? a.label;

/** The state in words. This is the accessible name of the tab's status mark, so it never relies on colour. */
export function statusText(a: AgentInfo): string {
  const tool = a.tool ? `: ${a.tool}` : "";
  switch (a.status) {
    case "working": return `${a.label} is working${tool}`;
    case "waiting":
      if (a.reason === "permission") return `${a.label} is waiting for permission${tool}`;
      if (a.reason === "question") return `${a.label} is waiting for your answer`;
      if (a.reason === "input") return `${a.label} is waiting for your input`;
      return `${a.label} needs you`;
    case "done": return `${a.label} finished`;
    case "failed": return `${a.label} failed${a.error ? `: ${a.error}` : ""}`;
    case "cancelled": return `${a.label} was stopped`;
    default: return `${a.label} is running`;
  }
}

/** The tooltip: the state, then what it is about when the agent said. */
export const agentTooltip = (a: AgentInfo): string => [statusText(a), a.detail].filter(Boolean).join(" · ");

export type TabAgentStatus = AgentStatus | "idle";
/** What the tab draws. A finished turn shows its check only until the tab has been looked at. */
export function tabStatus(a: AgentInfo, unseen: boolean): TabAgentStatus {
  if (a.status === "unknown") return "idle";
  if (a.status === "done" && !unseen) return "idle";
  return a.status;
}

const RANK: Record<TabAgentStatus, number> = { waiting: 5, failed: 4, working: 3, done: 2, cancelled: 1, idle: 0 };

export interface TabAgent {
  agent: AgentInfo;
  status: TabAgentStatus;
  /** The status in words: the accessible name of the tab's mark. */
  text: string;
  /** The same with what is being waited on, for the tooltip. */
  tip: string;
}

/**
 * The agent a tab shows. A tab can hold several panes, each with its own agent: the one that most needs the person wins
 * (waiting, then failed, working, finished and not yet looked at, stopped), and the first pane wins a tie.
 */
export function tabAgent(panes: readonly { agent: AgentInfo | null | undefined; unseen: boolean }[]): TabAgent | null {
  let best: TabAgent | null = null;
  for (const p of panes) {
    if (!p.agent) continue;
    const status = tabStatus(p.agent, p.unseen);
    if (!best || RANK[status] > RANK[best.status]) best = { agent: p.agent, status, text: statusText(p.agent), tip: agentTooltip(p.agent) };
  }
  return best;
}

/** The sidebar row's flags, the way the Agent app sets them for a chat: no badge, `unread` for "needs you". */
export function agentSidebarState(a: AgentInfo, unseen: boolean): { agent: true; loading?: true; unread?: true; asks: boolean } {
  return {
    agent: true,
    ...(a.status === "working" ? { loading: true as const } : {}),
    ...(a.status === "waiting" || unseen ? { unread: true as const } : {}),
    // Says which `unread` this is: the agent asks the person, or only a finished turn nobody looked at (orca-attention-session).
    asks: a.status === "waiting",
  };
}

/** The agent as other apps see it (`terminal.sessions.v1`). */
export const agentSummary = (a: AgentInfo) => ({ id: a.id, label: a.label, status: a.status, reason: a.reason, title: a.title });

// ------------------------------------------------------------------ alerts

/** A finished turn shorter than this does not alert while its tab is the one in front: quick replies should not nag. */
export const DONE_MIN_TURN_MS = 10_000;
const SENT_MAX = 64;

export type AgentAlertName = "agent.waiting" | "agent.done" | "agent.failed";
export interface AgentAlert {
  name: AgentAlertName;
  /** Session id and `since`: one alert per transition. */
  key: string;
  /** `session` is its name, as the alert says it; `sessionId` is where its Show button goes. */
  data: { agent: string; session: string; what: string; sessionId: string };
  /** An older host has no proactive activities: the single line it can show. */
  fallback: { title: string; priority: "normal" | "high" };
}

interface Memo { status: AgentInfo["status"]; since: number; turnFrom: number; unseen: boolean; alerted: string | null }
export interface AgentWatch {
  memos: Readonly<Record<string, Memo>>;
  /** Keys already alerted (the newest few), so a transition never alerts twice even if its session was forgotten between. */
  sent: readonly string[];
}
export const NO_WATCH: AgentWatch = { memos: {}, sent: [] };

export interface WatchedSession {
  id: string;
  /** The session's own name (custom name or shell and folder), for the alert. */
  name: string;
  agent: AgentInfo | null;
  /** The person is looking at this session now: Terminal is on screen and the session is in the tab in front. */
  viewed: boolean;
  /** The session is in the tab in front, whether or not Terminal is on screen. */
  front: boolean;
}
export interface NotifyPrefs { waiting: boolean; done: boolean }

/** What the alert says under its title: what is being waited on, or what finished. */
export function alertBody(a: AgentInfo): string {
  if (a.status === "waiting") {
    if (a.reason === "permission") return `Permission needed${a.tool ? `: ${a.tool}` : ""}`;
    if (a.reason === "question") return a.detail ?? "Has a question for you";
    if (a.reason === "input") return a.detail ?? "Waiting for your input";
    return a.detail ?? a.title ?? "Needs you";
  }
  if (a.status === "failed") return a.error ?? a.detail ?? a.title ?? "Stopped with an error";
  return a.title ?? a.detail ?? "Finished";
}

const alertName = (s: AgentInfo["status"]): AgentAlertName | null => (s === "waiting" ? "agent.waiting" : s === "done" ? "agent.done" : s === "failed" ? "agent.failed" : null);
const alertTitle = (a: AgentInfo): string => (a.status === "waiting" ? `${a.label} needs you` : a.status === "failed" ? `${a.label} failed` : `${a.label} finished`);
const isUnseen = (m: Memo | undefined): boolean => !!m?.unseen;

/** Sessions whose agent finished, failed or was stopped while nobody was looking, and have not been looked at since. */
export const unseenIds = (w: AgentWatch): string[] => Object.keys(w.memos).filter((id) => isUnseen(w.memos[id]));

/**
 * One look at every session's agent: remembers each state, and says which alerts to raise and which no longer apply.
 *
 * - `waiting` alerts at once; `failed` alerts; `done` alerts when the turn took at least `DONE_MIN_TURN_MS` or its tab is
 *   not the one in front. None alert while the person is looking at the session, or with that notification turned off.
 * - A state first met already finished (Terminal opened after the fact) does not alert: nobody was waiting on it here.
 * - `withdrawn` lists alerts whose agent went back to work or left. Mini's alerts expire on their own and an app cannot
 *   end one, so this only tells the caller they are stale.
 */
export function watchAgents(prev: AgentWatch, sessions: readonly WatchedSession[], notify: NotifyPrefs): { watch: AgentWatch; alerts: AgentAlert[]; withdrawn: string[] } {
  const memos: Record<string, Memo> = {};
  const alerts: AgentAlert[] = [];
  const withdrawn: string[] = [];
  let sent = prev.sent;
  for (const s of sessions) {
    const a = s.agent;
    if (!a || memos[s.id]) continue;
    const m = prev.memos[s.id];
    if (m && m.status === a.status && m.since === a.since) {
      memos[s.id] = m.unseen && s.viewed ? { ...m, unseen: false } : m;
      continue;
    }
    const inTurn = !!m && (m.status === "working" || m.status === "waiting");
    const turnFrom = inTurn ? m.turnFrom : a.since;
    const finished = a.status === "done" || a.status === "failed" || a.status === "cancelled";
    if (m?.alerted && !finished && a.status !== "waiting") withdrawn.push(m.alerted);
    const key = `${s.id}:${a.since}`;
    const name = alertName(a.status);
    const wanted = a.status === "waiting" ? notify.waiting : notify.done;
    const due = a.status === "waiting" ? true : a.status === "failed" ? !!m : !!m && (a.since - turnFrom >= DONE_MIN_TURN_MS || !s.front);
    const alert = !!name && wanted && due && !s.viewed && !sent.includes(key);
    if (alert && name) {
      alerts.push({ name, key, data: { agent: a.label, session: s.name.slice(0, 80), what: alertBody(a).slice(0, 120), sessionId: s.id }, fallback: { title: alertTitle(a), priority: a.status === "done" ? "normal" : "high" } });
      sent = [...sent, key].slice(-SENT_MAX);
    }
    memos[s.id] = { status: a.status, since: a.since, turnFrom, unseen: finished && !s.viewed, alerted: alert ? key : null };
  }
  for (const [id, m] of Object.entries(prev.memos)) if (!memos[id] && m.alerted) withdrawn.push(m.alerted);
  return { watch: { memos, sent }, alerts, withdrawn };
}

// ------------------------------------------------------------------ the person's own agent commands

export interface AgentPattern { pattern: string; agent: AgentId | null }
export const PATTERNS_MAX = 20;
export const PATTERN_MAX_LEN = 200;

/** True when every `[` in a wildcard pattern opens a set that is closed (`[]x]` and `[!]x]` hold a literal `]`). */
function setsAreClosed(p: string): boolean {
  for (let i = 0; i < p.length; i++) {
    if (p[i] !== "[") continue;
    const close = p.indexOf("]", i + (p[i + 1] === "!" ? 3 : 2));
    if (close < 0) return false;
    i = close;
  }
  return true;
}

/**
 * Why a pattern cannot be used, in plain words, or `null` when it can. The host matches a pattern against the whole
 * command line: as a wildcard pattern when it has `*`, `?` or `[`, otherwise as the start of the line. This mirrors
 * what the host accepts (and is a little stricter about `**`), so nothing saved here is silently ignored there.
 */
export function patternError(pattern: string): string | null {
  const p = pattern.trim();
  if (!p) return "Type a pattern first.";
  if (p.length > PATTERN_MAX_LEN) return `Keep the pattern under ${PATTERN_MAX_LEN} characters.`;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is being rejected
  if (/[\u0000-\u001f\u007f-\u009f]/.test(p)) return "This pattern has a character that cannot be typed in a command. Remove it and try again.";
  if (p.includes("**")) return "Use a single * to stand for any text. Two in a row are not supported.";
  if (!setsAreClosed(p)) return "This pattern has an opening [ without a closing ]. Close it, or remove the [.";
  return null;
}

/** The stored list, checked: unusable patterns and repeats are dropped, an agent this app does not know becomes "other". */
export function readPatterns(raw: unknown): AgentPattern[] {
  if (!Array.isArray(raw)) return [];
  const out: AgentPattern[] = [];
  for (const x of raw) {
    if (out.length >= PATTERNS_MAX) break;
    if (!isRecord(x) || typeof x.pattern !== "string" || patternError(x.pattern)) continue;
    const pattern = x.pattern.trim();
    if (out.some((y) => y.pattern === pattern)) continue;
    out.push({ pattern, agent: isAgentId(x.agent) && x.agent !== "unknown" ? x.agent : null });
  }
  return out;
}
