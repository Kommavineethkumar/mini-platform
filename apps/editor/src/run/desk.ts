// Run and fix (Labs, `labsRun`): one run at a time, from the press to its end. It asks Terminal to run the command in a session of
// its own, waits for that session to say it finished, and reads what it printed. Nothing here starts by itself: a run comes from
// the person's press, or from a save while "Run again each time I save" is ticked for that very command. No view and no SDK.
import { parseRunSince, type RunEnded, type RunSince } from "@mini/sdk/since-pass";
import type { ProjectCommand } from "../../../terminal/src/projectCommands";
import {
  endWords, exitWords, type Found, isGoing, lastLines, names, type Phase, ranNothing, readRemembered, readRun, remember, type Remembered, type Runnable, runKey, sameRun, type Told,
} from "./model";

/** The text of an open file as it is on disk (a CodeMirror `Text`). */
export interface DiskText { toJSON(): string[] }

/** What Terminal answers (apps/terminal/manifest.json, terminal.task.run.v1 and terminal.task.follow.v1). */
interface Start { started: boolean; why?: "busy" | "closed"; sessionId: string; mark: string; cwd: string; shellIntegration: boolean }
interface Look { state: "running" | "finished" | "closed"; exitCode: number | null; output: string; truncated: boolean }

/** What the desk needs of the Editor and of Mini. */
export interface DeskHost {
  workspace(): string;
  call<T>(action: string, input: unknown): Promise<T>;
  /** Save the open files with unsaved text, as a Save would. `held`: those a Save would have to ask about, left as they are. */
  saveAll(): Promise<{ saved: string[]; held: string[] }>;
  /** Each open file's text as the disk has it now: a line number in the output counts in this text. */
  onDisk(): ReadonlyMap<string, DiskText>;
  exists(rel: string): Promise<boolean>;
  /** Why nothing can be run right now (the folder was taken back), or null. */
  refusal(): string | null;
  project(): Promise<ProjectCommand[]>;
  remembered: { load(ws: string): Promise<unknown>; save(ws: string, list: Remembered[]): Promise<void> };
  toast(text: string): void;
  explain(e: unknown): string;
  /** Tell Terminal that a run ended, for what it remembers of the last pass; the answer as it came. */
  ended?(run: RunEnded): Promise<unknown>;
  now(): number;
}

/** What a finished run left to fix, and the texts its line numbers count in. */
export interface Result { id: number; found: Found; disk: ReadonlyMap<string, DiskText> }

export interface DeskState {
  phase: Phase;
  what: Runnable | null;
  startedAt: number;
  /** How long it took, once it ended. */
  ms: number;
  exit: number | null;
  /** The errors to fix. They stay while the command runs again, until that run says what is left. */
  result: Result | null;
  /** The end of what it printed, for a failure that names no place. */
  tail: string[];
  /** One plain sentence about a run that did not go as usual; "" when there is nothing to add. */
  note: string;
  /** Only the end of a very long output was read. */
  cut: boolean;
  /** Its Terminal session, while there is one to show. */
  session: string | null;
  /** Run it again after each save. */
  onSave: boolean;
  /** Waiting for the person: some files could not be saved first. */
  ask: { what: Runnable; files: string[] } | null;
  /** Of a failure: when the command last passed, and what changed since. */
  before: RunSince | null;
  /** Goes up with every end a person should hear about. */
  said: { n: number; words: string };
}

const START: DeskState = { phase: "idle", what: null, startedAt: 0, ms: 0, exit: null, result: null, tail: [], note: "", cut: false, session: null, onSave: false, ask: null, before: null, said: { n: 0, words: "" } };
/** Quiet time after a save before the command runs again: several files are often saved together. */
export const SAVE_PAUSE_MS = 400;
/** How long one question to Terminal waits for the end. */
const WAIT_SECONDS = 50;
/** Pauses after an answer that did not come; past the last one the run is no longer followed. */
const RETRY_MS = [1_000, 3_000, 8_000, 20_000];
const NO_SIGNAL = "Mini can't tell when it ends. Look at it in Terminal. To follow runs here, turn on Shell integration in Terminal's settings.";

const NO_TEST = "No test ran. It may be switched off, or get its name only while the tests run. Terminal shows what the command said.";

export type Desk = ReturnType<typeof makeDesk>;

export function makeDesk(host: () => DeskHost) {
  let state = START;
  const fns = new Set<() => void>();
  const set = (next: Partial<DeskState>) => { state = { ...state, ...next }; for (const fn of [...fns]) fn(); };
  /** The run that counts. Another run, another workspace or the end of the Editor makes an older one's answers go nowhere. */
  let turn = 0, results = 0, closed = false;
  /** The press that counts, while files are being saved for it. */
  let press = 0;
  /** The Terminal session each command had last, and the command it is named after. The single tests of a folder take turns in one. */
  const sessions = new Map<string, { id: string; command: string }>();
  const keyOf = (w: Runnable) => (w.kind === "test" ? `${w.folder}\n\ntest` : runKey(w));
  let timer: ReturnType<typeof setTimeout> | undefined, waiting = false;
  let list: Remembered[] | null = null, listOf = "", listLoad: Promise<void> | null = null;

  const told = (now = host().now()): Told => ({ phase: state.phase, what: state.what, ms: isGoing(state.phase) ? now - state.startedAt : state.ms, found: state.result?.found ?? null, exit: state.exit });
  /** An end: what is on screen changes, and it is said once. */
  const end = (phase: Phase, more: Partial<DeskState> = {}) => {
    const next = { ...state, ...more, phase, ms: state.startedAt ? host().now() - state.startedAt : 0 };
    const words = endWords({ phase, what: next.what, ms: next.ms, found: next.result?.found ?? null, exit: next.exit });
    set({ ...next, said: words ? { n: state.said.n + 1, words } : state.said });
    if (!waiting) return;
    waiting = false;
    if (state.onSave) again(true);
  };

  const loadList = async (): Promise<void> => {
    const ws = host().workspace();
    if (list && listOf === ws) return;
    listLoad ??= (async () => {
      const got = readRemembered(await host().remembered.load(ws).catch(() => null));
      if (host().workspace() === ws) { list = got; listOf = ws; }
    })().finally(() => { listLoad = null; });
    await listLoad;
  };
  const keep = async (what: Runnable, session: string) => {
    const ws = host().workspace();
    await loadList();
    if (host().workspace() !== ws || closed) return;
    list = remember(list ?? [], what, host().now(), session);
    await host().remembered.save(ws, list).catch(() => {}); // only the order of a list
  };

  /** A line of their own that the shell does not know was a slip, not something to offer again. */
  const forget = async (what: Runnable) => {
    const ws = host().workspace();
    if (what.kind !== "typed" || !list || listOf !== ws) return;
    list = list.filter((r) => !sameRun(r, what));
    await host().remembered.save(ws, list).catch(() => {});
  };

  /** After a pass Terminal remembers how the files are; after a failure it says what changed since. The end does not wait for it. */
  const passedBefore = async (what: Runnable, cwd: string, exit: number): Promise<RunSince | null> =>
    parseRunSince(await host().ended?.({ command: what.command, cwd, exit, endedAt: host().now() }).catch(() => null));

  /** Follow the command to its end. */
  const follow = async (mine: number, what: Runnable, start: Start, disk: ReadonlyMap<string, DiskText>) => {
    const live = () => mine === turn && !closed;
    for (let failed = 0; ; ) {
      let look: Look;
      try {
        look = await host().call<Look>("terminal.task.follow.v1", { sessionId: start.sessionId, mark: start.mark, waitSeconds: WAIT_SECONDS });
        failed = 0;
      } catch (e) {
        if (!live()) return;
        const pause = RETRY_MS[failed++];
        if (pause === undefined) { end("untold", { note: `Mini lost track of this run. ${host().explain(e)}` }); return; }
        await new Promise((r) => { setTimeout(r, pause); });
        if (!live()) return;
        continue;
      }
      if (!live()) return;
      if (look.state === "running") continue;
      if (look.state === "closed") { sessions.delete(keyOf(what)); end("closed", { session: null, onSave: false, note: state.onSave ? "It no longer runs when you save." : "" }); return; }
      const stopped = state.phase === "stopping" || look.exitCode === 130 || look.exitCode === 143;
      const more = { exit: look.exitCode, cut: look.truncated, note: "" };
      if (what.kind === "test" && look.exitCode !== null && !stopped && ranNothing(look.output, what.command)) { end("refused", { ...more, note: NO_TEST }); return; }
      const before = look.exitCode !== null && !stopped && look.exitCode !== 127 ? passedBefore(what, start.cwd, look.exitCode) : null;
      if (look.exitCode === 0) { end("passed", { ...more, result: null, tail: [] }); return; }
      if (stopped) { end("stopped", more); return; } // what was left to fix still is
      if (look.exitCode === null) { end("untold", { ...more, note: "Mini can't tell how it ended. Something else may have run in its Terminal tab, or the line has a mistake in it, such as a quote that is not closed." }); return; }
      const found = await readRun(look.output, { command: what.command, cwd: start.cwd, folder: what.folder, exit: look.exitCode }, (rel) => host().exists(rel).catch(() => false)).catch(() => null);
      if (!live()) return;
      if (look.exitCode === 127) void forget(what);
      end("failed", { ...more, result: found && { id: ++results, found, disk }, tail: found ? [] : lastLines(look.output, what.command), note: found ? "" : exitWords(look.exitCode) });
      void before?.then((b) => { if (b && live()) set({ before: b }); });
      return;
    }
  };

  /** `auto`: after a save, which has saved what the person wanted saved; only in the session it already has. */
  const start = async (what: Runnable, opts: { auto?: boolean; unsaved?: boolean } = {}): Promise<void> => {
    const h = host(), auto = opts.auto === true;
    clearTimeout(timer);
    if (isGoing(state.phase) && sameRun(state.what, what)) { if (auto) waiting = true; else h.toast(`“${what.name}” is still running`); return; }
    const mine = ++press, wanted = () => mine === press && !closed;
    if (state.ask) set({ ask: null });
    const no = h.refusal();
    if (!no && !auto && !opts.unsaved) {
      const { saved, held } = await h.saveAll().catch(() => ({ saved: [], held: [] }));
      if (!wanted()) return;
      if (held.length) { set({ ask: { what, files: held } }); return; }
      if (saved.length) h.toast(`Saved ${names(saved)} first`);
    }
    // From here this run is the one that counts; one of another command goes on in its own Terminal tab.
    if (state.phase === "running" && state.what) h.toast(`“${state.what.name}” goes on in Terminal`);
    waiting = false;
    const now = ++turn, live = () => now === turn && !closed;
    set({ ...(sameRun(state.what, what) ? {} : { result: null, onSave: false, session: null }), phase: "starting", what, startedAt: h.now(), ms: 0, exit: null, tail: [], note: "", cut: false, before: null });
    if (no) { end("refused", { note: no }); return; }
    const disk = h.onDisk(), key = keyOf(what);
    try {
      await loadList();
      if (!live()) return;
      const kept = list?.find((r) => (what.kind === "test" ? r.kind === "test" && r.folder === what.folder && !!r.session : sameRun(r, what)));
      const had = sessions.get(key) ?? (kept?.session ? { id: kept.session, command: kept.command } : undefined), sessionId = had?.id;
      const went = await h.call<Start>("terminal.task.run.v1", { command: what.command, cwd: `\${workspace}${what.folder ? `/${what.folder}` : ""}`, ...(sessionId ? { sessionId } : {}), ...(had && had.command !== what.command ? { earlier: had.command } : {}), ...(auto && sessionId ? { onlyThere: true } : {}) });
      if (went.started) sessions.set(key, { id: went.sessionId, command: what.command });
      if (!live()) return;
      if (!went.started) {
        if (went.why === "closed") { sessions.delete(key); end("closed", { session: null, onSave: false, note: "It no longer runs when you save." }); }
        else end("refused", { note: "Something else is running in its Terminal tab. It runs again with your next save." });
        return;
      }
      if (!auto) void keep(what, went.sessionId);
      set({ phase: "running", startedAt: h.now(), session: went.sessionId });
      if (!went.shellIntegration) { end("untold", { note: NO_SIGNAL, onSave: false }); return; }
      void follow(now, what, went, disk);
    } catch (e) {
      if (live()) end("refused", { onSave: false, note: h.explain(e) });
    }
  };
  const again = (auto = false) => { if (state.what) void start(state.what, { auto }); };

  return {
    state: () => state,
    told,
    subscribe: (fn: () => void) => { fns.add(fn); return () => { fns.delete(fn); }; },
    run: (what: Runnable) => start(what),
    /** Run the last command again; false when there is none yet. */
    again: (): boolean => { if (!state.what) return false; again(); return true; },
    /** The answer to "some files could not be saved first". */
    answer: (go: boolean) => { const a = state.ask; if (!a) return; set({ ask: null }); if (go) void start(a.what, { unsaved: true }); },
    /** Ctrl+C in its session. */
    stop: async (): Promise<void> => {
      const id = state.session;
      if (!id || (state.phase !== "running" && state.phase !== "stopping")) return;
      set({ phase: "stopping", onSave: false });
      try { await host().call("terminal.input.v1", { sessionId: id, data: "\x03" }); }
      catch (e) { if (state.phase === "stopping") set({ phase: "running" }); host().toast(`Could not stop it. ${host().explain(e)}`); }
    },
    show: async (): Promise<void> => {
      if (!state.session) return;
      try { await host().call("terminal.session.open.v1", { sessionId: state.session }); }
      catch (e) { host().toast(host().explain(e)); }
    },
    setOnSave: (on: boolean) => { waiting = false; clearTimeout(timer); set({ onSave: on && !!state.what && !!state.session }); },
    /** A file was saved. */
    saved: () => {
      if (!state.onSave) return;
      clearTimeout(timer);
      timer = setTimeout(() => { if (state.onSave && !closed) again(true); }, SAVE_PAUSE_MS);
    },
    /** What was run here before, the last one first. */
    before: async (): Promise<Remembered[]> => { await loadList(); return list ?? []; },
    project: () => host().project(),
    /** Another run finished after this one, started in Terminal: its errors are the ones to look at now. The command stays, to run again. */
    overtaken: () => { if (!isGoing(state.phase) && state.phase !== "idle") set({ phase: "idle", result: null, tail: [], note: "", exit: null, cut: false }); },
    /** Another workspace: nothing of the one that was left shows or runs again here. A running command goes on in Terminal. */
    leave: () => { turn++; press++; waiting = false; clearTimeout(timer); sessions.clear(); list = null; set({ ...START, said: state.said }); },
    close: () => { closed = true; turn++; press++; clearTimeout(timer); fns.clear(); },
  };
}
