// Labs: What came in after a pull. What a `git pull`, `git merge`, `git switch` or `git checkout` that went well did to the project:
// which commit it was at and is at now, and what is left to do before it runs again. The line at the foot of the pane
// (afterPullBar.tsx) says it. Nothing is run, and nothing is asked of a network.
//
// How the commit before is known: git writes every move of a branch down with its time (the reflog, `.git/logs/HEAD`), so the last
// lines written while the command ran are its own, also where a pull with rebase takes several steps. Terminal may read the project's
// files but not git itself, so how many files and commits that were is asked of the Editor when it is open (@mini/sdk/came-in); without
// it the count is git's own ("12 files changed") where git printed one. A file git wrote anew has a new time on disk, which is how the
// files that ask for something are found; where the Editor answers, only the ones that really differ count.
import { ENV_EXAMPLES, envNames, missingRows } from "@mini/kit/src/envNames";
import { projectFolders } from "@mini/kit/src/projectFolders";
import { type NodeManager, nodeManagerOf } from "@mini/kit/src/projectScripts";
import { resolvePath } from "@mini/kit/src/resolvePath";
import { CAME_IN_LIMITS, type CameIn, type CameInAsk } from "@mini/sdk/came-in";
import type { ShellKind } from "./drop";
import { NODE_EXEC, readPackageJson } from "./projectCommands";

// ------------------------------------------------------------------ which commands

/** git, or one of the short names people give it. The reflog has the last word on what it did. */
const GIT = /(?:^|[\s;&|(])(?:git|gh|g|gl|gup|gpr|gm|gco|gcm|gcb|gsw|gswm)(?:\.exe)?(?=$|[\s;&|)])/;
/** Bisect goes from commit to commit by itself, and nobody installs anything in between. */
export const mayMove = (command: string | null): boolean => command !== null && GIT.test(command) && !/\bgit\s+bisect\b/.test(command);

// ------------------------------------------------------------------ what git wrote down

export type MoveKind = "pull" | "merge" | "switch";
export interface Move {
  kind: MoveKind;
  from: string;
  to: string;
  /** The newest commit that came in, where the person's own were put on top of it again. */
  tip?: string;
  /** Where a change of branch went: its name, or the short form of a commit. */
  branch?: string;
  /** From then on the files on disk are this command's work (ms, by the clock of the computer they are on). */
  since: number;
}
interface Entry { from: string; to: string; at: number; what: string }

const LINE = /^([0-9a-f]{40}|[0-9a-f]{64}) ([0-9a-f]{40}|[0-9a-f]{64}) .*?> (\d{1,12}) [+-]\d{4}\t(.*)$/;
const STEP = /^(?:pull|merge|checkout|rebase)\b/;
/** The two clocks may differ by this much; the times in the reflog are whole seconds. */
const SLACK_MS = 2000;
const NOWHERE = /^0+$/;

function entriesOf(log: string): Entry[] {
  return log.split("\n").flatMap((l) => { const m = LINE.exec(l); return m?.[1] && m[2] ? [{ from: m[1], to: m[2], at: Number(m[3]) * 1000, what: m[4] ?? "" }] : []; });
}

/** What the command that ran from `startedAt` to `endedAt` moved, by the end of the reflog; null when it moved nothing. `known`: the last line there was before, when it was read then: git's times are whole seconds, and two commands can share one. */
export function moveIn(log: string, startedAt: number, endedAt: number, known?: string): Move | null {
  const cut = known ? log.lastIndexOf(known) : -1, all = entriesOf(cut < 0 ? log : log.slice(cut + (known?.length ?? 0))), last = all.at(-1), took = Math.max(0, endedAt - startedAt);
  if (!last || last.at < startedAt - SLACK_MS || last.at > endedAt + SLACK_MS) return null;
  // Its own steps end where something else begins: an older command, or a commit made on the same line.
  const from = last.at - took - 1000, mine: Entry[] = [];
  for (const e of all.reverse()) { if (e.at < from || !STEP.test(e.what)) break; mine.unshift(e); }
  const first = mine[0], went = [...mine].reverse().find((e) => /^checkout: moving from /.test(e.what));
  if (!first || first.from === last.to || NOWHERE.test(first.from)) return null;
  const at = { from: first.from, to: last.to, since: last.at - took - 50 };
  // To another branch first, and a pull there: what is different is all of it, and "came in" would be wrong for the first part.
  const branch = /^checkout: moving from .+ to (\S+)$/.exec(went?.what ?? "")?.[1];
  if (branch) return { kind: "switch", ...at, branch: /^[0-9a-f]{40,64}$/.test(branch) ? branch.slice(0, 7) : branch.replace(/[\p{Cc}\p{Cf}]/gu, "") };
  if (mine.some((e) => /^merge\b/.test(e.what))) return { kind: "merge", ...at };
  if (!mine.some((e) => /^pull\b/.test(e.what))) return null;
  // The first step of a pull with rebase goes to what came in; the person's own commits follow.
  const base = mine.find((e) => /^(?:pull|rebase)\b.*(?:\(start\)|: checkout )/.test(e.what));
  return { kind: "pull", ...at, ...(base && base.to !== last.to ? { tip: base.to } : {}) };
}

// ------------------------------------------------------------------ reading

export interface PullIo {
  stat(path: string): Promise<{ exists?: boolean; kind?: string; size?: number } | null | undefined>;
  list(path: string): Promise<readonly { name: string; kind: string; size: number; mtime: number }[]>;
  read(path: string): Promise<string>;
  /** The last bytes of a file, as text. */
  end(path: string, bytes: number, size: number): Promise<string>;
  /** What the Editor knows of git; null while it is not open. */
  ask(what: CameInAsk): Promise<CameIn | null>;
}

const MOST_UP = 24, LOG_END = 16 * 1024, MOST_TEXT = 512 * 1024;
const quiet = <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

/** The top of the project `cwd` is in, and where git keeps its records; null where there is none, or Terminal may not look. */
export async function repoOf(cwd: string, io: PullIo): Promise<{ top: string; git: string } | null> {
  for (let d = cwd, i = 0; i < MOST_UP; i++) {
    const at = resolvePath(".git", d), st = await quiet(io.stat(at));
    if (!st) return null;
    if (st.exists && st.kind === "dir") return { top: d, git: at };
    if (st.exists) { const to = /^gitdir: (.+)$/m.exec(await quiet(io.read(at)) ?? "")?.[1]?.trim(); return to ? { top: d, git: resolvePath(to, d) } : null; } // a folder copy of its own
    const up = resolvePath("..", d);
    if (up === d) return null;
    d = up;
  }
  return null;
}

/** What this command moved, and in which project. `known`: the last line of each project's record, kept from one command to the next. */
export async function moveOf(cwd: string, startedAt: number, endedAt: number, io: PullIo, known: Map<string, string>): Promise<(Move & { top: string }) | null> {
  const repo = await repoOf(cwd, io);
  if (!repo) return null;
  const log = resolvePath("logs/HEAD", repo.git), size = (await quiet(io.stat(log)))?.size ?? 0;
  const end = size ? await quiet(io.end(log, LOG_END, size)) ?? "" : "", move = moveIn(end, startedAt, endedAt, known.get(log)), last = end.trimEnd().split("\n").at(-1);
  if (last) known.set(log, last);
  return move && { ...move, top: repo.top };
}

// ------------------------------------------------------------------ what is left to do

export interface Todo {
  kind: "version" | "packages" | "settings" | "migrations";
  /** The button. */
  label: string;
  /** What goes to the prompt; the settings are added in the Editor instead. */
  command?: string;
  /** What the command stands on that is not known here: "It needs nvm". */
  needs?: string;
  /** For settings: the person's file and the example, and what is missing. */
  settings?: { file: string; example: string; names: string[]; /** All of them came in just now. */ fresh: boolean; /** The person's file can't be read from here, so what is missing in it is not known: `file` is the example. */ unread?: true };
}
const ORDER: readonly Todo["kind"][] = ["version", "packages", "settings", "migrations"];
/** More than these is a list nobody reads. */
const MOST_TODOS = 8, MOST_FOLDERS = 12;

export interface TodoWhere { top: string; cwd: string; since: number; shell: ShellKind; quote(path: string): string | null }
interface Held { name: string; kind: string; size: number; mtime: number }
/** `paths`: from the top of the project, what this stands on: it counts only when one of them really differs. */
interface Maybe { paths: string[]; todo: Todo }

const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const LOCKS: readonly [file: string, manager: NodeManager, command: string][] = [
  ["pnpm-lock.yaml", "pnpm", "pnpm install"], ["yarn.lock", "yarn", "yarn install"], ["bun.lock", "bun", "bun install"], ["bun.lockb", "bun", "bun install"],
  ["package-lock.json", "npm", "npm ci"], ["npm-shrinkwrap.json", "npm", "npm ci"],
];
const PLAIN_VERSION = /^[\w.*/-]{1,24}$/;

/** The path from folder `cwd` to `dir` of the project at `top`, for a shell; "" for the same folder. */
function wayTo(dir: string, top: string, cwd: string): string {
  const parts = (p: string) => p.split(/[\\/]+/).filter(Boolean), a = parts(cwd), b = [...parts(top), ...parts(dir)];
  let n = 0;
  while (n < a.length && a[n] === b[n]) n++;
  return [...a.slice(n).map(() => ".."), ...b.slice(n)].join("/");
}
/** The command from where the shell is: in its own folder it stands alone. Null when the folder's name can't be typed safely. */
export function fromHere(command: string, dir: string, w: Pick<TodoWhere, "top" | "cwd" | "shell" | "quote">): string | null {
  const way = wayTo(dir, w.top, w.cwd), to = way && w.quote(way);
  if (!way) return command;
  if (!to || way.startsWith("-")) return null;
  return w.shell === "posix" ? `(cd ${to} && ${command})` : w.shell === "cmd" ? `cd /d ${to} && ${command}` : `cd ${to}; ${command}`;
}

/** What one folder of the project asks for, by the files git wrote there. */
async function askedIn(dir: string, held: readonly Held[], w: TodoWhere, io: PullIo, where: string): Promise<Maybe[]> {
  const has = (n: string) => held.some((e) => e.name === n), full = (n: string) => resolvePath(join(dir, n), w.top);
  const fresh = (n: string) => held.some((e) => e.name === n && e.kind === "file" && e.mtime >= w.since);
  const small = (n: string) => (held.some((e) => e.name === n && e.kind === "file" && e.size <= MOST_TEXT) ? quiet(io.read(full(n))) : Promise.resolve(null));
  const list = async (n: string) => (await quiet(io.list(full(n)))) ?? [];
  const out: Maybe[] = [], windows = w.shell === "powershell" || w.shell === "cmd", py = windows ? "py" : "python3";
  const add = (kind: Todo["kind"], label: string, command: string, paths: string[], needs?: string) => {
    const line = fromHere(command, dir, w);
    if (line) out.push({ paths: paths.map((p) => join(dir, p)), todo: { kind, label: `${label}${where}`, command: line, ...(needs ? { needs } : {}) } });
  };

  // The version of the language the project asks for.
  const said = async (n: string) => { const v = (await small(n))?.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith("#")) ?? ""; return PLAIN_VERSION.test(v) ? v : ""; };
  if (fresh(".nvmrc")) { const v = await said(".nvmrc"); if (!windows || v) add("version", v ? `Get Node ${v.replace(/^v(?=\d)/, "")}` : "Get its version of Node", windows ? `nvm install ${v}` : "nvm install", [".nvmrc"], "It needs nvm"); }
  if (fresh(".python-version")) { const v = await said(".python-version"), uv = has("uv.lock"); add("version", v ? `Get Python ${v}` : "Get its version of Python", uv ? "uv python install" : "pyenv install --skip-existing", [".python-version"], uv ? "It needs uv" : "It needs pyenv"); }
  if (fresh(".tool-versions")) add("version", "Get the tool versions it asks for", "asdf install", [".tool-versions"], "It needs asdf");

  // Packages. The lock file says what is installed, so package.json alone (a new script) asks for nothing.
  const pkg = has("package.json") ? await small("package.json") : null, manager = nodeManagerOf(held.map((e) => e.name), pkg ?? undefined);
  const lock = LOCKS.find(([f, m]) => fresh(f) && (manager === undefined || m === manager));
  if (lock) add("packages", "Install packages", lock[2], [lock[0]]);
  if (fresh("uv.lock")) add("packages", "Install packages", "uv sync", ["uv.lock"]);
  else if (fresh("poetry.lock")) add("packages", "Install packages", "poetry install", ["poetry.lock"]);
  else if (fresh("requirements.txt") && !has("uv.lock") && !has("poetry.lock")) add("packages", "Install packages", `${py} -m pip install -r requirements.txt`, ["requirements.txt"]);
  if (fresh("Gemfile.lock")) add("packages", "Install gems", "bundle install", ["Gemfile.lock"]);
  if (fresh("go.mod")) add("packages", "Get Go modules", "go mod download", ["go.mod"]);
  if (fresh("composer.lock")) add("packages", "Install packages", "composer install", ["composer.lock"]);

  // Database migrations, only with the tool that is plainly this project's own.
  const newIn = async (n: string, ok: (e: Held) => boolean) => (await list(n)).filter((e) => e.mtime >= w.since && ok(e)).map((e) => `${n}/${e.name}`).slice(0, 5);
  const change = "Update the database", run = has("uv.lock") ? "uv run " : has("poetry.lock") ? "poetry run " : "", deps = pkg ? readPackageJson(pkg)?.deps : undefined;
  if (deps && (deps.has("prisma") || deps.has("@prisma/client")) && has("prisma")) {
    const files = await newIn("prisma/migrations", (e) => e.kind === "dir");
    if (files.length) add("migrations", change, `${NODE_EXEC[manager ?? "npm"]} prisma migrate dev`, files);
  }
  const knex = deps?.has("knex") && held.some((e) => /^knexfile\.\w+$/.test(e.name)) && has("migrations") ? await newIn("migrations", (e) => /\.(?:[cm]?js|ts)$/.test(e.name)) : [];
  if (knex.length) add("migrations", change, `${NODE_EXEC[manager ?? "npm"]} knex migrate:latest`, knex);
  if (has("Gemfile") && has("bin") && has("db") && (await list("bin")).some((e) => e.name === "rails")) {
    const files = await newIn("db/migrate", (e) => e.name.endsWith(".rb"));
    if (files.length) add("migrations", change, `${windows ? "ruby " : ""}bin/rails db:migrate`, files);
  }
  if (has("manage.py")) {
    const apps = held.filter((e) => e.kind === "dir" && !e.name.startsWith(".") && !/^(?:node_modules|venv|env|static|media|templates)$/.test(e.name)).slice(0, 40);
    const files = (await Promise.all(apps.map((e) => newIn(`${e.name}/migrations`, (f) => /^\d.*\.py$/.test(f.name))))).flat().slice(0, 5);
    if (files.length) add("migrations", change, `${run}${run ? "python" : py} manage.py migrate`, files);
  }
  if (has("alembic.ini")) {
    const at = /^\s*script_location\s*=\s*(?:%\(here\)s\/)?([\w./-]+)\s*$/m.exec(await small("alembic.ini") ?? "")?.[1]?.replace(/^\.\//, "") ?? "alembic";
    const files = at.includes("..") || at.startsWith("/") ? [] : await newIn(`${at}/versions`, (e) => e.name.endsWith(".py"));
    if (files.length) add("migrations", change, `${run}alembic upgrade head`, files);
  }
  return out;
}

interface Example { dir: string; example: string; text: string; file: string; known: Set<string> | null }
/** A new list of settings, and the names the person's own files have. Those are read for their names alone, here and nowhere else. */
async function settingsIn(dir: string, held: readonly Held[], w: TodoWhere, io: PullIo): Promise<Example | null> {
  const example = ENV_EXAMPLES.find((n) => held.some((e) => e.name === n && e.kind === "file" && e.size <= MOST_TEXT && e.mtime >= w.since));
  const own = [".env", ".env.local"].filter((n) => held.some((e) => e.name === n && e.size <= MOST_TEXT));
  const file = own[0], path = (n: string) => resolvePath(join(dir, n), w.top);
  if (!example || !file) return null;
  const text = await quiet(io.read(path(example)));
  if (text === null) return null;
  const known = await Promise.all(own.map((n) => io.read(path(n)).then(envNames))).then((all) => new Set(all.flatMap((s) => [...s])), () => null);
  return { dir, example, text, file, known };
}

export interface Came { cameIn: CameIn | null; todos: Todo[] }

/** What came in and what is left to do. `deep`: also the projects further down. */
export async function lookAround(move: Move & { top: string }, w: Omit<TodoWhere, "top" | "since">, io: PullIo): Promise<Came> {
  const at: TodoWhere = { ...w, top: move.top, since: move.since };
  const lists = new Map<string, Promise<readonly Held[]>>();
  const list = (dir: string) => { const known = lists.get(dir) ?? io.list(dir ? resolvePath(dir, move.top) : move.top).catch(() => []); lists.set(dir, known); return known; };
  // The top, the folders on the way to where the person is, and the projects a monorepo names.
  const way = wayTo("", w.cwd, move.top).split("/").filter(Boolean), near = way.includes("..") ? [] : way.map((_, i) => way.slice(0, i + 1).join("/"));
  const more = await projectFolders({ list, read: (p) => io.read(resolvePath(p, move.top)) }).catch(() => []);
  const dirs = [...new Set(["", ...near, ...more])].slice(0, MOST_FOLDERS);
  const found = await Promise.all(dirs.map(async (dir) => {
    const held = await list(dir), where = dir ? ` in ${dir.slice(dir.lastIndexOf("/") + 1)}` : "";
    return { asked: await askedIn(dir, held, at, io, where).catch(() => []), settings: await settingsIn(dir, held, at, io).catch(() => null) };
  }));
  const maybe = found.flatMap((f) => f.asked), examples = found.flatMap((f) => f.settings ?? []).slice(0, CAME_IN_LIMITS.examples);
  let room: number = CAME_IN_LIMITS.chars;
  const paths = maybe.flatMap((m) => m.paths).filter((p) => { room -= p.length + 3; return room > 0; }).slice(0, CAME_IN_LIMITS.paths);
  const cameIn = await io.ask({ folder: move.top, from: move.from, to: move.to, ...(move.tip ? { tip: move.tip } : {}), paths, examples: examples.map((e) => join(e.dir, e.example)) });
  const todos = maybe.filter((m) => !cameIn || m.paths.some((p) => cameIn.changed.includes(p) || !paths.includes(p))).map((m) => m.todo);
  for (const e of examples) {
    const example = resolvePath(join(e.dir, e.example), move.top), all = missingRows(e.text, e.known ?? new Set()).map((r) => r.name);
    const names = cameIn ? all.filter((n) => cameIn.names.includes(n)) : e.known ? all : [], n = names.length;
    if (n) todos.push({ kind: "settings", label: e.known ? `Add ${many(n, "missing setting")}` : `See ${many(n, "new setting")}`, settings: { file: e.known ? resolvePath(join(e.dir, e.file), move.top) : example, example, names, fresh: !!cameIn, ...(e.known ? {} : { unread: true as const }) } });
  }
  return { cameIn, todos: todos.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)).slice(0, MOST_TODOS) };
}

// ------------------------------------------------------------------ words

const many = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;
/** "3 files changed" as git ends a pull or a merge. */
export function countIn(lines: readonly string[]): number | null {
  for (let i = lines.length - 1; i >= 0; i--) { const m = /^\s*(\d+) files? changed(?:,|$)/.exec(lines[i] ?? ""); if (m) return Number(m[1]); }
  return null;
}
const cut = (s: string) => (s.length > 40 ? `${s.slice(0, 39)}…` : s);

/** What came in, in one line. `printed`: git's own count, for when the Editor was not there to ask. Null: no file is different. */
export function cameWords(move: Pick<Move, "kind" | "branch">, cameIn: CameIn | null, printed: number | null): string | null {
  const files = cameIn?.files ?? (move.kind === "switch" ? null : printed);
  if (files === 0) return null;
  if (move.kind === "switch") return files === null ? `You are on ${cut(move.branch ?? "")} now` : `${many(files, "file")} ${files === 1 ? "is" : "are"} different on ${cut(move.branch ?? "")}`;
  if (files === null) return "New changes came in";
  return `${many(files, "file")} came in${cameIn?.commits ? ` from ${many(cameIn.commits, "commit")}` : ""}`;
}
const nameOf = (path: string) => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
export function settingsWords(s: NonNullable<Todo["settings"]>): string {
  const n = s.names.length;
  return s.unread ? `New in ${nameOf(s.example)}: ${s.names.slice(0, 5).join(", ")}${n > 5 ? ` and ${n - 5} more` : ""}. Your own file can't be read here, so check it yourself` : `${n.toLocaleString("en-US")} ${s.fresh ? "new " : ""}${n === 1 ? "setting is" : "settings are"} missing from ${nameOf(s.file)}`;
}
/** Once one of them is done. */
export const leftWords = (n: number, kind: MoveKind): string => `${many(n, "thing")} left to do after ${kind === "switch" ? "changing branch" : kind === "merge" ? "the merge" : "the pull"}`;
