// `coding.lastrun` v1 (docs/INTEGRATION.md): the last command in a terminal whose output named places in files, so an editor can
// mark them in the code, and the Agent can offer to add it to a message. A frame link relayed by the shell: Terminal provides, the
// Editor and the Agent consume, and Terminal follows its sessions for it only while a consumer is there.
//
//   // the provider (Terminal)
//   link.publish(fitLastRun(run));
//   // the consumer (the Editor)
//   link.on("state", (v) => show(parseLastRun(v)));
//   const said = parseLastRunAnswer(await link.call(LAST_RUN_AGAIN, { id: run.id }));
//   const words = parseLastRunWords(await link.call(LAST_RUN_READ, { id: run.id }));   // since 1.1.0, for the Agent
//
// `again` never runs anything. An app's word is not the person's press (terminal.last.run.v1 refuses it too), so the provider
// brings that session forward with the command at its empty prompt, and the person's own Enter runs it. It takes nothing but the
// id of the run the state names. The provider covers what looks like a secret before anything is published.
import { LINK_LIMITS } from "./link";
import { parseSincePass, type SincePass } from "./sincePass";

export const LAST_RUN_LINK = "coding.lastrun";
export const LAST_RUN_VERSION = "1.3.0";
export const LAST_RUN_RANGE = "^1.0.0";
/** Put this run's command back at its prompt. */
export const LAST_RUN_AGAIN = "again";
/** Since 1.1.0: this run as the words "Ask the Agent about it" hands over (the command, its errors, the end of its output). */
export const LAST_RUN_READ = "read";
export const LAST_RUN_READ_RANGE = "^1.1.0";
/**
 * Since 1.3.0, from the Editor: a command it ran itself ended (`{ command, cwd, exit, endedAt }`). After a pass Terminal remembers how
 * the project's files are; after a failure it answers with what changed since the command last passed there or in a terminal
 * (`RunSince`). Nothing is said while "What to do after a command fails" is off in Terminal.
 */
export const LAST_RUN_ENDED = "ended";
export interface RunEnded { command: string; cwd: string; exit: number; endedAt: number }
/** `passedAt`: when it last passed. `changed`: how many files are different since, null when that is not known. `since`: those files, when there are some. */
export interface RunSince { passedAt: number; changed: number | null; since?: SincePass }
export const LAST_RUN_LIMITS = { problems: 40, tests: 40, files: 20, words: 160, command: 300, path: 1000, count: 9999 } as const;
/** Room for the frame around it, below the link's own limit. */
const ROOM = LINK_LIMITS.stateChars - 200;

export interface RunProblem { line: number; column?: number; words: string; /** Not an error. */ warning?: true }
export interface RunFile { /** Absolute. */ path: string; problems: RunProblem[] }
/** One test the run says something about. Since 1.2.0. */
export interface RunTest {
  /** The groups around it and its own name, " > " between them, as the runner names it. */
  name: string;
  /** The file it is in, absolute. */
  path: string;
  /** Where it failed. */
  line?: number;
  /** The first line of why. */
  words?: string;
  /** It passed: known only of a test that failed before and was run again. */
  passed?: true;
}
/** Since 1.2.0, when the command ran tests: what the runner counted, the tests it named, and files of which every other test passed. */
export interface RunTests { failed: number; list: RunTest[]; whole: string[] }
export interface LastRun {
  /** Another one for every run. */
  id: string;
  /** Its first line as Terminal shows it; null when Terminal did not keep it. */
  command: string | null;
  /** The folder it ran in, "" when that is not known. */
  folder: string;
  /** Unix ms, and how long it took. */
  endedAt: number;
  took: number;
  exit: number;
  /** Everything it named, also what is not listed in `files`. */
  errors: number;
  warnings: number;
  /** It named more than were counted. */
  more?: true;
  files: RunFile[];
  /** Fewer errors than an earlier try of the same command. */
  left: { now: number; of: number } | null;
  /** How often it ran since it last passed, this one too. */
  tries: number;
  /** The same command is running again now. */
  running: boolean;
  /** It goes on by itself after each save (a watch mode), so there is nothing to run again. */
  watching?: true;
  tests?: RunTests;
}
export interface LastRunState { v: 1; run: LastRun | null }

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** The state to publish: at most 40 problems, their words cut, and fewer of both if it would not fit the link. */
export function fitLastRun(run: LastRun | null): LastRunState {
  if (!run) return { v: 1, run: null };
  for (let max: number = LAST_RUN_LIMITS.problems; ; max = Math.floor(max * 0.75)) {
    let room = max;
    const files = run.files.flatMap((f): RunFile[] => {
      const problems = f.path.length > LAST_RUN_LIMITS.path ? [] : f.problems.slice(0, room).map((p) => ({ ...p, words: cut(p.words, LAST_RUN_LIMITS.words) }));
      room -= problems.length;
      return problems.length ? [{ path: f.path, problems }] : [];
    });
    // A list that was cut says nothing of the rest of a file.
    const tests = run.tests && fitTests(run.tests, max);
    const state: LastRunState = { v: 1, run: { ...run, ...(tests ? { tests } : {}), command: run.command === null ? null : cut(run.command, LAST_RUN_LIMITS.command), folder: run.folder.length > LAST_RUN_LIMITS.path ? "" : run.folder, files } };
    if (max === 0 || JSON.stringify(state).length <= ROOM) return state;
  }
}

function fitTests(t: RunTests, max: number): RunTests {
  const list = t.list.filter((x) => x.path.length <= LAST_RUN_LIMITS.path && x.name.length <= LAST_RUN_LIMITS.command).slice(0, max).map((x) => ({ ...x, ...(x.words ? { words: cut(x.words, LAST_RUN_LIMITS.words) } : {}) }));
  const whole = list.length < t.list.length ? [] : t.whole.filter((p) => p.length <= LAST_RUN_LIMITS.path);
  return { failed: t.failed, list, whole: whole.slice(0, Math.min(LAST_RUN_LIMITS.files, max)) };
}

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown, max: number): string | null => (typeof v === "string" ? v.replace(/\p{Cc}+/gu, " ").slice(0, max) : null);
const whole = (v: unknown, min: number, max: number): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= min ? Math.min(v, max) : null);
const MAX = Number.MAX_SAFE_INTEGER;

/** A provider's state, as a consumer reads it. Never throws: what cannot be trusted is dropped, and a run without its own facts is no run. */
export function parseLastRun(v: unknown): LastRun | null {
  const s = rec(v), r = rec(s?.run);
  if (!r || s?.v !== 1) return null;
  const id = text(r.id, 80), endedAt = whole(r.endedAt, 0, MAX), exit = whole(r.exit, 0, 255);
  if (!id || endedAt === null || exit === null) return null;
  let room: number = LAST_RUN_LIMITS.problems;
  const files = (Array.isArray(r.files) ? r.files : []).flatMap((x): RunFile[] => {
    const f = rec(x), path = f?.path;
    if (typeof path !== "string" || !path || path.length > LAST_RUN_LIMITS.path || /\p{Cc}/u.test(path)) return [];
    const problems = (Array.isArray(f?.problems) ? f.problems : []).flatMap((y): RunProblem[] => {
      const p = rec(y), line = whole(p?.line, 1, MAX), column = whole(p?.column, 1, MAX), words = text(p?.words, LAST_RUN_LIMITS.words);
      return line === null || !words || room-- <= 0 ? [] : [{ line, ...(column === null ? {} : { column }), words, ...(p?.warning === true ? { warning: true as const } : {}) }];
    });
    return problems.length ? [{ path, problems }] : [];
  });
  const t = rec(r.tests), tests = t && readTests(t);
  const l = rec(r.left), now = whole(l?.now, 1, LAST_RUN_LIMITS.count), of = whole(l?.of, 1, LAST_RUN_LIMITS.count);
  return {
    id, command: text(r.command, LAST_RUN_LIMITS.command), folder: text(r.folder, LAST_RUN_LIMITS.path) ?? "", endedAt, took: whole(r.took, 0, MAX) ?? 0, exit,
    errors: whole(r.errors, 0, LAST_RUN_LIMITS.count) ?? 0, warnings: whole(r.warnings, 0, LAST_RUN_LIMITS.count) ?? 0, ...(r.more === true ? { more: true as const } : {}), files,
    left: now !== null && of !== null && now < of ? { now, of } : null, tries: whole(r.tries, 1, LAST_RUN_LIMITS.count) ?? 1, running: r.running === true, ...(r.watching === true ? { watching: true as const } : {}), ...(tests ? { tests } : {}),
  };
}

const goodPath = (v: unknown): v is string => typeof v === "string" && !!v && v.length <= LAST_RUN_LIMITS.path && !/\p{Cc}/u.test(v);
function readTests(t: Record<string, unknown>): RunTests {
  const all = Array.isArray(t.list) ? t.list : [];
  const list = all.slice(0, LAST_RUN_LIMITS.tests).flatMap((x): RunTest[] => {
    const r = rec(x), name = text(r?.name, LAST_RUN_LIMITS.command), line = whole(r?.line, 1, MAX), words = text(r?.words, LAST_RUN_LIMITS.words), path = r?.path;
    return name && goodPath(path) ? [{ name, path, ...(line === null ? {} : { line }), ...(words ? { words } : {}), ...(r?.passed === true ? { passed: true as const } : {}) }] : [];
  });
  // One failed test that could not be read would leave its file looking better than it is.
  return { failed: whole(t.failed, 0, LAST_RUN_LIMITS.count) ?? 0, list, whole: list.length === all.length && Array.isArray(t.whole) ? t.whole.filter(goodPath).slice(0, LAST_RUN_LIMITS.files) : [] };
}

/** What `again` answers: the command is at its prompt, or why it is not, in plain words. */
export type LastRunAnswer = { ok: true } | { ok: false; say: string };
export function parseLastRunAnswer(v: unknown): LastRunAnswer {
  const a = rec(v);
  return a?.ok === true ? { ok: true } : { ok: false, say: text(a?.say, 300) || "Terminal could not do that. Run the command there" };
}

/** What `read` answers. `ran` is passed on as it came: the Agent checks it as it does one of a hand-off. */
export type LastRunWords = { ok: true; title: string; text: string; ran?: unknown } | { ok: false; say: string };
export const LAST_RUN_TEXT = 40_000;
export function parseLastRunWords(v: unknown): LastRunWords {
  const a = rec(v);
  return a?.ok === true && typeof a.text === "string" && a.text.trim()
    ? { ok: true, title: text(a.title, 80)?.trim() || "Terminal", text: a.text.slice(0, LAST_RUN_TEXT), ...(a.ran === undefined ? {} : { ran: a.ran }) }
    : { ok: false, say: text(a?.say, 300) || "Terminal could not read that command" };
}

/** What the Editor tells, as Terminal reads it; null when any of it is malformed. */
export function parseRunEnded(v: unknown): RunEnded | null {
  const r = rec(v), exit = whole(r?.exit, 0, 255), endedAt = whole(r?.endedAt, 1, MAX);
  return exit !== null && endedAt !== null && typeof r?.command === "string" && !!r.command.trim() && r.command.length <= 2000 && !/\p{Cc}/u.test(r.command) && typeof r.cwd === "string" && r.cwd.length <= 4096 && !/\p{Cc}/u.test(r.cwd)
    ? { command: r.command, cwd: r.cwd, exit, endedAt } : null;
}
/** What `ended` answers, as the Editor reads it: null when there is nothing to say. */
export function parseRunSince(v: unknown): RunSince | null {
  const r = rec(v), passedAt = whole(r?.passedAt, 1, MAX), since = parseSincePass(r?.since);
  return passedAt === null ? null : { passedAt, changed: whole(r?.changed, 0, MAX), ...(since ? { since } : {}) };
}
