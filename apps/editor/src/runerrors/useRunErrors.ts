// Errors from your last run, in the code (Labs, `labsRunErrors`), the Editor's half. While the switch is on, Terminal tells the last
// run that named lines in files (`coding.lastrun`); the file in front shows its marks, and the status bar goes from one to the
// next, also across files. Nothing is stored, nothing is changed and nothing is run from here.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Text } from "@codemirror/state";
import { mini } from "@mini/sdk";
import { LAST_RUN_AGAIN, LAST_RUN_LINK, LAST_RUN_RANGE, type LastRun, parseLastRun, parseLastRunAnswer } from "@mini/sdk/last-run";
import type { LinkConsumer } from "@mini/sdk/link";
import type { FolderStat } from "@mini/kit/src/workspacePath";
import { fsx } from "../files";
import { useLabSwitch } from "../labSwitch";
import { testResults } from "../testresults/results";
import { aboutHere, askFiles, type DeskRun, errorsIn, rootOf, runAsk, type RunError, whoseRun } from "./model";
import type { ErrorField } from "./errorField";
import { type ErrorMarks, type ErrorMarksDeps, hostMs, useErrorMarks } from "./useErrorMarks";

export interface RunErrorsDeps extends ErrorMarksDeps {
  /** Run and fix (../run), when it is in use: the run that finished last is the one to show, its own or Terminal's. */
  desk: { state(): DeskRun; subscribe(fn: () => void): () => void; overtaken(): void } | null;
  docOf(path: string): Text | undefined;
}

/** The marks of the last run, in the lazy editor chunk. */
const lastRunField = (core: { runMarks: ErrorField }) => core.runMarks;

interface Known { run: LastRun; errors: RunError[] }

/** How long "Last run passed" stays. */
export const PASSED_MS = 6000;

export interface RunErrors extends Omit<ErrorMarks, "restart"> {
  on: boolean;
  /** There is a run to speak of in the status bar. */
  shown: boolean;
  run: LastRun | null;
  errors: readonly RunError[];
  /** Terminal can be asked to put the command back. */
  canRun: boolean;
  again(): Promise<void>;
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
  const [up, setUp] = useState(false);
  const link = useRef<LinkConsumer | null>(null), root = useRef<string | null>(null);
  const now = useRef({ d, known, told, on });
  now.current = { d, known, told, on };
  const named = useMemo(() => known && { id: known.run.id, errors: known.errors, read: known.run.endedAt - known.run.took }, [known]);
  const marks = useErrorMarks(d, on, named, lastRunField), { restart } = marks;
  const goneNow = useRef(marks.gone);
  goneNow.current = marks.gone;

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
      if (now.current.told?.run.id !== next?.run.id) restart();
      setKnown(next);
    };
    let heard: LastRun | null = null;
    testResults.disk = (path) => {
      const { d } = now.current, file = d.files.find((f) => f.path === path), text = d.saved(path);
      return file && text && !file.draft && !file.external && !file.unavailable ? { text, mtime: hostMs(file.mtime) } : null;
    };
    const offs = [
      c.on("status", (s) => setUp(s.state === "up")),
      c.on("state", (v) => { heard = parseLastRun(v); void hear(heard); }),
      // Another workspace is another folder: the same run may be about it, or not.
      mini.on("context", () => { testResults.clear(); root.current = null; setKnown(null); void hear(heard); }),
    ];
    return () => { dead = true; for (const off of offs) off(); c.close(); link.current = null; testResults.clear(); setUp(false); setKnown(null); };
  }, [on, restart]);

  // ---- the two buttons of the list
  const again = useCallback(async () => {
    const run = now.current.known?.run, c = link.current;
    if (!run || !c) return;
    try {
      const a = parseLastRunAnswer(await c.call(LAST_RUN_AGAIN, { id: run.id }));
      if (!a.ok) mini.ui.toast(a.say);
    } catch { mini.ui.toastError("Terminal did not answer. Run the command there."); }
  }, []);
  const ask = useCallback(async () => {
    const { known, d } = now.current;
    if (!known) return;
    const texts = new Map<string, string>();
    for (const path of askFiles(known.errors)) {
      const open = d.docOf(path);
      try { texts.set(path, open ? open.toString() : await fsx.read(path)); } catch { /* gone or not text: its errors are still named */ }
    }
    try { await mini.intents.send(runAsk(known.run, known.errors, goneNow.current, texts)); }
    catch { mini.ui.toastError("Could not hand the errors to the Agent. Try again."); }
  }, []);

  const shownRun = whose === "ours" ? known?.run ?? null : null, passed = !!shownRun && !shownRun.running && shownRun.exit === 0 && !shownRun.errors;
  const [over, setOver] = useState("");
  useEffect(() => {
    if (!shownRun || !passed) return;
    const t = setTimeout(() => setOver(shownRun.id), PASSED_MS);
    return () => clearTimeout(t);
  }, [shownRun?.id, passed]);

  return { on, shown: on && !!shownRun && over !== shownRun.id, run: known?.run ?? null, errors: known?.errors ?? [], gone: marks.gone, said: marks.said, canRun: up && !known?.run.watching, step: marks.step, goTo: marks.goTo, again, ask };
}
