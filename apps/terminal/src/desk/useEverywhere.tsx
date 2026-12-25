// Run one command in several projects (Labs: `labs.projectdesk`; everywhere.ts holds the rules, RunEverywhere.tsx the panel, loaded when it
// is first opened). App.tsx calls `useEverywhere` once and places what it returns. Without the shell's word there is no row and no word.
//
// Nothing runs without the press on "Run in 3 projects" (or "Run again where it failed"), and no other app or agent has a way to that
// button. Each project gets a terminal of its own, an ordinary one in the person's shell, in a tab of that project which opens behind
// what they are looking at; what the command asks is answered there. How it ended is what the shell marks in that terminal's own output
// (the same marks as the status in the bar), in order with what was printed; the host's `pty.command` steps in when those never come.
import { MenuItem, deskName, type DeskProject } from "@mini/kit";
import { deskFolderIn } from "@mini/kit/src/projectDesk";
import { mini } from "@mini/sdk";
import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { readLines, type CmdEntry } from "../cmdLog";
import { riskOf } from "../copilot";
import { panes, type Tab } from "../layout";
import { debounce, type LiveSession } from "../live";
import { idle } from "../scriptsLab";
import { maskedText } from "../secretCover";
import type { SessionView } from "../sessions";
import type { OsKind, TermSettings } from "../settings";
import { putCommand } from "../setupsLab";
import {
  allWorked, again as asAgain, begin, endOf, isOver, lastLine, leftover, offered, rowOf, runnable, sentence, stop as asStopped, tabWords, turns, withRow, type Row, type Run,
} from "./everywhere";
import type { Desk } from "./model";
import { deskFolder } from "./useDesk";

/** Rows of a terminal that are read for the last line that says something. */
const TAIL_ROWS = 60;
/** A row's last line follows its output at most this often. */
const LINE_MS = 300;
/** Quiet for this long: is the shell back at its prompt without having said that anything began? */
const QUIET_MS = 1000;
/** How long the marks in the output get before the host's own word of the end counts. */
const HOST_MS = 500;

type Panel = typeof import("./RunEverywhere").RunEverywhere;

export interface EverywhereDeps {
  desk: Desk;
  os: OsKind;
  settings(): TermSettings;
  activeId: string | null;
  sessions: readonly SessionView[];
  /** Another picker is open over the terminal. */
  others: boolean;
  live(id: string): LiveSession | undefined;
  tab(id: string): Tab | undefined;
  /** A new terminal in a tab of this project, behind what is in front and without taking the keyboard. */
  start(o: { cwd: string; project: DeskProject; failed(e: unknown): boolean }): Promise<string | null>;
  /** Go to this session's tab, wherever it is. */
  show(id: string): void;
  /** Close a session nobody had in hand; it is not one to bring back with Reopen closed tab. */
  close(id: string): Promise<unknown>;
  /** The person's line was sent to this session: the history has its own rules for it. */
  typed(line: string, id: string): void;
  /** The person took the shells back: the banner says why nothing happened. True when they did. */
  held(): boolean;
  /** Close the other pickers. */
  alone(): void;
  /** The keyboard goes back to the terminal. */
  focus(): void;
}

export interface Everywhere {
  /** There are two projects with a folder, or a run to go back to. */
  on: boolean;
  /** The panel is open; `leave` closes it for another one, which takes the keyboard. */
  open: boolean;
  leave(): void;
  /** Open the panel: on the run there is, or for a new one with this command. */
  show(command?: string): void;
  /** The person can see how this session's command goes in the open panel: no alert about it. */
  watches(id: string): boolean;
  /** A command of this session ended (its own marks), and the host's word that one did. */
  ended(id: string): void;
  heard(id: string, exit: unknown): void;
  /** The row of More. */
  row(close: () => void): JSX.Element | null;
  /** The word in the row of tabs that brings the panel back. */
  word: JSX.Element | null;
  panel: JSX.Element | null;
}

/** One project's command in hand. A new try, another run or Dismiss puts another in its place, and this one does nothing more. */
interface Try { session: string; /** The number of the last command before this one, and where its prompt was. */ n: number; prompt: number | null; close(): void }

const GONE = "Its folder is gone or can't be opened";
const whyNot = (e: unknown): string => {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown };
  return code === "invalid_input" || code === "not_found" || code === "forbidden" ? GONE : typeof message === "string" && message ? message.slice(0, 200) : "No terminal could be started";
};
/** Which of these projects' folders are not there. Only one in the workspace folder can be asked about; of another nothing is said until it is tried. */
async function goneFolders(all: readonly DeskProject[]): Promise<Set<string>> {
  const gone = await Promise.all(all.map(async (p) => {
    if (deskFolderIn(p) === null) return [];
    try {
      const st = (await mini.fs.stat(deskFolder(p))) as { exists?: boolean; kind?: string } | null;
      return st && (st.exists === false || (!!st.kind && st.kind !== "dir")) ? [p.id] : [];
    } catch { return []; }
  }));
  return new Set(gone.flat());
}

export function useEverywhere(d: EverywhereDeps): Everywhere {
  const now = useRef(d);
  now.current = d;
  const run = useRef<Run | null>(null);
  const [, redraw] = useState(0);
  const [open, paint] = useState<{ at: "run" } | { at: "choose"; command: string; gone: ReadonlySet<string> } | null>(null);
  const opened = useRef(open);
  const setOpen = (next: typeof open) => { opened.current = next; paint(next); };
  const Panel = useRef<Panel | null>(null);
  const tries = useRef(new Map<string, Try>());
  const dead = useRef(false);
  const { desk } = d, { word } = desk;

  const put = (next: Run | null) => { if (next !== run.current) { run.current = next; if (!dead.current) redraw((n) => n + 1); } };
  const patch = (id: string, next: Partial<Row>) => { if (run.current) put(withRow(run.current, id, next)); };
  const drop = (id: string) => { tries.current.get(id)?.close(); tries.current.delete(id); };
  const forget = () => { for (const id of [...tries.current.keys()]) drop(id); put(null); };
  /** The project whose command runs, or ran, in this session. */
  const at = (session: string) => run.current?.rows.find((r) => r.session === session);
  /** Its try, while it still runs. */
  const going = (session: string): { row: Row; mine: Try } | null => {
    const row = at(session), mine = row && tries.current.get(row.id);
    return row?.state === "running" && mine?.session === session ? { row, mine } : null;
  };

  // ---- one project

  const lineOf = (s: LiveSession, e: CmdEntry | null): string | undefined => {
    const b = s.term.buffer.normal, span = e && s.last.log.span(e, b.baseY + b.cursorY);
    return span ? lastLine(readLines(b, span, TAIL_ROWS), now.current.settings().labsCoverSecrets) : undefined;
  };
  const finish = (row: Row, exit: number | null, ms: number | undefined, line: string | undefined) => {
    drop(row.id);
    patch(row.id, { ...endOf(row, exit, ms), untold: false, ...(line === undefined ? {} : { line }) });
    next();
  };
  /** Look at the terminal: its last line, and whether the command is over. `marked`: its end mark was read just now. */
  const look = (session: string, marked: boolean) => {
    const g = going(session), s = now.current.live(session);
    if (!g || !s) return;
    const e = s.last.entry, own = e && e.n > g.mine.n ? e : null;
    if (!own) return;
    // The screen is being drawn again after the connection was lost, and repeats old marks: once that is read, `parsed` looks.
    if (marked && own.endedAt === null) return;
    if (own.running) { patch(g.row.id, { line: lineOf(s, own), untold: false }); return; }
    finish(g.row, own.exit, own.startedAt !== null && own.endedAt !== null ? own.endedAt - own.startedAt : Date.now() - (g.row.startedAt ?? Date.now()), lineOf(s, own));
  };
  /** Quiet: a shell that is at its prompt again and never said that a command began will not say how it ended. */
  const quiet = (session: string) => {
    const g = going(session), s = now.current.live(session);
    if (!g || !s || (g.row.untold && !g.row.stopping) || (s.last.entry?.n ?? 0) > g.mine.n) return;
    if (!s.term.modes.bracketedPasteMode && s.marks.promptLine === g.mine.prompt) return;
    if (g.row.stopping) { finish(g.row, null, undefined, undefined); return; }
    patch(g.row.id, { untold: true });
    next();
  };

  const launch = async (id: string) => {
    const row = rowOf(run.current, id), of = run.current;
    if (!row || !of) return;
    drop(id);
    const mine: Try = { session: "", n: 0, prompt: null, close: () => {} };
    tries.current.set(id, mine);
    patch(id, { state: "starting" });
    const current = () => !dead.current && tries.current.get(id) === mine;
    const wanted = () => current() && rowOf(run.current, id)?.state === "starting";
    const unrun = (why: string) => { if (wanted()) { drop(id); patch(id, { state: "unrun", why }); next(); } };
    const project = desk.known(id);
    if (!project) { unrun("This project is gone"); return; }
    // The terminal it failed in takes it again while it waits in that folder with nothing typed.
    const had = row.session && now.current.live(row.session), agent = !!now.current.sessions.find((s) => s.id === row.session)?.agent;
    let session = had && idle(had, agent) && (!row.cwd || row.cwd === had.cwd) ? row.session : undefined;
    if (!session) {
      let why = "";
      session = (await now.current.start({ cwd: row.folder, project, failed: (e) => { why = whyNot(e); return true; } })) ?? undefined;
      if (!session) { unrun(why || "No terminal could be started"); return; }
      if (!current()) return;
      patch(id, { session, used: false, closed: false, seen: now.current.activeId === session });
    }
    const target = session;
    mine.session = target;
    const ready = await putCommand(() => now.current.live(target), of.command, wanted);
    const s = now.current.live(target);
    if (!ready || !s || !wanted()) { unrun("The new terminal was not ready"); return; }
    mine.n = s.last.entry?.n ?? 0;
    mine.prompt = s.marks.promptLine;
    // Enter goes the way the line went, so Terminal knows that nothing is left typed at this prompt.
    if (!s.seamKeys("\r")) { unrun("The new terminal was not ready"); return; }
    const follow = debounce(() => look(target, false), LINE_MS, LINE_MS), settled = debounce(() => quiet(target), QUIET_MS, 60 * QUIET_MS);
    const parsed = s.term.onWriteParsed(() => { follow(); settled(); });
    mine.close = () => { parsed.dispose(); follow.cancel(); settled.cancel(); };
    settled();
    patch(id, { state: "running", startedAt: Date.now(), used: true, cwd: s.cwd });
    now.current.typed(of.command, target);
  };
  /** Start whose turn it is. Not while the shell says no projects (Mini is locked, the switch is off): then they wait. */
  const next = () => {
    if (dead.current || !run.current || desk.word?.workspace !== run.current.workspace) return;
    for (const id of turns(run.current)) void launch(id);
  };

  // ---- the terminals that are left

  /** Close what worked and nobody had in hand, once the person has seen how it went. */
  const tidy = async (of: Run) => {
    for (const row of of.rows) {
      const id = row.session, s = id && now.current.live(id), t = id && now.current.tab(id), v = now.current.sessions.find((x) => x.id === id);
      if (!id || !s || !t || !leftover(of, row) || now.current.activeId === id || (row.used && !idle(s, !!v?.agent))) continue;
      if (panes(t.layout).length > 1 || t.name || t.broadcast || v?.customName) continue; // the person did something with it
      if (at(id)) patch(row.id, { closed: true });
      await now.current.close(id);
      if (dead.current) return;
    }
  };
  const settle = () => {
    const of = run.current;
    if (!of || !isOver(of)) return;
    if (allWorked(of)) forget();
    void tidy(of);
  };

  // ---- the person's presses

  const show = async (command?: string) => {
    now.current.alone();
    if (!Panel.current) {
      try { Panel.current = (await import("./RunEverywhere")).RunEverywhere; } catch { mini.ui.toastError("Could not open this. Try again."); return; }
      if (dead.current) return;
    }
    const over = !!run.current && isOver(run.current);
    if (run.current && (!over || command === undefined)) { setOpen({ at: "run" }); return; }
    choose(command ?? lastRun());
  };
  /** The last command of the terminal in front, when Terminal kept it and it is one line. */
  const lastRun = (): string => {
    const id = now.current.activeId, last = (id && now.current.live(id)?.last?.entry?.command) || "";
    return runnable(last) ? last : "";
  };
  const choose = (command: string) => {
    setOpen({ at: "choose", command, gone: new Set() });
    void goneFolders(offered(desk.word)).then((gone) => { const o = opened.current; if (!dead.current && gone.size && o?.at === "choose") setOpen({ ...o, gone }); });
  };
  const close = () => {
    const was = opened.current;
    setOpen(null);
    if (was?.at === "run") settle();
    now.current.focus();
  };
  const start = (command: string, ids: readonly string[]) => {
    const w = desk.word, at = offered(w).filter((p) => ids.includes(p.id)).map((p) => ({ id: p.id, folder: deskFolder(p) }));
    if (!w || !at.length || !runnable(command) || (run.current && !isOver(run.current))) return;
    if (now.current.held()) { setOpen(null); return; }
    const before = run.current;
    forget();
    if (before) void tidy(before);
    put(begin(command, w.workspace, at));
    setOpen({ at: "run" });
    next();
  };
  const again = () => { if (run.current && isOver(run.current) && !now.current.held()) { put(asAgain(run.current)); next(); } };
  const stop = () => {
    if (!run.current) return;
    const { run: after, interrupted } = asStopped(run.current);
    put(after);
    for (const r of interrupted) if (r.session) now.current.live(r.session)?.type("\x03");
  };
  const visit = (id: string) => {
    const row = rowOf(run.current, id);
    if (!row?.session || row.closed) return;
    patch(id, { seen: true });
    // Looking at one is not the end of it: the word in the row of tabs still leads back, and nothing is closed yet.
    setOpen(null);
    now.current.show(row.session);
  };

  // ---- what changes around it

  useEffect(() => { dead.current = false; return () => { dead.current = true; for (const t of tries.current.values()) t.close(); }; }, []);
  useEffect(() => {
    const of = run.current;
    if (opened.current && (d.others || !word || (opened.current.at === "choose" && !offered(word).length))) setOpen(null);
    if (!of || !word) return;
    if (word.workspace !== of.workspace) { setOpen(null); forget(); return; }
    for (const r of of.rows) {
      if (!r.session || r.closed) continue;
      const s = d.live(r.session);
      if (r.session === d.activeId && !r.seen) patch(r.id, { seen: true });
      if (s && !s.ended) continue;
      if (!s) patch(r.id, { closed: true });
      // The shell itself is over: closed by the person, or ended by the command.
      const g = going(r.session);
      if (g) finish(g.row, s ? s.exitCode : null, Date.now() - (g.row.startedAt ?? Date.now()), s && lineOf(s, s.last.entry));
    }
    next();
  });

  const name = (id: string) => desk.known(id)?.name ?? "", r = run.current, shown = word && r && r.workspace === word.workspace ? r : null;
  const P = Panel.current, projects = offered(word);
  return {
    on: !!word && (projects.length > 0 || !!shown),
    open: !!open, leave: () => { if (opened.current) setOpen(null); },
    show: (command) => void show(command),
    watches: (id) => opened.current?.at === "run" && !!at(id),
    ended: (id) => look(id, true),
    heard: (id, exit) => {
      const g = going(id);
      // Sooner than that it can only be about the command before.
      if (!g || Date.now() - (g.row.startedAt ?? 0) < LINE_MS) return;
      const ended = Date.now();
      setTimeout(() => {
        const still = going(id), s = now.current.live(id);
        if (!dead.current && still && still.mine === g.mine) finish(still.row, typeof exit === "number" ? exit : null, ended - (still.row.startedAt ?? ended), s && lineOf(s, s.last.entry));
      }, HOST_MS);
    },
    row: (shut) => (!word || (!projects.length && !shown) ? null : <MenuItem icon="layers" onClick={() => { shut(); void show(); }}>Run in several projects…</MenuItem>),
    word: word && (projects.length > 0 || shown) ? (<>
      {shown && (
        <button type="button" class="desk-else every-word" aria-haspopup="dialog" aria-expanded={open?.at === "run"} title={`${tabWords(shown)}. Show how it went`} onClick={() => (opened.current?.at === "run" ? close() : void show())}>
          {shown.rows.some((x) => x.state === "failed" || x.state === "unrun") ? <i class="desk-dot" data-state="failed" aria-hidden="true" /> : !isOver(shown) && <i class="desk-dot" data-state="busy" aria-hidden="true" />}
          <span>{tabWords(shown)}</span>
        </button>
      )}
      {/* Said once each time one ends, wherever the keyboard is; never what they print. */}
      <span class="sr-only" role="status">{shown ? sentence(shown, name) : ""}</span>
    </>) : null,
    panel: !open || !P || !word ? null : open.at === "choose" ? (
      <P title="Run in several projects" onClose={close} choose={{
        command: open.command, gone: open.gone, projects, ready: runnable, risk: (command) => riskOf(command, d.os)?.why ?? "", onRun: start,
      }} />
    ) : shown && (
      <P title={sentence(shown, name)} onClose={close} run={{
        command: d.settings().labsCoverSecrets ? maskedText(shown.command) : shown.command, over: isOver(shown), rows: shown.rows,
        project: (id) => { const p = desk.known(id); return { name: deskName(p ?? { name: "" }), color: p?.color ?? "" }; },
        onVisit: visit, onStop: stop, onAgain: again,
        // Offered while two projects can take it, and only once nothing runs.
        onAnother: projects.length ? () => { settle(); choose(shown.command); } : undefined,
        onDismiss: allWorked(shown) ? undefined : () => { const of = run.current; setOpen(null); forget(); if (of) void tidy(of); now.current.focus(); },
      }} />
    ),
  };
}
