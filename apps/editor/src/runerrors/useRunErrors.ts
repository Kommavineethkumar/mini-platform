// Errors from your last run, in the code (Labs, `labsRunErrors`), the Editor's half. While the switch is on, Terminal tells the last
// run that named lines in files (`coding.lastrun`); the file in front shows its marks, and the status bar goes from one to the
// next, also across files. Nothing is stored, nothing is changed and nothing is run from here.
import type { RefObject } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { LAST_RUN_AGAIN, LAST_RUN_DISMISS, LAST_RUN_LINK, LAST_RUN_RANGE, type LastRun, parseLastRun, parseLastRunAnswer } from "@mini/sdk/last-run";
import type { LinkConsumer } from "@mini/sdk/link";
import type { FolderStat } from "@mini/kit/src/workspacePath";
import { loadedEditorCore } from "../editorCoreLazy";
import { fsx } from "../files";
import { lineNow } from "../gitchanges/files";
import { useLabSwitch } from "../labSwitch";
import { testResults } from "../testresults/results";
import { aboutHere, askFiles, counted, type DeskRun, errorsIn, nextError, rootOf, runAsk, type RunError, whoseRun } from "./model";
import type { RunCallbacks, RunMark } from "./runErrorsField";

interface OpenFile { path: string; mtime: number; kind: string; draft?: boolean; external?: boolean; unavailable?: boolean }
export interface RunErrorsDeps {
  view: RefObject<EditorView>;
  active: RefObject<string | null>;
  front: string | null;
  files: readonly OpenFile[];
  /** Run and fix (../run), when it is in use: the run that finished last is the one to show, its own or Terminal's. */
  desk: { state(): DeskRun; subscribe(fn: () => void): () => void; overtaken(): void } | null;
  /** The text of an open file as it is on disk, as far as the Editor knows. */
  saved(path: string): Text | undefined;
  docOf(path: string): Text | undefined;
  /** The text itself shows, not a preview, a table or a comparison. */
  shows: RefObject<boolean>;
  /** Open a file at a place, or go there in the one that is open. */
  open(path: string, at: { line: number; column?: number }): Promise<unknown>;
}

interface Known { run: LastRun; errors: RunError[] }
const NONE: ReadonlySet<number> = new Set();
/** Host times come in seconds or milliseconds. */
const ms = (t: number): number => (t > 0 && t < 1e11 ? t * 1000 : t);

/** How long "Last run passed" stays. */
export const PASSED_MS = 6000;

export interface RunErrors {
  on: boolean;
  /** There is a run to speak of in the status bar. */
  shown: boolean;
  run: LastRun | null;
  errors: readonly RunError[];
  /** Whose lines were edited since. */
  gone: ReadonlySet<number>;
  /** What is being said at the caret, for a screen reader. */
  said: string | null;
  /** Terminal can be asked to put the command back. */
  canRun: boolean;
  step(dir: 1 | -1): boolean;
  goTo(i: number): void;
  again(): Promise<void>;
  /** The person has seen what the running server printed. */
  dismiss(): void;
  ask(): Promise<void>;
}

export function useRunErrors(d: RunErrorsDeps): RunErrors {
  const on = useLabSwitch("labsRunErrors");
  const [told, setKnown] = useState<Known | null>(null);
  const [theirs, setTheirs] = useState<DeskRun | null>(null), desk = d.desk;
  useEffect(() => {
    if (!on || !desk) { setTheirs(null); return; }
    const look = () => { const { phase, what, startedAt, ms, result } = desk.state(); setTheirs((was) => (was?.phase === phase && was.what === what && was.startedAt === startedAt && was.ms === ms && was.result === result ? was : { phase, what, startedAt, ms, result })); };
    look();
    return desk.subscribe(look);
  }, [on, desk]);
  const whose = told ? whoseRun(told.run, theirs) : "ours", known = whose === "theirs" ? null : told;
  useEffect(() => { if (told && theirs && theirs.phase !== "idle" && whose === "ours") desk?.overtaken(); }, [told, theirs, whose, desk]);
  const [gone, setGone] = useState<{ run: string; which: ReadonlySet<number> }>({ run: "", which: NONE });
  const [said, setSaid] = useState<string | null>(null);
  const [up, setUp] = useState(false);
  const link = useRef<LinkConsumer | null>(null), root = useRef<string | null>(null), last = useRef(-1);
  /** The one being gone to, until its file is in front with its marks. */
  const going = useRef<number | null>(null);
  const now = useRef({ d, known, told, on });
  now.current = { d, known, told, on };
  const goneNow = useRef(gone);
  goneNow.current = gone;

  // ---- what Terminal says
  useEffect(() => {
    if (!on || !mini.link) return;
    let turn = 0, dead = false;
    const c = mini.link.consume(LAST_RUN_LINK, { range: LAST_RUN_RANGE });
    link.current = c;
    const hear = async (run: LastRun | null) => {
      const mine = ++turn;
      if (run) root.current = await rootOf(run, ((p) => mini.fs.stat(p)) as FolderStat, root.current).catch(() => null);
      if (dead || mine !== turn) return;
      testResults.hear(run, root.current);
      const errors = run ? errorsIn(run, root.current) : [];
      const next = run && aboutHere(run, root.current, errors) ? { run, errors } : null;
      if (now.current.told?.run.id !== next?.run.id) { last.current = -1; going.current = null; }
      setKnown(next);
    };
    let heard: LastRun | null = null;
    testResults.disk = (path) => {
      const { d } = now.current, file = d.files.find((f) => f.path === path), text = d.saved(path);
      return file && text && !file.draft && !file.external && !file.unavailable ? { text, mtime: ms(file.mtime) } : null;
    };
    const offs = [
      c.on("status", (s) => setUp(s.state === "up")),
      c.on("state", (v) => { heard = parseLastRun(v); void hear(heard); }),
      // Another workspace is another folder: the same run may be about it, or not.
      mini.on("context", () => { testResults.clear(); root.current = null; setKnown(null); void hear(heard); }),
    ];
    return () => { dead = true; for (const off of offs) off(); c.close(); link.current = null; testResults.clear(); setUp(false); setKnown(null); setSaid(null); };
  }, [on]);

  // ---- the marks in the file in front
  const drop = useCallback((run: string, which: readonly number[]) => {
    if (!which.length) return;
    const g = goneNow.current, next = { run, which: new Set([...(g.run === run ? g.which : []), ...which]) };
    goneNow.current = next;
    setGone(next);
  }, []);
  const step = useRef<(dir: 1 | -1) => boolean>(() => false), walk = useRef<(dir: 1 | -1) => boolean>(() => false);
  const calls = useMemo<RunCallbacks>(() => ({ onGone: drop, onShow: setSaid }), [drop]);

  /** Bring the marks of the file in front up to the run. A buffer keeps its own marks through edits and saves, so one run is put in once. */
  const place = useCallback(() => {
    const { d, known, on } = now.current, v = d.view.current, core = loadedEditorCore(), path = d.active.current;
    if (!v || !core || !path) return;
    const file = d.files.find((f) => f.path === path), mine = (known?.errors ?? []).flatMap((e, i) => (e.file === path ? [{ e, i }] : []));
    if (!on || !known || !file || file.kind !== "text" || file.draft || !mine.length) { core.showRunErrors(v, null, calls); return; }
    const { run } = known;
    if (core.runShown(v) === run.id) return;
    const disk = d.saved(path), doc = v.state.doc, marks: RunMark[] = [], changed: number[] = [];
    // Written since the run began: the run read another text, and which of its lines are still there is not known.
    const sure = !!disk && !file.external && !file.unavailable && ms(file.mtime) <= run.endedAt - run.took;
    const before = disk && !disk.eq(doc) ? disk.toString() : null, after = before === null ? "" : doc.toString();
    for (const { e, i } of mine) {
      const line = before === null || !sure ? e.line : lineNow(before, after, e.line);
      if (!sure || !disk || e.line > disk.lines || line > doc.lines || disk.line(e.line).text !== doc.line(line).text) { changed.push(i); continue; }
      marks.push({ i, file: e.file, ...(counted(known.errors, i) ? {} : { pass: true }), line, ...(e.column ? { column: e.column } : {}), words: e.words, warning: e.warning, ...(run.server ? { server: true } : {}) });
    }
    core.showRunErrors(v, { id: run.id, marks }, calls);
    drop(run.id, changed);
  }, [calls, drop]);
  const stamp = d.files.map((f) => `${f.path}\0${f.mtime}`).join("\n");
  const arrive = useCallback(() => {
    place();
    const { d, known } = now.current, i = going.current, v = d.view.current, core = loadedEditorCore();
    if (i === null || !v || !core || known?.errors[i]?.file !== d.active.current || core.runShown(v) !== known?.run.id) return;
    going.current = null;
    core.goToRunError(v, i);
  }, [place]);
  useEffect(arrive, [arrive, on, known, d.front, stamp]);

  // ---- going there
  const goTo = useCallback((i: number) => {
    const { d, known } = now.current, e = known?.errors[i];
    if (!e) return;
    last.current = i;
    const at = { line: e.line, ...(e.column ? { column: e.column } : {}) };
    going.current = null;
    // Opened first also when it is in front: its preview or its changes may be showing instead of the text.
    void d.open(e.file, at).then(() => { if (last.current === i) { going.current = i; arrive(); } }, () => { /* the Editor said why it could not be opened */ });
  }, [arrive]);
  step.current = (dir) => {
    const { d, known } = now.current, errors = known?.errors ?? [], g = goneNow.current, which = g.run === known?.run.id ? g.which : NONE;
    if (!errors.length) return false;
    const v = d.view.current, core = loadedEditorCore(), here = d.active.current;
    const p = v && core && errors.some((e) => e.file === here) ? core.runPlace(v) : null;
    let at = last.current;
    if (p && p.open === null) {
      const i = dir > 0 ? p.after : p.before;
      if (i !== null && counted(errors, i)) { goTo(i); return true; }
      // Past the last one of this file: on to the next file.
      const mine = errors.flatMap((e, k) => (e.file === here ? [k] : []));
      at = i ?? (dir > 0 ? mine.at(-1) : mine[0]) ?? at;
    } else if (p) at = p.open ?? at;
    if (at < 0 && dir < 0) at = 0;
    const i = nextError(errors, which, at, dir);
    if (i !== null) goTo(i);
    return i !== null;
  };

  /** F8: also through what else is marked in the file in front, in the order of the text, and then on to the next file. */
  walk.current = (dir) => {
    const { d, known } = now.current, errors = known?.errors ?? [], v = d.view.current, core = loadedEditorCore(), here = d.active.current;
    if (!errors.length) return false;
    const stops = v && core && here ? core.stopsNow(v).filter((s) => d.shows.current || s.last !== undefined) : [];
    if (!v || !core || stops.every((s) => s.last !== undefined)) return step.current(dir);
    const go = (s: (typeof stops)[number] | undefined) => { if (s?.last !== undefined) goTo(s.last); else s?.go(); };
    const next = core.nextStop(v, stops, dir);
    if (next) { go(next); return true; }
    const g = goneNow.current, mine = errors.flatMap((e, k) => (e.file === here ? [k] : [])), at = (dir > 0 ? mine.at(-1) : mine[0]) ?? last.current;
    const i = nextError(errors, g.run === known?.run.id ? g.which : NONE, dir < 0 ? Math.max(at, 0) : at, dir);
    if (i === null || errors[i]?.file === here) go(dir > 0 ? stops[0] : stops.at(-1)); else goTo(i);
    return true;
  };

  // F8 wherever the keyboard is in the Editor, before the text's own keys. Of a run that was started here (../run) it is that one's: only one of the two has errors.
  const any = !!known?.errors.length;
  useEffect(() => {
    if (!any) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "F8" || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof Element && e.target.closest('[role="dialog"]')) return;
      if (walk.current(e.shiftKey ? -1 : 1)) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [any]);

  // ---- the two buttons of the list
  const again = useCallback(async () => {
    const run = now.current.known?.run, c = link.current;
    if (!run || !c) return;
    try {
      const a = parseLastRunAnswer(await c.call(LAST_RUN_AGAIN, { id: run.id }));
      if (!a.ok) mini.ui.toast(a.say);
    } catch { mini.ui.toastError("Terminal did not answer. Run the command there."); }
  }, []);
  const dismiss = useCallback(() => {
    const run = now.current.known?.run;
    if (!run) return;
    setKnown(null); // gone here at once, and in Terminal, which tells them again only when they are new
    void link.current?.call(LAST_RUN_DISMISS, { id: run.id }).catch(() => { /* Terminal is gone, and its errors with it */ });
  }, []);
  const ask = useCallback(async () => {
    const { known, d } = now.current;
    if (!known) return;
    const texts = new Map<string, string>(), g = goneNow.current;
    for (const path of askFiles(known.errors)) {
      const open = d.docOf(path);
      try { texts.set(path, open ? open.toString() : await fsx.read(path)); } catch { /* gone or not text: its errors are still named */ }
    }
    try { await mini.intents.send(runAsk(known.run, known.errors, g.run === known.run.id ? g.which : NONE, texts)); }
    catch { mini.ui.toastError("Could not hand the errors to the Agent. Try again."); }
  }, []);

  const shownRun = whose === "ours" ? known?.run ?? null : null, passed = !!shownRun && !shownRun.running && shownRun.exit === 0 && !shownRun.errors;
  const [over, setOver] = useState("");
  useEffect(() => {
    if (!shownRun || !passed) return;
    const t = setTimeout(() => setOver(shownRun.id), PASSED_MS);
    return () => clearTimeout(t);
  }, [shownRun?.id, passed]);

  const stepNow = useCallback((dir: 1 | -1) => step.current(dir), []);
  return { on, shown: on && !!shownRun && over !== shownRun.id, run: known?.run ?? null, errors: known?.errors ?? [], gone: gone.run === known?.run.id ? gone.which : NONE, said, canRun: up && !known?.run.watching, step: stepNow, goTo, again, dismiss, ask };
}
