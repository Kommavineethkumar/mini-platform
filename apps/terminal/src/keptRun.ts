// What was run last in a pane, kept with the arrangement of the tabs, so a pane whose shell is gone ("Session ended", after Mini
// quit) can say how it stood. The command's own words are kept only while the person lets Terminal keep past commands (the
// `persistHistory` setting) and only when it may be kept at all (setups.ts `keepableCommand`: no passwords, one line); without
// them it is how the command ended and when, and nothing more. Pure: App.tsx keeps and shows it.
import type { CmdEntry } from "./cmdLog";
import { took } from "./cmdStatus";
import { keepableCommand } from "./setups";

export interface LastRun {
  command?: string;
  /** Null: it was stopped, or the shell did not say. */
  exit: number | null;
  /** When it ended, or for one that never did, when it began. Unix ms. */
  at: number;
  took?: number;
  /** It had not ended when the shell went away. */
  running?: true;
}

const number = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export function lastRunOf(e: CmdEntry | null | undefined, words: boolean): LastRun | null {
  if (!e) return null;
  const at = e.running ? e.startedAt : e.endedAt;
  // A screen drawn again repeats old marks, which say nothing about when; and leaving the shell is not what was worked on.
  if (at === null || /^(?:exit|logout)\b/.test(e.command ?? "")) return null;
  const command = words ? keepableCommand(e.command) : null;
  return {
    ...(command ? { command } : {}), exit: e.running ? null : e.exit, at,
    ...(e.running ? { running: true as const } : e.startedAt !== null ? { took: Math.max(0, at - e.startedAt) } : {}),
  };
}

/** What to keep now for the panes `ids`: the last command of those that run, what was kept before for the rest. */
export function keepRuns(prev: Readonly<Record<string, LastRun>>, ids: Iterable<string>, entry: (id: string) => CmdEntry | null | undefined, words: boolean): Record<string, LastRun> {
  const out: Record<string, LastRun> = {};
  for (const id of ids) {
    if (id === "__proto__") continue;
    const run = lastRunOf(entry(id), words) ?? (Object.hasOwn(prev, id) ? prev[id] : undefined);
    if (run) out[id] = words ? run : bare(run);
  }
  return out;
}
const bare = ({ command: _, ...run }: LastRun): LastRun => run;

/** What was kept, read back: what does not read as a run is dropped, and the words too when they may not be kept (any more). */
export function readRuns(raw: unknown, words: boolean): Record<string, LastRun> {
  const out: Record<string, LastRun> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw).slice(0, 512)) {
    if (!id || id.length > 200 || id === "__proto__" || !v || typeof v !== "object") continue;
    const o = v as Record<string, unknown>, at = number(o.at), ran = number(o.took), command = words ? keepableCommand(o.command) : null;
    if (!at || at <= 0) continue;
    out[id] = { ...(command ? { command } : {}), exit: number(o.exit) ?? null, at, ...(ran !== undefined && ran >= 0 ? { took: ran } : {}), ...(o.running === true ? { running: true as const } : {}) };
  }
  return out;
}

const DAY = 24 * 60 * 60 * 1000;
const midnight = (at: number): number => new Date(at).setHours(0, 0, 0, 0);
/** "today 18:40", "yesterday 18:40", "Monday 18:40", "3 Dec 18:40", in the person's own clock. */
export function whenWords(at: number, now: number): string {
  const days = Math.round((midnight(now) - midnight(at)) / DAY), d = new Date(at);
  const day = days <= 0 ? "today" : days === 1 ? "yesterday" : days < 7 ? d.toLocaleDateString("en-US", { weekday: "long" }) : d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return `${day} ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

/** How it stood, to follow the command or "The last command": "failed yesterday 18:40, after 12s". */
export function runWords(run: LastRun, now: number): string {
  const when = whenWords(run.at, now);
  if (run.running) return `was still running when the shell stopped. It began ${when}`;
  const how = run.exit === 0 ? "finished" : run.exit === null || run.exit === 130 ? "was stopped" : "failed";
  return `${how} ${when}${run.took !== undefined && run.took >= 1000 ? `, after ${took(run.took)}` : ""}`;
}

/** Words that say nothing about what a pane was for: moving about, tidying the screen, the start of a loop. */
const SAYS_NOTHING = new Set(["cd", "pushd", "popd", "pwd", "clear", "cls", "reset", "history", "for", "while", "until", "if", "case", "function"]);
const NAME_MAX = 24;

/** The program and what it was told to do, as a tab has room for: "git log", "npm run dev", "cat notes.txt". "" when it says nothing. */
export function commandName(command: string | undefined): string {
  const words = (command ?? "").trim().split(/\s+/).filter(Boolean);
  while (words[0] && (/^[A-Za-z_]\w*=/.test(words[0]) || words[0] === "sudo")) words.shift();
  const program = words.shift()?.replace(/^.*[\\/]/, "") ?? "";
  if (!/^[\w.+-]+$/.test(program) || SAYS_NOTHING.has(program)) return "";
  let name = program;
  for (const w of words.slice(0, 2)) {
    if (!/^[A-Za-z][\w:.-]*$/.test(w) || `${name} ${w}`.length > NAME_MAX) break;
    name += ` ${w}`;
  }
  return name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1)}…` : name;
}

/**
 * What a tab is called once its shell is gone: the name it was given, else its folder and what was run there last, so a row of
 * them after a restart is told apart by more than a number.
 */
export function endedName(place: { name?: string; cwd?: string } | undefined, folder: string, run: LastRun | undefined): string {
  if (place?.name) return place.name;
  const ran = commandName(run?.command);
  return ran ? `${folder || "shell"} · ${ran}` : folder || "shell";
}
