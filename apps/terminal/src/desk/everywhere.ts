// One command in several projects, and how it went in each (Labs: `labs.projectdesk`; docs/design/projects.md, "In Terminal"). Pure: no
// DOM, no SDK. useEverywhere.tsx drives the terminals, RunEverywhere.tsx draws the list.
//
// A row says a command worked only when its shell said so with exit code 0. A shell that never reports an end keeps its row at "Running":
// it is the person who looks. No project's name is kept here, because the shell takes names back while someone else may be looking.
import type { DeskProject, ProjectDesk } from "@mini/kit/src/projectDesk";
import { took } from "../cmdStatus";
import { coverLines, masked } from "../secretCover";
import { MISLEADS, hasControl } from "../setups";

/** Commands that run at the same time; the other projects wait their turn. */
export const AT_ONCE = 4;
export const COMMAND_MAX = 2000;
const LINE_MAX = 200;

export type State = "waiting" | "starting" | "running" | "done" | "failed" | "stopped" | "unrun";

export interface Row {
  /** The project's id. */
  readonly id: string;
  /** Its folder as the host takes it, from when the person pressed Run. */
  readonly folder: string;
  readonly state: State;
  /** Its terminal, once there is one. It stays when the terminal is closed (`closed`). */
  readonly session?: string;
  readonly closed?: boolean;
  /** Something was run in it, and the folder it was in then: it can take the command again while it is still there. */
  readonly used?: boolean;
  readonly cwd?: string;
  /** Unix ms. */
  readonly startedAt?: number;
  readonly took?: number;
  readonly exit?: number;
  /** Why it was not run, in words for the person. */
  readonly why?: string;
  /** The last line of its output that says something. */
  readonly line?: string;
  /** The person asked for it to stop. */
  readonly stopping?: boolean;
  /** The shell is back at its prompt and never said a command had begun, so it will not say how it ended. It holds no turn. */
  readonly untold?: boolean;
  /** Its terminal was in front, so the person had it in hand: it is theirs, and is not closed by itself. */
  readonly seen?: boolean;
}
export interface Run {
  readonly command: string;
  readonly workspace: string;
  readonly rows: readonly Row[];
}

// ------------------------------------------------------------------ what can be run, and where

/** The projects it can run in: those that say a folder. Two of them make it worth offering. */
export const offered = (word: ProjectDesk | null): DeskProject[] => {
  const all = word?.projects.filter((p) => p.folder) ?? [];
  return all.length > 1 ? all : [];
};
/** One line of plain text: what is read in the field is then all that runs. A space in front stays, as that keeps a line out of the history. */
export const runnable = (command: string): boolean => !!command.trim() && command.length <= COMMAND_MAX && !hasControl(command) && !MISLEADS.test(command);

// ------------------------------------------------------------------ the run

export const begin = (command: string, workspace: string, at: readonly { id: string; folder: string }[]): Run =>
  ({ command: command.trimEnd(), workspace, rows: at.map(({ id, folder }): Row => ({ id, folder, state: "waiting" })) });

export const rowOf = (run: Run | null, id: string): Row | undefined => run?.rows.find((r) => r.id === id);
export const withRow = (run: Run, id: string, next: Partial<Row>): Run => ({ ...run, rows: run.rows.map((r) => (r.id === id ? { ...r, ...next } : r)) });

const holds = (r: Row): boolean => r.state === "starting" || (r.state === "running" && !r.untold);
/** Whose turn it is now, in the order of the list. */
export function turns(run: Run): string[] {
  const free = AT_ONCE - run.rows.filter(holds).length;
  return run.rows.filter((r) => r.state === "waiting").slice(0, Math.max(0, free)).map((r) => r.id);
}
/** Nothing more will be heard: every row has its end, or a shell that says none. */
export const isOver = (run: Run): boolean => run.rows.every((r) => r.state !== "waiting" && !holds(r));
export const allWorked = (run: Run): boolean => run.rows.every((r) => r.state === "done");
export const wentWrong = (r: Row): boolean => r.state === "failed" || r.state === "unrun";

/** How it ended, by its exit code: null when the shell gave none, as for a line that was given up. One that was asked to stop did not fail. */
export function endOf(row: Row, exit: number | null, ms: number | undefined): Partial<Row> {
  const time = ms === undefined ? {} : { took: Math.max(0, ms) };
  if (exit === 0) return { state: "done", exit, stopping: false, ...time };
  if (exit === null || exit === 130 || exit === 143 || row.stopping) return { state: "stopped", ...(exit === null ? {} : { exit }), stopping: false, ...time };
  return { state: "failed", exit, stopping: false, ...time };
}

/** Stop pressed: what waits never starts, and what runs is asked to stop (`interrupted`: the caller sends the interrupt). */
export function stop(run: Run): { run: Run; interrupted: Row[] } {
  const interrupted = run.rows.filter((r) => r.state === "running");
  return {
    interrupted,
    run: { ...run, rows: run.rows.map((r): Row => (r.state === "waiting" || r.state === "starting" ? { ...r, state: "stopped" } : r.state === "running" ? { ...r, stopping: true } : r)) },
  };
}
/** The ones that went wrong wait again, each with the terminal it had. */
export const again = (run: Run): Run => ({
  ...run,
  rows: run.rows.map((r): Row => (wentWrong(r) ? { id: r.id, folder: r.folder, state: "waiting", ...(r.session && !r.closed ? { session: r.session, used: r.used, cwd: r.cwd } : {}), ...(r.seen ? { seen: true } : {}) } : r)),
});

// ------------------------------------------------------------------ closing what is left over

const set = (words: string) => new Set(words.split(" "));
/** Programs that do one thing in front of the person and end. Not here: those that can leave something running (a server, a watcher, a daemon, a script nobody read). */
const ENDS = set("ls pwd echo printf cat head wc du df date which tree diff sort uniq cut stat file grep rg fd find mkdir touch cp mv rm ln chmod cd true test tsc eslint prettier biome pytest ruff mypy black flake8 stylelint");
/** The same, by their first word after the name. */
const PACKAGES = set("install i ci add remove rm uninstall update up upgrade outdated audit list ls why dedupe prune test t --version -v");
const PARTS: Record<string, ReadonlySet<string>> = {
  git: set("status pull fetch push add commit checkout switch restore diff log show branch tag merge rebase stash remote rev-parse reset describe submodule lfs blame grep shortlog cherry-pick clean mv rm --version"),
  npm: PACKAGES, pnpm: PACKAGES, yarn: PACKAGES, bun: PACKAGES,
  cargo: set("build check test clippy fmt update fetch add remove tree --version"), go: set("build test vet fmt get mod version list"),
  pip: set("install uninstall list freeze check show"), pip3: set("install uninstall list freeze check show"), uv: set("sync lock add remove pip tree"), poetry: set("install update add remove lock show check"),
  bundle: set("install update check outdated"), composer: set("install update require remove validate outdated"), brew: set("update upgrade install outdated list info"),
};
const RUNNERS = set("npm pnpm yarn bun");
const SCRIPT = /^(?:test|lint|build|check|typecheck|type-check|types|format|fmt)(?::(?:unit|all|ci|js|ts|css|types|check|fix))?$/;

/**
 * As far as its words tell, nothing of this command goes on running once it has ended. Closing a terminal ends what it still runs in the
 * background, and nobody can ask a shell for its jobs without typing into it: so only what is known counts, and all else is "no".
 */
export function leavesNothing(command: string): boolean {
  // Started in the background, or something whose words are not here to read.
  if (/[&`(){}<]/.test(command.replace(/&&|\d?>&\d|&>/g, " "))) return false;
  return command.split(/&&|\|\||[;|]/).every((part) => {
    const words = part.trim().split(/\s+/).filter(Boolean);
    while (words[0] && /^[A-Za-z_]\w*=/.test(words[0])) words.shift();
    const [name = "", first = "", second = ""] = words;
    if (ENDS.has(name)) return !words.some((w) => /^(?:-w|--watch(?:=.*)?)$/.test(w));
    if (RUNNERS.has(name) && (first === "run" ? SCRIPT.test(second) : SCRIPT.test(first))) return true;
    return (name === "yarn" && !first) || !!PARTS[name]?.has(first);
  });
}

/** Its terminal can close by itself: the command worked, nothing goes on in it, and the person never had it in front. Or Stop came before it was run there. */
export const leftover = (run: Run, r: Row): boolean =>
  !!r.session && !r.closed && !r.seen && ((r.state === "done" && leavesNothing(run.command)) || (r.state === "stopped" && !r.used));

// ------------------------------------------------------------------ words

/** "12 s", "2 m 5 s", as the status in the bar says it. */
const time = (ms: number): string => took(ms).replace(/(\d)([hms])/g, "$1 $2");
export const projectsWord = (n: number): string => `${n} ${n === 1 ? "project" : "projects"}`;

export function stateWords(r: Row): string {
  switch (r.state) {
    case "waiting": return "Waiting";
    case "starting": return "Starting";
    case "running": return r.stopping ? "Stopping" : "Running";
    case "done": return r.took === undefined ? "Done" : `Done in ${time(r.took)}`;
    case "failed": return `Failed (exit ${r.exit})`;
    case "stopped": return "Stopped";
    case "unrun": return "Not run";
  }
}
export const UNTOLD = "This shell does not say when a command ends. Open it to look";
/** What stands after the state: why it was not run, what its shell does not say, or the last line of its output. */
export const detail = (r: Row): string => (r.state === "unrun" ? r.why ?? "" : r.untold && r.state === "running" ? UNTOLD : r.line ?? "");

/** "2 of 3 done, Trip failed". `name` is "" for a project whose name is not said now. It changes when one ends, not when one starts. */
export function sentence(run: Run, name: (id: string) => string): string {
  const { rows } = run, of = (s: State) => rows.filter((r) => r.state === s), done = of("done").length;
  if (allWorked(run)) return rows.length === 1 ? `Done in ${name(rows[0]?.id ?? "") || "1 project"}` : `Done in all ${rows.length} projects`;
  const who = (list: Row[], how: string): string[] => {
    const names = list.map((r) => name(r.id));
    return !list.length ? [] : [`${list.length > 2 || names.includes("") ? list.length : names.join(" and ")} ${how}`];
  };
  const ended = [...who(of("failed"), "failed"), ...who(of("unrun"), "not run"), ...who(of("stopped"), "stopped")];
  if (!done && !ended.length) return `Running in ${projectsWord(rows.length)}`;
  return [...(rows.length > 1 ? [`${done} of ${rows.length} done`] : []), ...ended].join(", ");
}

/** The word in the row of tabs: "Running in 3 projects, 1 failed". */
export function tabWords(run: Run): string {
  const over = isOver(run), of = (s: State, how: string) => { const n = run.rows.filter((r) => r.state === s).length; return n ? `${n} ${how}` : ""; };
  return [`${over ? "Ran" : "Running"} in ${projectsWord(run.rows.length)}`, of("failed", "failed"), of("unrun", "not run"), over ? of("stopped", "stopped") : ""].filter(Boolean).join(", ");
}

/** The last of these lines that says something, in one piece; `cover`: with what looks like a secret taken out, as on the screen. */
export function lastLine(lines: readonly string[], cover: boolean): string {
  const ranges = cover ? coverLines(lines) : [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const raw = lines[i] ?? "";
    if (!/[\p{L}\p{N}]/u.test(raw)) continue;
    return masked(raw, ranges[i] ?? []).replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, LINE_MAX);
  }
  return "";
}
