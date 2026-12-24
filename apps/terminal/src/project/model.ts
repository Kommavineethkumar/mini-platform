// Labs: Your project's commands. What is kept about a project's commands, the order they are listed in, and the whole line each one
// becomes in the folder the shell is in. Pure: no DOM, no SDK, no clock of its own. What a project offers is projectCommands.ts'.
import { COMMAND_KINDS, type CommandKind } from "../commandKinds";
import type { ProjectCommand } from "../projectCommands";
import { shellQuote } from "../projectCommands";
import { ago, took } from "./words";

export type { ProjectCommand };
/** How the shell reads a line. fish has no brackets for a part of its own. */
export type ShellFamily = "unix" | "fish" | "powershell" | "cmd";

// ------------------------------------------------------------------ what is kept

/** One command of a project, as it went. Never the text typed after it, and nothing it printed. */
export interface Kept {
  command: string;
  folder: string;
  kind: CommandKind;
  count: number;
  /** When it last started, and how that ended: `exit` and `ms` are null when nobody could say. */
  at: number;
  exit: number | null;
  ms: number | null;
}
export interface Memory { runs: Kept[]; /** The ids of the ones on buttons. */ pins: string[] }
export const RUNS_MAX = 40;
export const PINS_MAX = 3;
export const NOTHING: Memory = { runs: [], pins: [] };

export const idOf = (c: Pick<ProjectCommand, "folder" | "command">): string => `${c.folder}\n${c.command}`;

/** Read back what was kept; anything odd is left out. */
export function readMemory(raw: unknown): Memory {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as { runs?: unknown; pins?: unknown } : {};
  const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && !/[\r\n]/.test(v);
  const whole = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const runs = (Array.isArray(o.runs) ? o.runs : []).flatMap((x: unknown): Kept[] => {
    const r = (x ?? {}) as Partial<Kept>;
    if (!text(r.command, 4000) || !r.command || !text(r.folder, 4000) || !(COMMAND_KINDS as readonly unknown[]).includes(r.kind) || whole(r.at) === null) return [];
    return [{ command: r.command, folder: r.folder, kind: r.kind as CommandKind, count: Math.max(1, Math.round(whole(r.count) ?? 1)), at: r.at as number, exit: whole(r.exit), ms: whole(r.ms) }];
  }).slice(0, RUNS_MAX);
  const pins = (Array.isArray(o.pins) ? o.pins : []).filter((p): p is string => typeof p === "string" && p.length <= 8000).slice(0, PINS_MAX);
  return { runs, pins };
}

/** One run of it, once it has ended. */
export function ran(m: Memory, c: Pick<ProjectCommand, "command" | "folder" | "kind">, how: { at: number; exit: number | null; ms: number | null }): Memory {
  const id = idOf(c), was = m.runs.find((r) => idOf(r) === id);
  return { ...m, runs: [{ command: c.command, folder: c.folder, kind: c.kind, count: (was?.count ?? 0) + 1, ...how }, ...m.runs.filter((r) => r !== was)].slice(0, RUNS_MAX) };
}

/** On a button, or not any more. Past three the oldest one gives up its place, and is named. */
export function pin(m: Memory, id: string): { memory: Memory; let: string | null } {
  if (m.pins.includes(id)) return { memory: { ...m, pins: m.pins.filter((p) => p !== id) }, let: null };
  const pins = [...m.pins, id], out = pins.length > PINS_MAX ? pins.shift() ?? null : null;
  return { memory: { ...m, pins }, let: out };
}

// ------------------------------------------------------------------ the list

const DAY = 86_400_000;
/** The last one first; then by how often and how lately; then what was never run, as the project lists it. */
export function inOrder(offered: readonly ProjectCommand[], m: Memory, now: number): ProjectCommand[] {
  const kept = new Map(m.runs.map((r) => [idOf(r), r])), last = m.runs.reduce<Kept | null>((a, r) => (!a || r.at > a.at ? r : a), null);
  const worth = (c: ProjectCommand) => { const r = kept.get(c.id); return !r ? 0 : r === last ? Number.POSITIVE_INFINITY : r.count / (1 + Math.max(0, now - r.at) / DAY); };
  return offered.map((c, i) => ({ c, i, w: worth(c) })).sort((a, b) => (a.w === b.w ? a.i - b.i : b.w > a.w ? 1 : -1)).map((x) => x.c);
}

/** A row of the picker: the command, and what is typed after its name for it. */
export interface Row { c: ProjectCommand; args: string }
/** Text after a command's name goes to the shell as typed: nothing in it may end the line. */
export const goodArgs = (s: string): boolean => ![...s].some((ch) => { const n = ch.codePointAt(0) ?? 0; return n < 32 || (n >= 127 && n < 160); });

/** The rows for what is typed: "test price" is the command "test" with "price" after it; else every word has to be somewhere in the row. */
export function rowsFor(list: readonly ProjectCommand[], query: string): Row[] {
  const raw = query.trimStart(), q = raw.trim().toLowerCase();
  if (!q) return list.map((c) => ({ c, args: "" }));
  const withArgs = list.filter((c) => raw.toLowerCase().startsWith(`${c.name.toLowerCase()} `) && raw.slice(c.name.length).trim()).map((c) => ({ c, args: raw.slice(c.name.length).trim() })).filter((r) => goodArgs(r.args));
  withArgs.sort((a, b) => b.c.name.length - a.c.name.length);
  const words = q.split(/\s+/);
  const rank = (c: ProjectCommand) => { const n = c.name.toLowerCase(); return n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : 3; };
  const rest = list.filter((c) => { const all = `${c.name} ${c.command} ${c.folder}`.toLowerCase(); return words.every((w) => all.includes(w)) && !withArgs.some((r) => r.c === c); })
    .map((c, i) => ({ c, i, r: rank(c) })).sort((a, b) => a.r - b.r || a.i - b.i).map(({ c }) => ({ c, args: "" }));
  return [...withArgs, ...rest];
}

/** Those that ran lately stand by themselves, at most this many. */
const LATELY_MAX = 5;
export interface Group { title: string; /** The title names the file. */ files?: boolean; rows: Row[] }
/** A list with nothing typed: what ran lately first, then file by file, each named when there is more than one. `folder` writes a folder's name. */
export function groups(rows: readonly Row[], ran: (c: ProjectCommand) => boolean, folder: (path: string) => string): Group[] {
  const lately = rows.filter((r) => ran(r.c)).slice(0, LATELY_MAX), files = new Map<string, Group>(), several = new Set(rows.map((r) => r.c.folder)).size > 1;
  for (const r of rows) {
    if (lately.includes(r)) continue;
    const key = `${r.c.folder}\n${r.c.file ?? ""}`, had = files.get(key);
    if (had) { had.rows.push(r); continue; }
    files.set(key, { title: `${r.c.file ?? "Others"}${several ? ` in ${folder(r.c.folder)}` : ""}`, files: true, rows: [r] });
  }
  const rest = [...files.values()];
  return lately.length ? [{ title: "Run lately", rows: lately }, ...rest] : rest.length === 1 ? rest.map((g) => ({ ...g, title: "" })) : rest;
}

// ------------------------------------------------------------------ the line

/** The command with text after it. npm, composer and Task hand on only what follows two dashes; the others take it as it is. */
export function withArgs(c: Pick<ProjectCommand, "command" | "kind">, args: string): string {
  const more = args.trim();
  if (!more) return c.command;
  const dashes = !/^--(?:\s|$)/.test(more) && (/^npm /.test(c.command) || c.kind === "php" || c.kind === "task" || c.command === "dotnet run" || c.command === "cargo run");
  return `${c.command}${dashes ? " --" : ""} ${more}`;
}

/** These look for their project file in the folders above by themselves, so they run from anywhere below it. */
const LOOKS_UP: ReadonlySet<CommandKind> = new Set(["script", "cargo", "go", "just", "task", "deno"]);
const inside = (path: string, folder: string) => !folder || path === folder || path.startsWith(`${folder}/`);

/** The way from one folder of the project to another. */
export function wayTo(from: string, to: string): string {
  const a = from ? from.split("/") : [], b = to ? to.split("/") : [];
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return [...a.slice(n).map(() => ".."), ...b.slice(n)].join("/") || ".";
}

/** A line handed to `sh`, whatever quotes are in it. */
export const asSh = (line: string): string => `sh -c '${line.replace(/'/g, "'\\''")}'`;

/**
 * The whole line for a shell that is in `here`: the command by itself where that is its folder, or where its program finds the
 * folder by itself; else with the way there, in a part of its own, so the shell stays where it is. Null when that can't be typed.
 */
export function lineFor(c: ProjectCommand, args: string, here: string, all: readonly ProjectCommand[], shell: ShellFamily): string | null {
  const run = withArgs(c, args);
  if (c.folder === here) return run;
  // Unless a nearer project file of its kind would be found first.
  if (LOOKS_UP.has(c.kind) && inside(here, c.folder) && !all.some((o) => o.kind === c.kind && o.folder.length > c.folder.length && inside(here, o.folder))) return run;
  const way = shellQuote(wayTo(here, c.folder), shell === "powershell" || shell === "cmd");
  if (way === null) return null;
  if (shell === "fish") return asSh(`cd ${way} && ${run}`);
  return shell === "unix" ? `(cd ${way} && ${run})` : shell === "cmd" ? `pushd ${way} && ${run} & popd` : `Push-Location ${way}; ${run}; Pop-Location`;
}

/** The other ways people type a script's line: `npm test`, `yarn dev`. */
function shorter(command: string): string | null {
  const m = /^(npm|pnpm|yarn) run (\S+)$/.exec(command);
  return m && (m[1] !== "npm" || m[2] === "test" || m[2] === "start") ? `${m[1]} ${m[2]}` : null;
}
/** Which of the project's commands a line that ran was, typed by hand or picked; with or without text after it. */
export function whichRan(line: string, here: string, all: readonly ProjectCommand[], shell: ShellFamily): ProjectCommand | null {
  const text = line.trim();
  let best: { c: ProjectCommand; n: number } | null = null;
  for (const c of all) for (const command of [c.command, shorter(c.command)]) {
    const own = command === null ? null : lineFor({ ...c, command }, "", here, all, shell);
    if (own === null) continue;
    const stem = /^(?:\(|sh -c ')/.test(own) ? own.slice(0, -1) : own; // what is typed after it stands inside
    if ((text === own || text.startsWith(`${stem} `)) && stem.length > (best?.n ?? 0)) best = { c, n: stem.length };
  }
  return best?.c ?? null;
}

/** The first word of a line that some project's command starts with. Others are not looked up. */
export const mayBeProjects = (line: string | null): boolean => line !== null && /^\(?\s*(?:(?:cd|pushd|Push-Location)\s|(?:\.[\\/])?(?:npm|pnpm|yarn|bun|npx|make|cargo|uv|poetry|python3?|\S*[\\/]bin[\\/]python\S*|ruff|go|composer|gradlew\S*|mvnw?\S*|just|task|deno|bundle|rake|rspec|mix|dotnet|docker)\s)/.test(line.trim());

// ------------------------------------------------------------------ words

export type How = "ok" | "danger" | "neutral";
/** "Failed 5 min ago, 12 s". */
export function lastWords(r: Pick<Kept, "at" | "exit" | "ms">, now: number): { text: string; how: How } {
  const stopped = r.exit === null || r.exit === 130 || r.exit === 143, when = ago(now - r.at);
  return { text: `${stopped ? "Stopped" : r.exit === 0 ? "Passed" : "Failed"} ${when}${r.ms === null ? "" : `, ${took(r.ms)}`}`, how: stopped ? "neutral" : r.exit === 0 ? "ok" : "danger" };
}
