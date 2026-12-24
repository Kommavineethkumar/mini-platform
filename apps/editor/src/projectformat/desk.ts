// Tidy a file the way your project does (Labs, `labsFormat`): the part that talks to the host. It loads when the switch is on.
//
// How a formatter runs, and why this way. Terminal's `terminal.task.run.v1` types a line into a shell: it has no input of its own
// for text that is not saved yet, its answer comes back mixed with a prompt, and every file would leave a trace in a tab. So the
// Editor asks `host.process` instead: one program from the manifest's list, its arguments one by one with no shell between, the
// text on its input, the text laid out on its output, a time limit, and the program and everything it started ended at the limit
// (docs/CONTRACT.md § 3.0.6). The file on disk is never handed to the program to write.
//
// `find` only looks: it says which copy there is, the project's own (`node_modules/.bin`, `.venv/bin`) or this computer's. `run`
// starts the very copy the person said yes to. The host refuses a project's copy that leads out of the workspace folder.
import { mini } from "@mini/sdk";
import type { ProcessFound } from "@mini/types";
import type { Look } from "./tools";
import { argsFor, type Chosen, commandLine, toolFor } from "./tools";
import { type Allowed, type Answer, allowedFor, type Ran, read, readAllowed, withAllowed, withoutAllowed } from "./model";
import { fsx } from "../files";
import { dirname, toHostPath } from "../paths";

/** A formatter that is there, the exact program, and the person's yes for it if there is one. */
export interface Ready { kind: "ready"; chosen: Chosen; /** The folder it is started in, as this computer names it. */ folder: string; whose: "project" | "computer"; program: string; command: string; yes?: Allowed }
export type Found =
  | { kind: "none" }
  | Ready
  /** `outside`: the project has it, in a folder that is not in the workspace. */
  | { kind: "missing"; chosen: Chosen; outside: boolean }
  /** Mini may not, or can't, run programs here. */
  | { kind: "refused"; chosen: Chosen; line: string };

/** The file as the last commit has it. `new`: it is not in there, so every line is new. */
export type Before = { kind: "text"; text: string } | { kind: "new" } | { kind: "no-git" } | { kind: "unknown" };

const KEPT = "editor.format.v1:";
/** Settings files are short; a longer one is something else. */
const CONFIG_MAX = 1024 * 1024;
const said = (e: unknown) => e as { code?: string; message?: string; detail?: { reason?: string } } | null;

/** `what`: what was wanted of the program, in the sentence that says it is not allowed. */
export function refusalLine(e: unknown, what = "format this file"): string {
  if (said(e)?.detail?.reason === "command_missing") return "It is not installed any more.";
  switch (said(e)?.code) {
    case "capability_not_granted": case "capability_not_declared": return `The Editor is not allowed to run programs, so it can't ${what}. Allow it for Editor in Settings › Apps.`;
    case "denied_by_rule": return said(e)?.message || "A rule in Mini does not let the Editor run programs.";
    case "unsupported_role": return "They run only where Mini runs on a computer.";
    case "network_error": return "Can't reach Mini right now. Is it still running?";
    case "invalid_input": case "not_found": return "Mini needs its newest version to run a project's own programs.";
    default: return said(e)?.message || "The program could not be started.";
  }
}

/** One disk, read once per question: several tools look at the same package.json. */
const looker = (): Look => {
  const names = new Map<string, Promise<string[]>>(), texts = new Map<string, Promise<string | null>>();
  const once = <T>(map: Map<string, Promise<T>>, key: string, get: () => Promise<T>) => { const had = map.get(key) ?? get(); map.set(key, had); return had; };
  return {
    names: (dir) => once(names, dir, async () => (await fsx.list(dir)).filter((e) => e.kind !== "dir").map((e) => e.name)),
    read: (path) => once(texts, path, async () => { try { const t = await fsx.read(path); return typeof t === "string" && t.length <= CONFIG_MAX ? t : null; } catch { return null; } }),
  };
};

export const allowedIn = async (ws: string): Promise<Allowed[]> => readAllowed(await mini.kv?.get(KEPT + encodeURIComponent(ws), ws).catch(() => null));
let turn: Promise<unknown> = Promise.resolve();
/** One change at a time, over what is stored now: another Editor window may have added its own. */
const change = (ws: string, how: (list: Allowed[]) => Allowed[]): Promise<void> => {
  const next = turn.then(async () => { await mini.kv?.set(KEPT + encodeURIComponent(ws), how(await allowedIn(ws)), ws); });
  turn = next.catch(() => {});
  return next;
};
/** Yes to several programs at once; what was decided about each before stays, as long as it is the very same program. */
export const grant = (ws: string, list: readonly Allowed[]): Promise<void> => change(ws, (kept) => list.reduce((all, a) => withAllowed(all, { ...allowedFor(all, a), ...a }), kept));
export const allow = (ws: string, f: Ready, more: Pick<Allowed, "onSave" | "mine">, now: number): Promise<void> => change(ws, (list) => withAllowed(list, { ...checkOf(list, f), folder: f.folder, tool: f.chosen.tool, whose: f.whose, program: f.program, at: now, ...(more.onSave ? { onSave: true } : {}), ...(more.mine ? { mine: true } : {}) }));
/** Whether the same program checks too is another decision, and stays as it is. */
const checkOf = (list: readonly Allowed[], f: Ready): Pick<Allowed, "check"> => { const check = allowedFor(list, { folder: f.folder, tool: f.chosen.tool, whose: f.whose, program: f.program })?.check; return check === undefined ? {} : { check }; };
export const takeBack = (ws: string, f: Ready): Promise<void> => change(ws, (list) => withoutAllowed(list, { folder: f.folder, tool: f.chosen.tool }));

/** The formatter for `path`, as things are now. Files are read; nothing runs. */
export async function find(ws: string, path: string): Promise<Found> {
  const chosen = await toolFor(path, looker());
  if (!chosen) return { kind: "none" };
  let copy: ProcessFound["found"][number] | undefined, folder: string;
  try {
    const r = await mini.cap<ProcessFound>("host.process", "find", { commands: [chosen.tool], cwd: toHostPath(chosen.root) });
    copy = r.found[0]; folder = r.folder;
  } catch (e) { return { kind: "refused", chosen, line: refusalLine(e) }; }
  const program = copy?.project ?? copy?.computer;
  if (!program) return { kind: "missing", chosen, outside: !!copy?.projectOutside };
  const at = { folder, tool: chosen.tool, whose: copy?.project ? "project" as const : "computer" as const, program };
  const yes = allowedFor(await allowedIn(ws), at);
  return { kind: "ready", chosen, folder, whose: at.whose, program, command: commandLine(program, argsFor(chosen, path)), ...(yes ? { yes } : {}) };
}

/** Run it over `text`. Only for a `Ready` the person said yes to. */
export async function format(f: Ready, path: string, text: string, wait: number): Promise<Answer> {
  let ran: Ran;
  try {
    ran = await mini.cap<Ran>("host.process", "run", { command: f.chosen.tool, args: argsFor(f.chosen, path), cwd: toHostPath(f.chosen.root), from: f.whose, stdin: text, timeoutMs: wait });
  } catch (e) { return { ok: false, why: { kind: "stopped", said: refusalLine(e).replace(/\.$/, "") } }; }
  return read(f.chosen.tool, text, ran);
}

/** What the last commit has for `path`. Git is only read. */
export async function before(f: Ready, path: string): Promise<Before> {
  try {
    // A repository starts inside the workspace folder or git may not be asked about it, so its `.git` is on the way up.
    for (let dir = dirname(path); !(await fsx.list(dir)).some((e) => e.name === ".git"); dir = dirname(dir)) if (!dir) return { kind: "no-git" };
    const repo = toHostPath(dirname(path)), plain = (p: string) => p.replace(/\\/g, "/").replace(/^\/\/\?\//, "").replace(/\/+$/, "");
    const top = plain((await mini.git.worktrees({ repo })).repo), file = `${plain(f.folder)}/${f.chosen.root ? path.slice(f.chosen.root.length + 1) : path}`;
    if (!file.startsWith(`${top}/`)) return { kind: "unknown" };
    const rel = file.slice(top.length + 1), was = await mini.git.show({ repo, rev: "HEAD", path: /^[-:]/.test(rel) ? `./${rel}` : rel });
    return was.kind === "text" && was.text !== null ? { kind: "text", text: was.text.replace(/\r\n?/g, "\n") } : was.kind === "missing" ? { kind: "new" } : { kind: "unknown" };
  } catch (e) {
    const reason = said(e)?.detail?.reason;
    if (reason === "not_a_repository" || said(e)?.code?.startsWith("capability_")) return { kind: "no-git" };
    return { kind: reason === "no_commits" || reason === "no_such_revision" ? "new" : "unknown" };
  }
}
