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
import { aboutHere, askFiles, errorsIn, rootOf, runAsk, type RunError, sameCommand } from "./model";
import type { ErrorField } from "./errorField";
import { type ErrorMarks, type ErrorMarksDeps, useErrorMarks } from "./useErrorMarks";

export interface RunErrorsDeps extends ErrorMarksDeps {
  /** Run and fix (../run), when it is in use: what it started it marks itself. */
  desk: { state(): { what: { command: string } | null }; subscribe(fn: () => void): () => void } | null;
  docOf(path: string): Text | undefined;
}

/** The marks of the last run, in the lazy editor chunk. */
const lastRunField = (core: { runMarks: ErrorField }) => core.runMarks;

interface Known { run: LastRun; errors: RunError[] }

export interface RunErrors extends Omit<ErrorMarks, "restart"> {
  on: boolean;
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
  const [theirs, setTheirs] = useState<string | null>(null), desk = d.desk;
  useEffect(() => {
    if (!on || !desk) { setTheirs(null); return; }
    const look = () => setTheirs(desk.state().what?.command ?? null);
    look();
    return desk.subscribe(look);
  }, [on, desk]);
  const known = told && theirs !== null && sameCommand(told.run, theirs) ? null : told;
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
      const errors = run ? errorsIn(run, root.current) : [];
      const next = run && aboutHere(run, root.current, errors) ? { run, errors } : null;
      if (now.current.told?.run.id !== next?.run.id) restart();
      setKnown(next);
    };
    let heard: LastRun | null = null;
    const offs = [
      c.on("status", (s) => setUp(s.state === "up")),
      c.on("state", (v) => { heard = parseLastRun(v); void hear(heard); }),
      // Another workspace is another folder: the same run may be about it, or not.
      mini.on("context", () => { root.current = null; setKnown(null); void hear(heard); }),
    ];
    return () => { dead = true; for (const off of offs) off(); c.close(); link.current = null; setUp(false); setKnown(null); };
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

  return { on, run: known?.run ?? null, errors: known?.errors ?? [], gone: marks.gone, said: marks.said, canRun: up && !known?.run.watching, step: marks.step, goTo: marks.goTo, again, ask };
}
