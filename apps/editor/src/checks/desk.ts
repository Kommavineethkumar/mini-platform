// "Check as I write" (Labs, `labsCheck`): what may run, when it runs, and what it last said. Nothing here starts before the person
// said yes to that very program in that project, and nothing waits for it: a Save and typing go on whatever a checker does.
//
// Programs are started through `host.process` like the formatter's (../projectformat/desk.ts): one program from the manifest's
// list, its arguments one by one, no shell, a time limit, and everything it started ended with it. One run at a time for each
// tool; whoever comes later waits, and of several that wait the newest stays. A tool that is slow rests as long as it took.
import { mini } from "@mini/sdk";
import type { ProcessFound } from "@mini/types";
import type { Problem } from "../problems/list";
import { fsx } from "../files";
import { toHostPath } from "../paths";
import { allowedIn, grant, refusalLine } from "../projectformat/desk";
import { allowedFor } from "../projectformat/model";
import { commandLine, type Look } from "../projectformat/tools";
import { fold, fromWords, type Item, type Lines, LIVE_LIMIT_MS, MOST_OF_FILE, movedLines, pauseFor, placed, restFor, FIRST_MS, SAVED_LIMIT_MS, SAVED_MS, TOO_SLOW_LIVE_MS } from "./model";
import { type Finding, type Ran, readCheck } from "./read";
import { CHECK_NAME, checkArgs, checkCommand, type Checker, checkerKey, checkersFor, type CheckId } from "./tools";

/** The editor's `Text`, as far as this needs it. */
export interface Doc extends Lines { toJSON(): string[]; toString(): string; eq(other: Doc): boolean }
export interface DeskHost {
  workspace(): string;
  /** Programs can't be asked for now: the folder was taken back, or there is none. */
  taken(): boolean;
  /** Someone looks at the Editor. */
  active(): boolean;
  /** The battery is low and not charging, as far as this computer says. */
  low(): boolean;
  /** The text in front, when it is a file of the workspace. */
  front(): string | null;
  /** A file's text as it is typed; null when it is not open. `crlf`: how the file on disk ends its lines. */
  text(path: string): { doc: Doc; crlf: boolean } | null;
  /** An open file as it is on disk, and when it was last written (ms). */
  disk(path: string): { doc: Doc; mtime: number } | null;
  /** The files that are open. */
  open(): readonly string[];
  changed(): void;
  now(): number;
}

export type Standing =
  /** There, and the person was not asked yet. */
  | "unasked" | "ready"
  /** Switched off for this project. */
  | "off" | "missing" | "outside" | "refused";
/** One checker of the file in front, as things stand. */
export interface Stand {
  checker: Checker;
  is: Standing;
  /** Its folder and program on this computer, once found. */
  folder: string;
  whose: "project" | "computer";
  program: string;
  command: string;
  /** Why it can't run. */
  line?: string;
}
/** What a tool did last. */
export interface Last { at: number; took: number; /** Why there is no answer. */ held?: string; /** It took too long twice: only a press starts it now. */ asleep?: boolean; busy: boolean; cut?: boolean }

/** A problem of a file that is not in front, for the list and the count. */
export interface Known { line: number; words: string; /** Who found it. */ from: string; warning: boolean }

interface Answer { checker: Checker; /** The one file it is about; none for a whole project. */ path: string | null; findings: Map<string, Finding[]>; began: number; /** The texts its lines count in: what was handed over, or what was on disk. */ was: Map<string, Doc> }
type Why = "pause" | "save" | "open" | "asked";
interface Want { stand: Stand; path: string; why: Why; at: number }
interface Lane { busy: boolean; want?: Want; timer?: ReturnType<typeof setTimeout>; cost: number; ended: number; slow: number; last?: Last; /** This Biome knows only the plain report. */ plain?: boolean }

/** Programs of two tools at once at most. */
const AT_ONCE = 2;
const answerKey = (c: Checker, path: string) => (c.scope === "project" ? checkerKey(c) : `${checkerKey(c)}\n\n${path}`);

const looker = (): Look => {
  const names = new Map<string, Promise<string[]>>(), texts = new Map<string, Promise<string | null>>();
  const once = <T>(map: Map<string, Promise<T>>, key: string, get: () => Promise<T>) => { const had = map.get(key) ?? get(); map.set(key, had); return had; };
  return {
    names: (dir) => once(names, dir, async () => (await fsx.list(dir)).map((e) => e.name)),
    read: (path) => once(texts, path, async () => { try { const t = await fsx.read(path); return typeof t === "string" && t.length <= 1024 * 1024 ? t : null; } catch { return null; } }),
  };
};

/** The checkers for `path` as things are now. Files are read; nothing runs. */
export async function standings(ws: string, path: string): Promise<Stand[]> {
  const checkers = await checkersFor(path, looker());
  if (!checkers.length) return [];
  const allowed = await allowedIn(ws), out: Stand[] = [];
  for (const root of new Set(checkers.map((c) => c.root))) {
    const here = checkers.filter((c) => c.root === root);
    let r: ProcessFound | null = null, line = "";
    try { r = await mini.cap<ProcessFound>("host.process", "find", { commands: here.map((c) => c.tool), cwd: toHostPath(root) }); } catch (e) { line = refusalLine(e, "check this file"); }
    for (const checker of here) {
      const copy = r?.found.find((f) => f.command === checker.tool), program = copy?.project ?? copy?.computer ?? "", whose = copy?.project ? "project" as const : "computer" as const;
      const base = { checker, folder: r?.folder ?? "", whose, program, command: commandLine(program || checker.tool, checkCommand(checker, path)) };
      if (!r) { out.push({ ...base, is: "refused", line }); continue; }
      // Nothing in a project asks for ShellCheck: where it is not there, there is nothing to say.
      if (!program) { if (checker.from) out.push({ ...base, is: copy?.projectOutside ? "outside" : "missing" }); continue; }
      const yes = allowedFor(allowed, { folder: r.folder, tool: checker.tool, whose, program });
      out.push({ ...base, is: yes?.check === true ? "ready" : yes?.check === false ? "off" : "unasked" });
    }
  }
  return out.sort((a, b) => checkers.indexOf(a.checker) - checkers.indexOf(b.checker));
}

export type CheckDesk = ReturnType<typeof makeCheckDesk>;
export function makeCheckDesk(host: DeskHost) {
  /** Goes up with everything that makes older answers go nowhere: another workspace, or the end. */
  let turn = 0, closed = false, running = 0;
  /** Goes up with every answer that comes or goes; what was worked out for a text holds as long as it and the text do. */
  let version = 0;
  const kept = new Map<string, { version: number; doc: Doc; mtime: number; list: Known[] }>();
  const lanes = new Map<CheckId, Lane>(), answers = new Map<string, Answer>(), stands = new Map<string, Stand[]>();
  const laneOf = (tool: CheckId): Lane => { let l = lanes.get(tool); if (!l) { l = { busy: false, cost: 0, ended: 0, slow: 0 }; lanes.set(tool, l); } return l; };
  const tell = () => { version++; if (!closed) host.changed(); };

  const wait = (l: Lane, tool: CheckId, ms: number) => { clearTimeout(l.timer); l.timer = setTimeout(() => { l.timer = undefined; pump(tool); }, Math.max(0, ms)); };
  const want = (stand: Stand, path: string, why: Why, ms: number) => {
    const l = laneOf(stand.checker.tool);
    // A run for the project that waits is not put off by one more save, and never by a pause.
    l.want = { stand, path, why: l.want?.why === "asked" ? "asked" : why, at: host.now() };
    wait(l, stand.checker.tool, ms);
  };
  const pump = (tool: CheckId) => {
    const l = laneOf(tool), w = l.want;
    if (!w || l.busy || l.timer || closed || host.taken() || !host.active()) return; // seen again, or freed, it comes back here
    if (w.why !== "asked") {
      if (l.slow > 1 || (host.low() && !w.stand.checker.live)) { l.want = undefined; return; }
      const rest = l.ended + restFor(l.cost) - host.now();
      if (rest > 0) { wait(l, tool, rest); return; }
    }
    if (running >= AT_ONCE) return;
    l.want = undefined;
    void run(l, w);
  };
  const pumpAll = () => { for (const tool of [...lanes.keys()]) pump(tool); };

  const run = async (l: Lane, w: Want): Promise<void> => {
    const { checker } = w.stand, mine = turn, name = CHECK_NAME[checker.tool], typed = checker.live ? host.text(w.path) : null;
    if (checker.live && !typed) return;
    // Linters write the whole text into their answer, and the host hands back 1 MB of it.
    if (typed && typed.doc.length > 800_000) { l.last = { at: host.now(), took: 0, held: `This file is too large for ${name} to check as you type.`, busy: false }; tell(); return; }
    const text = typed ? (typed.crlf ? typed.doc.toJSON().join("\r\n") : typed.doc.toString()) : "", key = answerKey(checker, w.path), began = host.now();
    const was = new Map<string, Doc>();
    // What it is about to read of the open files: a clock is not needed to know those again.
    if (typed) was.set(w.path, typed.doc); else for (const p of host.open()) { const d = host.disk(p); if (d) was.set(p, d.doc); }
    l.busy = true; running++;
    l.last = { at: l.last?.at ?? 0, took: l.last?.took ?? 0, ...(l.last?.held ? { held: l.last.held } : {}), busy: true };
    tell();
    let held: string | undefined, cut = false, timedOut = false;
    const start = (plain: boolean) => mini.cap<Ran>("host.process", "run", { command: checker.tool, args: checkArgs(checker, w.path, plain), cwd: toHostPath(checker.root), from: w.stand.whose, ...(typed ? { stdin: text } : {}), timeoutMs: checker.live ? LIVE_LIMIT_MS : SAVED_LIMIT_MS });
    try {
      let ran = await start(l.plain === true), got = readCheck(checker, ran, w.path, text, w.stand.folder);
      if (!got.ok && got.again && mine === turn) { l.plain = true; ran = await start(true); got = readCheck(checker, ran, w.path, text, w.stand.folder); }
      if (mine !== turn || closed) return;
      timedOut = ran.timedOut;
      if (timedOut) held = `${name} took longer than ${checker.live ? "20 seconds" : "3 minutes"}, so it was stopped.`;
      else if (!got.ok) held = got.line ? `${name} could not check: ${got.line}.` : `${name} stopped without saying why.`;
      else {
        const by = new Map<string, Finding[]>();
        for (const f of got.findings) { const at = by.get(f.path); if (!at) by.set(f.path, [f]); else if (at.length < MOST_OF_FILE) at.push(f); else cut = true; }
        cut ||= got.cut === true;
        answers.set(key, { checker, path: checker.scope === "project" ? null : w.path, findings: by, began, was });
      }
      // What it said before is about another text; with no new answer it would stand there as if it were still so.
      if (held) answers.delete(key);
    } catch (e) {
      if (mine !== turn || closed) return;
      held = refusalLine(e, "check this file");
      answers.delete(key);
      stands.delete(w.path); // the program may be gone: the next look says so
    } finally {
      running--;
      if (mine === turn && !closed) {
        l.busy = false; l.ended = host.now(); l.cost = l.ended - began;
        l.slow = timedOut ? l.slow + 1 : 0;
        l.last = { at: l.ended, took: l.cost, ...(held ? { held } : {}), ...(l.slow > 1 ? { asleep: true } : {}), ...(cut ? { cut } : {}), busy: false };
        tell();
      }
      pumpAll();
    }
  };

  const ready = (path: string) => (stands.get(path) ?? []).filter((s) => s.is === "ready");
  /** Whether this text was checked, as it is. */
  const fresh = (s: Stand, path: string): boolean => {
    const a = answers.get(answerKey(s.checker, path));
    if (!a) return false;
    if (s.checker.live) { const t = host.text(path)?.doc, w = a.was.get(path); return !!t && !!w && w.eq(t); }
    const d = host.disk(path), read = a.was.get(path);
    return !d || (read ? read.eq(d.doc) : d.mtime <= a.began);
  };
  const docFor = (a: Answer, path: string): Doc | null => {
    const had = a.was.get(path);
    if (had) return had;
    // The checker read the disk: an open file that was not written since says what it read.
    const d = host.disk(path);
    if (!d || d.mtime > a.began) return null;
    a.was.set(path, d.doc);
    return d.doc;
  };

  const look = async (path: string): Promise<Stand[]> => {
    const mine = turn, ws = host.workspace(), found = await standings(ws, path);
    if (mine !== turn || closed) return [];
    stands.set(path, found);
    if (stands.size > 60) { const first = stands.keys().next().value; if (first !== undefined && first !== path) stands.delete(first); }
    // A program that is not allowed any more says nothing any more.
    for (const s of found) if (s.is !== "ready") { const l = lanes.get(s.checker.tool); if (l?.want) l.want = undefined; for (const [k, a] of answers) if (checkerKey(a.checker) === checkerKey(s.checker)) answers.delete(k); }
    tell();
    return found;
  };

  /** The problems of a file as they stand in the text it has now. */
  const problems = (path: string, now: Doc): Problem[] => {
    const items: Item<Problem>[] = [];
    for (const a of answers.values()) {
      const list = a.findings.get(path), was = list && docFor(a, path);
      if (!list || !was) continue;
      const moved = movedLines(was, () => was.toJSON(), now, () => now.toJSON());
      for (const f of list) {
        const p = placed(f, was, now, moved, a.checker.live);
        if (p) items.push({ f, line: lineAt(now, p.from), value: p });
      }
    }
    return fold(items).map((i) => i.value);
  };

  /** The same for an open file that is not in front: asked for with every count, and worked out again only when something is new. */
  const known = (path: string, now: Doc): Known[] => {
    const mtime = host.disk(path)?.mtime ?? 0, had = kept.get(path);
    if (had && had.version === version && had.doc === now && had.mtime === mtime) return had.list;
    const list = problems(path, now).map((x): Known => ({ line: lineAt(now, x.from), words: x.words, from: x.source ?? "", warning: x.warning === true }));
    kept.set(path, { version, doc: now, mtime, list });
    return list;
  };

  return {
    stands: (path: string): readonly Stand[] => stands.get(path) ?? [],
    last: (tool: CheckId): Last | undefined => lanes.get(tool)?.last,
    /** The file in front changed: see what checks it, and have it checked where it was not. */
    front: async (path: string): Promise<void> => {
      await look(path);
      if (host.front() !== path) return;
      for (const s of ready(path)) if (!fresh(s, path)) want(s, path, "open", FIRST_MS);
    },
    look,
    edited: (path: string): void => {
      for (const s of ready(path)) {
        const l = laneOf(s.checker.tool);
        if (s.checker.live && l.cost <= TOO_SLOW_LIVE_MS) want(s, path, "pause", pauseFor(l.cost));
      }
    },
    saved: async (path: string): Promise<void> => {
      // The settings may be what was saved.
      const found = await look(path);
      // What was saved can be another file than the one in front, and a whole project hears of each.
      for (const s of found) if (s.is === "ready" && (s.checker.scope === "project" || !fresh(s, path))) want(s, path, "save", SAVED_MS);
    },
    /** The person asked: now, whatever it cost the last time. */
    now: (path: string): void => { for (const s of ready(path)) { const l = laneOf(s.checker.tool); l.slow = 0; want(s, path, "asked", 0); } },
    /** Someone looks again, or access came back. */
    wake: pumpAll,
    allow: async (list: readonly Stand[], on: boolean, now: number): Promise<void> => { await grant(host.workspace(), list.map((s) => ({ folder: s.folder, tool: s.checker.tool, whose: s.whose, program: s.program, at: now, check: on }))); },
    problems,
    /** What is known of every file but `path`, by file: of an open one as its text is now, saved or not. */
    others: (path: string | null): Map<string, Known[]> => {
      const out = new Map<string, Known[]>();
      for (const p of [...new Set([...answers.values()].flatMap((a) => [...a.findings.keys()]))].sort()) {
        if (p === path) continue;
        const now = host.text(p)?.doc;
        const list = now ? known(p, now)
          : fold([...answers.values()].flatMap((a) => (a.findings.get(p) ?? []).map((f): Item<Finding> => ({ f, line: f.at.line, value: f })))).map(({ value: f }): Known => ({ line: f.at.line, words: f.words, from: fromWords(f), warning: f.warning }));
        if (list.length) out.set(p, list);
      }
      return out;
    },
    /** The checker for this kind of file answered after `since`, so what it does not say is not so any more. */
    answered: (tool: CheckId, path: string, since: number): boolean => [...answers.values()].some((a) => (a.checker.tool === tool || (tool === "tsc" && a.checker.tool === "vue-tsc")) && a.began >= since && (a.path === path || (a.path === null && (!a.checker.root || path.startsWith(`${a.checker.root}/`))))),
    findings: (path: string): Finding[] => [...answers.values()].flatMap((a) => a.findings.get(path) ?? []),
    /** The tab closed: what was said of its text goes; what a whole project's check said stays. */
    forget: (path: string): void => { stands.delete(path); kept.delete(path); for (const [k, a] of answers) if (a.path === path) answers.delete(k); version++; },
    clear: (): void => {
      turn++;
      for (const l of lanes.values()) clearTimeout(l.timer);
      lanes.clear(); answers.clear(); stands.clear(); kept.clear();
      tell();
    },
    close: (): void => { closed = true; turn++; for (const l of lanes.values()) clearTimeout(l.timer); },
  };
}

function lineAt(doc: Lines, pos: number): number {
  let lo = 1, hi = doc.lines;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (doc.line(mid).from <= pos) lo = mid; else hi = mid - 1; }
  return lo;
}
