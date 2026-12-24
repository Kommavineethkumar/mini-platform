// Labs: Your project's commands. Run it again when a file changes: which commands may, which folders and files count, and when the
// next run starts. Pure: no DOM, no SDK. watcher.ts does the watching with it.
import { riskOf } from "../copilot";
import type { OsKind } from "../settings";
import type { ProjectCommand } from "../projectCommands";

// ------------------------------------------------------------------ which commands

/** Words of commands that send something out or change something shared. In a name of a script as well: `release`, `db:migrate`. */
const SENDS = /(?:^|[\s:_./=@-])(?:deploy|publish|release|upload|push|ship|migrate|rollback|provision|destroy|install|uninstall|login|seed|drop|reset|wipe|purge|prune|commit|tag|send|sync|sudo|doas|ssh|scp|rsync|sftp|terraform|tofu|kubectl|helm|pulumi|ansible\S*|fly|flyctl|vercel|netlify|wrangler|heroku|aws|gcloud|az|firebase|serverless|eas|fastlane|shutdown|reboot)(?=$|[\s:_./=-])/i;
const NO_SENDS = "It looks like it sends or changes something outside this project, so it only runs when you press.";
const NO_RISK = "It can delete or overwrite something, so it only runs when you press.";

/** What `npm run x` inside a script runs, as deep as the project's own scripts go. */
function whole(command: string, does: string | undefined, all: readonly ProjectCommand[], depth = 0): string[] {
  const out = [command, ...(does ? [does] : [])];
  if (!does || depth > 4) return out;
  for (const m of does.matchAll(/\b(?:npm|pnpm|yarn|bun)(?:\s+run)?\s+([\w:.-]+)|\b(?:make|just|task)\s+([\w:.-]+)/g)) {
    const next = all.find((c) => c.name === (m[1] ?? m[2]) && c.does && c.does !== does);
    if (next) out.push(...whole(next.command, next.does, all, depth + 1));
  }
  return out;
}

/** Why this command is not run again by itself, or null when it may be. */
export function whyNotWatch(line: string, own: ProjectCommand | null, all: readonly ProjectCommand[], os: OsKind): string | null {
  if (/[\r\n]/.test(line)) return "It has several lines, so it only runs when you press.";
  for (const part of [line, ...whole(own?.command ?? line, own?.does, all)]) {
    if (riskOf(part, os)) return NO_RISK;
    if (SENDS.test(part)) return NO_SENDS;
  }
  return null;
}

// ------------------------------------------------------------------ which files

/** Folders that hold what programs made or fetched. Hidden ones are left out by their dot. */
const MADE = new Set(["node_modules", "bower_components", "vendor", "dist", "build", "out", "output", "target", "coverage", "htmlcov", "__pycache__", "venv", "site-packages", "obj", "tmp", "temp", "logs", "test-results", "playwright-report", "storybook-static", "_build", "Pods", "DerivedData", "elm-stuff"]);
const NOISE = /^\.|~$|^#.*#$|^4913$|\.(?:log|tmp|temp|swp|swo|swx|bak|pid|lock|pyc|pyo|class|o|obj|dll|pdb|exe|cache|tsbuildinfo|map|min\.js|profraw|sqlite3?(?:-journal|-wal|-shm)?|db)$|(?:-lock\.(?:json|yaml)|\.lockb?|\.timestamp-[\w-]+\.mjs)$/i;
/** `.env` and the like do change what a run does. */
const DOTTED = /^\.(?:env(?:\.[\w.-]+)?|eslintrc\S*|babelrc\S*|swcrc|rspec)$/;

export interface Ignore { folder(name: string): boolean; file(name: string): boolean }

/** The plain names of a .gitignore count too; patterns are not read. */
export function ignoring(gitignore: string | null): Ignore {
  const more = new Set((gitignore ?? "").split(/\r?\n/).map((l) => l.trim().replace(/^\//, "").replace(/\/$/, "")).filter((l) => l && !/^[#!]|[*?[\]/]/.test(l)));
  return {
    folder: (n) => n.startsWith(".") || MADE.has(n) || more.has(n) || n.endsWith(".egg-info"),
    file: (n) => !DOTTED.test(n) && (NOISE.test(n) || more.has(n)),
  };
}

/** The host keeps at most 16 watches for an app; one stays free. */
export const FOLDERS_MAX = 15;
/** Folders listed to find them, and how deep. */
export const LISTED_MAX = 400, DEPTH_MAX = 8;

export interface Listed { path: string; /** The newest file in it. */ newest: number; files: number }
/** Which folders to watch: the project's own, then those changed last. */
export function chooseFolders(found: readonly Listed[], max = FOLDERS_MAX): string[] {
  const [top, ...rest] = found;
  if (!top) return [];
  return [top.path, ...rest.filter((f) => f.files > 0).sort((a, b) => b.newest - a.newest).map((f) => f.path)].slice(0, max);
}

// ------------------------------------------------------------------ when

/** Quiet time after a change: several files are often written together. */
export const PAUSE_MS = 300;
/** A run right after a run, each time because of files that changed while it ran: past this many, the command writes them itself. */
export const LOOP_MAX = 3;

export interface Turn {
  /** Changed since the last run started, by path. */
  pending: ReadonlySet<string>;
  /** What changed while the last runs went on, and how many times in a row that started another. */
  again: ReadonlySet<string>;
  times: number;
  running: boolean;
}
export const START: Turn = { pending: new Set(), again: new Set(), times: 0, running: false };

export const changed = (t: Turn, paths: Iterable<string>): Turn => ({ ...t, pending: new Set([...t.pending, ...paths]) });
/** A run starts. `during`: it is there because of files that changed while the one before went on. */
export const starts = (t: Turn): Turn => ({ ...t, pending: new Set(), running: true });
/** A run ended: whether another one is due, and whether this would go on for ever. */
export function ends(t: Turn): { turn: Turn; run: boolean; loop: string | null } {
  const during = t.pending;
  if (!during.size) return { turn: { ...START }, run: false, loop: null };
  const same = t.times === 0 ? during : new Set([...during].filter((p) => t.again.has(p)));
  const times = same.size ? t.times + 1 : 1, again = same.size ? same : during;
  if (times > LOOP_MAX) return { turn: { ...START }, run: false, loop: [...again][0] ?? null };
  return { turn: { ...t, running: false, again, times }, run: true, loop: null };
}

// ------------------------------------------------------------------ words

export type WatchPhase = "looking" | "waiting" | "running";
export interface WatchNow { phase: WatchPhase; /** How the last run went: null before the first one it saw. */ last: { ok: boolean; at: number } | null }
/** "Watching, last passed 11:42". `clock` writes a time the way the person's clock does. */
export function watchWords(w: WatchNow, clock: (at: number) => string): string {
  if (w.phase === "looking") return "Looking for files to watch…";
  const last = w.last ? `last ${w.last.ok ? "passed" : "failed"} ${clock(w.last.at)}` : "";
  return w.phase === "running" ? `Watching, running${last ? `, ${last}` : ""}` : last ? `Watching, ${last}` : "Watching for changes";
}
