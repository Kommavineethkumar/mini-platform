// Labs: Sessions by what they are doing. One name for a session, the line under it and its place in the list, from the commands it
// ran (cmdLog.ts), its coding agent and its folder. Pure: no DOM, no SDK. The tab, the Sessions list, the pane's header, all sessions
// at once, Mini's sidebar, the launcher and the alerts all use what is made here, so a session is called the same everywhere.
import { statusText, type AgentInfo } from "../agents";
import { isSecretLine } from "../history";
import type { SessionView } from "../sessions";
import { pathName } from "@mini/kit/src/nativePath";
import { INSIDE, recognise, TELLS, type Doing, type Kind } from "./know";
import { insideOf, type Project } from "./place";

/** `up`: something that stays (a server that answers, an editor, a console); `running`: it will end by itself. */
export type State = "waiting" | "running" | "up" | "failed" | "done" | "stopped" | "idle" | "ended";

export interface Work {
  kind: Kind;
  state: State;
  /** What runs here, or what ran last; the folder when neither says anything. */
  title: string;
  /** When it came to be so, in Unix ms; null when nobody knows. */
  at: number | null;
  /** The whole line, for the tooltip; null when it is not to be shown. */
  command: string | null;
  project: Project | null;
  /** Local address of a server that is up. */
  site?: string;
}

/** One command a session ran: an entry of cmdLog.ts, or what the host says about a session nobody has opened yet. */
export interface Ran { command: string | null; cwd: string; running: boolean; exit: number | null; startedAt: number | null; endedAt: number | null }
/** What was read from a command's output. */
export interface Read { site?: string; server?: string; failed?: number | null; errors?: string | null; watching?: boolean }

/** A command shorter than this never changes a name, so the names stand still while a person types. */
export const SETTLE_MS = 1000;
/** Ctrl+C, and how a shell says a program was ended from outside. */
const STOPPED = new Set([129, 130, 131, 137, 141, 143]);
/** Commands that end with 1 to say "no" or "nothing found". */
const SAYS_NO = /^(?:grep|egrep|fgrep|rg|ag|diff|cmp|test|\[|which|type|command|pgrep|false|exit|fg|git diff|git grep)\b/;

const plain = (s: string): string => s.replace(/[\p{Cc}\s]+/gu, " ").trim();
/** The folder's own name; a home folder says so. */
export const folderName = (cwd: string, p: Project | null): string => (p && p.key === cwd ? p.name : pathName(cwd)) || "Terminal";

/** The title of what a command is, and how it stands. */
export function titleOf(d: Doing, state: State, read: Read = {}): string {
  const { kind } = d, name = kind === "server" ? read.server && /^(?:Dev server|npm|pnpm|yarn|bun|make|just|task)\b/.test(d.name) ? read.server : d.name : d.name;
  if (state === "running" || state === "up") {
    if (kind === "tests") return read.watching ? read.failed ? `Tests: ${read.failed} failed, watching` : "Tests, watching" : "Tests running";
    if (kind === "install") return d.name === "Packages" ? "Installing packages" : `Getting ${d.name.charAt(0).toLowerCase()}${d.name.slice(1)}`;
    if (kind === "check" || kind === "build") return /^[A-Z]/.test(name) ? `${name} running` : name;
    return read.site ? `${name}, ${read.site}` : name;
  }
  if (state === "failed") {
    if (kind === "tests" && read.failed) return `Tests: ${read.failed} failed`;
    if (kind === "remote") return `Lost ${name.replace(/^On /, "")}`;
    if (kind === "install" && d.name === "Packages") return "Packages not installed";
    return read.errors ? `${name}: ${read.errors}` : `${name} failed`;
  }
  if (state === "stopped") return `${name} stopped`;
  return kind === "tests" || kind === "check" ? `${name} passed` : kind === "install" && d.name === "Packages" ? "Packages installed" : `${name} finished`;
}

/** Which of a session's commands its name is about. */
export interface Pick { run: Ran; at: number; doing: Doing; state: State }

/**
 * The command a session is known by: the one that runs, once it has run for a second; else the newest one whose end says something
 * (tests, a check, a build, whatever took a second or failed), as long as the shell is still in its folder. `wake` is when to look
 * again. A quick `ls` changes nothing.
 */
export function pickRun(runs: readonly Ran[], cwd: string, now: number, fg?: string): { pick: Pick | null; wake: number | null } {
  let wake: number | null = null;
  for (let at = runs.length - 1, seen = 0; at >= 0 && seen < 60; at--, seen++) {
    const run = runs[at];
    if (!run) continue;
    const doing = (run.command === null ? null : recognise(run.command)) ?? (run.running && fg ? recognise(fg) : null);
    if (run.running) {
      if (run.startedAt !== null && now - run.startedAt < SETTLE_MS) { wake = run.startedAt + SETTLE_MS; continue; }
      const d: Doing = doing ?? { kind: "program", name: "A command" };
      return { pick: { run, at, doing: d, state: INSIDE.has(d.kind) ? "up" : "running" }, wake: null };
    }
    // The shell has moved on to another folder since: what it did there is not what it is about any more.
    if (at < runs.length - 1 && run.cwd && cwd && run.cwd !== cwd) break;
    if (!doing) continue;
    const state: State = run.exit === null || STOPPED.has(run.exit) ? "stopped" : run.exit === 0 ? "done" : "failed";
    const long = run.startedAt !== null && run.endedAt !== null && run.endedAt - run.startedAt >= SETTLE_MS;
    if (INSIDE.has(doing.kind)) { if (doing.kind === "remote" && run.exit === 255) return { pick: { run, at, doing, state: "failed" }, wake }; continue; }
    if (state === "failed" && (run.exit === 127 || SAYS_NO.test(run.command ?? ""))) continue;
    // A server that ended at once and well was one that puts itself in the background.
    if (doing.kind === "server" && state === "done" && !long) continue;
    if (TELLS.has(doing.kind) || long || state === "failed") return { pick: { run, at, doing, state }, wake };
  }
  return { pick: null, wake };
}

/** What an agent asks, as the row's own title: a person answers a question, not a program. */
export function agentAsks(a: AgentInfo): string {
  const what = a.detail ?? "";
  if (a.reason === "permission") return what ? (/[?]$/.test(what) ? what : `Allow ${what}?`) : a.tool ? `Allow ${a.tool}?` : `${a.label} asks for permission`;
  if (what) return what;
  return a.reason === "question" ? `${a.label} has a question` : `${a.label} waits for you`;
}

function agentWork(a: AgentInfo, project: Project | null): Work {
  const state: State = a.status === "waiting" ? "waiting" : a.status === "working" ? "running" : a.status === "failed" ? "failed" : a.status === "cancelled" ? "stopped" : a.status === "done" ? "done" : "up";
  return { kind: "agent", state, title: state === "waiting" ? agentAsks(a) : a.title ?? a.label, at: a.since || a.startedAt || null, command: null, project };
}

/** What a session is doing. `read` is what its command's output said, `idle` when its last command ended. */
export function workOf(v: SessionView, p: { pick: Pick | null; read?: Read; idle?: number | null; project: Project | null }): Work {
  const { pick, project } = p, rest = { title: folderName(v.cwd, project), command: null, project, kind: "shell" as const };
  if (v.ended) return { ...rest, state: "ended", at: null };
  if (v.agent) return agentWork(v.agent, project);
  if (!pick) return { ...rest, state: "idle", at: p.idle ?? v.startedAt ?? null };
  const read = p.read ?? {}, { doing, run } = pick;
  // Something that answers at an address on this computer is a server, whatever started it; a runner that waits for changes stays too.
  const kind: Kind = read.site && doing.kind === "program" ? "server" : doing.kind;
  const state: State = pick.state === "running" && (read.site || read.watching) ? read.failed ? "failed" : "up" : pick.state;
  return { kind, state, title: titleOf({ ...doing, kind }, pick.state === "running" ? "running" : state, read), at: run.running ? run.startedAt : run.endedAt, command: run.command !== null && !isSecretLine(run.command) ? run.command : null, project, ...(read.site && run.running ? { site: read.site } : {}) };
}

// ------------------------------------------------------------------ names

/** What stands first in a row: the name a person gave, else what the session is doing. */
export const nameOf = (v: SessionView): string => v.customName?.trim() || v.work?.title || v.title;

/**
 * The sessions with their work, and as `title` the one name they go by where there is no second line (a tab, Mini's sidebar, the
 * launcher, an alert). Two that would read the same say their folders too, where those differ. `plain` keeps the name without the lab.
 */
export function dress(views: readonly SessionView[], work: (v: SessionView) => Work | undefined): SessionView[] {
  const out = views.map((v): SessionView => { const w = work(v), was = v.plain ?? v.title; const bare = { ...v, title: was }; delete bare.work; delete bare.plain; return w ? { ...bare, work: w, plain: was } : bare; });
  const same = new Map<string, SessionView[]>();
  for (const v of out) if (v.work && !v.customName) same.set(v.work.title, [...(same.get(v.work.title) ?? []), v]);
  for (const v of out) {
    if (!v.work) continue;
    const alike = v.customName ? [] : same.get(v.work.title) ?? [], folder = folderName(v.cwd, v.work.project);
    const apart = alike.length > 1 && v.work.title !== folder && new Set(alike.map((x) => folderName(x.cwd, x.work?.project ?? null))).size > 1;
    v.title = plain(apart ? `${v.work.title} · ${folder}` : nameOf(v)) || v.title;
  }
  return out;
}

// ------------------------------------------------------------------ the second line

/** "just now", "4 min", "2 h", "3 days". */
export function ageWords(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? "1 day" : `${d} days`;
}
const clock = (at: number, now: number): string => {
  const d = new Date(at);
  return d.toDateString() === new Date(now).toDateString() ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
};

/** How long, or since when, in the words that fit the state. */
export function whenWords(w: Work, now: number): string {
  if (w.state === "ended") return "Ended";
  if (w.at === null) return w.state === "idle" ? "Idle" : "";
  if (w.state === "idle") return `Idle since ${clock(w.at, now)}`;
  const age = now - w.at;
  if (w.state === "running" || w.state === "up" || w.state === "waiting") return ageWords(age);
  return age < 60_000 ? "just now" : `${ageWords(age)} ago`;
}

/** The parts of the quiet second line. `grouped`: it stands under its project's name, so only where inside it is worth saying. */
export function underLine(v: SessionView, now: number, grouped = false): string[] {
  const w = v.work;
  if (!w) return [];
  const own = v.customName?.trim(), folder = folderName(v.cwd, w.project), inside = w.project ? insideOf(v.cwd, w.project) : "";
  const agent = v.agent && !v.ended ? v.agent : null;
  const how = agent ? agentHow(agent, w.title) : "";
  const ended = v.ended && typeof v.exitCode === "number" && v.exitCode !== 0 ? "Ended with an error" : "";
  // At rest the title is the folder already, unless the person gave it a name.
  const place = w.state === "idle" || w.state === "ended" ? (own ? folder : grouped && inside !== folder ? inside : "") : grouped ? inside : folder;
  const branch = grouped || v.ended ? "" : w.project?.branch ?? "";
  const line = [own && w.title !== folder ? w.title : "", how, place, branch, ended || whenWords(w, now)].filter(Boolean);
  return line.length ? line : [folder];
}
/** Which agent it is and what it is at, without what the title says already. */
function agentHow(a: AgentInfo, title: string): string {
  if (a.status === "waiting") return title.startsWith(a.label) ? "" : a.label;
  const t = statusText(a).slice(a.label.length + 1).replace(/^(?:is|was) /, "");
  return title === a.label ? t.charAt(0).toUpperCase() + t.slice(1) : `${a.label} ${t}`;
}

const STATE_WORDS: Partial<Record<State, string>> = { waiting: "needs you", running: "running", up: "running", failed: "failed", stopped: "stopped" };
/** How it stands, in a word, when `told` does not say so already. */
export const stateWord = (w: Work | undefined, told: string): string => { const word = (w && STATE_WORDS[w.state]) ?? ""; return word && !told.toLowerCase().includes(word) ? word : ""; };
/** The row in one sentence for a screen reader: its name, how it stands when the name does not say, then the second line. */
export function saidRow(v: SessionView, now: number, grouped = false, nth = 0): string {
  const w = v.work;
  if (!w) return v.title;
  const line = underLine(v, now, grouped).join(", "), name = `${nameOf(v)}${nth ? ` ${nth}` : ""}`;
  return [name, stateWord(w, `${name} ${line}`), line].filter(Boolean).join(", ");
}
/** The tooltip: the whole command and folder, which the row has no room for. */
export const tipOf = (v: SessionView): string => [nameOf(v), v.work?.command && v.work.command !== nameOf(v) ? v.work.command.split("\n")[0]?.slice(0, 200) : "", v.agent?.detail && v.agent.detail !== v.work?.title ? v.agent.detail : "", v.cwd].filter(Boolean).join("\n");

// ------------------------------------------------------------------ the list

const RANK: Record<State, number> = { waiting: 0, failed: 2, running: 1, up: 3, done: 4, stopped: 5, idle: 6, ended: 7 };
export interface Group { key: string; name: string; /** What is checked out there, when the host says. */ branch: string; rows: SessionView[]; ended: SessionView[] }

/**
 * The sessions by project, the ones that need the person and the busy ones first in each. Projects stay in the order their first
 * session has (`views` comes in the order of the tabs), so a project never jumps. `was`: the order before; while the person points at
 * the list (`hold`) the rows keep it.
 */
export function groups(views: readonly SessionView[], was: readonly string[] = [], hold = false): Group[] {
  const by = new Map<string, Group & { path: string }>();
  for (const v of views) {
    const p = v.work?.project, key = p?.key ?? "";
    const g = by.get(key) ?? { key, path: key, name: p?.name ?? "Other", branch: "", rows: [], ended: [] };
    if (!v.ended) g.branch ||= p?.branch ?? "";
    by.set(key, g);
    (v.ended ? g.ended : g.rows).push(v);
  }
  const all = [...by.values()], called = all.map((g) => g.name), place = new Map(was.map((id, i) => [id, i]));
  for (const g of all) {
    g.rows.sort((a, b) => hold ? (place.get(a.id) ?? was.length) - (place.get(b.id) ?? was.length) : RANK[a.work?.state ?? "idle"] - RANK[b.work?.state ?? "idle"]);
    // Two projects of one name ("web" and "web") say what they are in.
    if (called.filter((n) => n === g.name).length > 1) { const up = g.path.split(/[\\/]/).filter(Boolean).at(-2); if (up) g.name = `${up}/${g.name}`; }
  }
  return all.map(({ key, name, branch, rows, ended }) => ({ key, name, branch, rows, ended }));
}

// ------------------------------------------------------------------ kept for the launcher, and for after a restart of the view

/** What is kept of a session: its words, never its command. `n`: how many commands had ended then, so an old one is known as old. */
export interface Kept { title: string; kind: Kind; state: State; at: number | null; cwd: string; n: number; running: boolean }
export interface KeptWork { sessions: Record<string, Kept>; roots: string[] }
const KINDS: ReadonlySet<string> = new Set<Kind>(["server", "tests", "check", "build", "install", "git", "database", "remote", "containers", "editor", "log", "agent", "program", "shell"]);

export function readKept(raw: unknown): KeptWork {
  const out: KeptWork = { sessions: {}, roots: [] }, o = raw && typeof raw === "object" ? raw as { sessions?: unknown; roots?: unknown } : {};
  if (Array.isArray(o.roots)) out.roots = o.roots.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length < 4096).slice(-100);
  if (!o.sessions || typeof o.sessions !== "object" || Array.isArray(o.sessions)) return out;
  for (const [id, x] of Object.entries(o.sessions as Record<string, unknown>).slice(0, 512)) {
    const k = x && typeof x === "object" ? x as Partial<Record<keyof Kept, unknown>> : {};
    if (id === "__proto__" || typeof k.title !== "string" || !k.title || typeof k.kind !== "string" || !KINDS.has(k.kind) || typeof k.state !== "string" || !Object.hasOwn(RANK, k.state) || typeof k.cwd !== "string" || typeof k.n !== "number") continue;
    out.sessions[id] = { title: k.title.slice(0, 200), kind: k.kind as Kind, state: k.state as State, at: typeof k.at === "number" ? k.at : null, cwd: k.cwd, n: k.n, running: k.running === true };
  }
  return out;
}

/** What the host says about a session, for one whose screen this app does not have. */
export interface Facts { command?: string | null; commandRunning?: boolean; commandsEnded?: number; lastExitCode?: number | null; lastOutputAt?: number | null; shellIntegration?: boolean }

/** The work of a session from the host's list and what was kept: for the launcher, and for a tab nobody opened yet. */
export function workFromList(v: SessionView, f: Facts, kept: Kept | undefined, project: Project | null, runs: readonly Ran[] = [], now = Date.now(), read?: Read): { work: Work; wake: number | null; pick: Pick | null } {
  // A shell without its integration says nothing of its commands; the program in the foreground is all there is.
  const running = f.commandRunning === true || v.running === true || (f.shellIntegration === false && !!v.fg);
  const list = running && !runs.at(-1)?.running ? [...runs, { command: f.command ?? null, cwd: v.cwd, running: true, exit: null, startedAt: null, endedAt: null }] : runs;
  const { pick, wake } = pickRun(list, v.cwd, now, v.fg);
  const right = kept && !v.agent && !v.ended && kept.n === (f.commandsEnded ?? 0) && kept.running === (f.commandRunning === true) && kept.cwd === v.cwd;
  if (right && !read && (!pick || (pick.run.startedAt === null && pick.run.endedAt === null))) {
    // The command was not kept with the name; where the host says it, it is there to be run again.
    const said = pick ? workOf(v, { pick, project }).command : null;
    return { work: { kind: kept.kind, state: kept.state, title: kept.title, at: kept.at, command: said, project }, wake, pick };
  }
  const work = workOf(v, { pick, ...(read ? { read } : {}), project, idle: f.lastOutputAt ?? null });
  // The host knows how the last command ended, though not which it was.
  if (!pick && work.state === "idle" && !runs.length && typeof v.lastExit === "number" && v.lastExit !== 0 && !STOPPED.has(v.lastExit) && !v.agent) return { work: { ...work, state: "failed", title: "Last command failed" }, wake, pick };
  return { work, wake, pick };
}
