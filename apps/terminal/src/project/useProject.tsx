// Labs: the app's part of two experiments over one list. "Run a project's scripts" (labsScripts) is the plain list, from More or its
// key: it reads files when it is opened, runs the script that is picked and remembers how each went until Terminal closes. "Your
// project's commands" (labsProject) brings that list and adds the rest: Run… and pinned commands in the bar, what is kept between
// visits, running beside, running again when a file changes, and test results. App.tsx calls `useProject` once and places what it
// returns. Off, nothing is loaded, read, kept or shown; the picker, the list of failed tests and the readers load when first needed.
import { mini } from "@mini/sdk";
import type { AccessWord } from "@mini/sdk/access-taken";
import { Button, MenuItem } from "@mini/kit";
import { WORKSPACE } from "@mini/kit/src/workspacePath";
import type { ComponentType, JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { FootProject, OnlyThese } from "../afterFailBar";
import type { CmdEntry } from "../cmdLog";
import { shellKind } from "../drop";
import { shortcutLabel } from "../keys";
import { byPerson } from "../lastActions";
import type { SplitDir } from "../layout";
import type { LiveSession } from "../live";
import type { ProjectCommand } from "../projectCommands";
import { maskedText } from "../secretCover";
import type { SessionView } from "../sessions";
import type { OsKind, TermSettings } from "../settings";
import { putCommand } from "../setupsLab";
import type { FileLink } from "../shellint";
import type { Look, Project } from "./look";
import type { Memory, Row, ShellFamily } from "./model";
import type { PickerProps } from "./ProjectPicker";
import type { FailedTest, TestRun } from "./tests";
import type { TestsPanelProps } from "./TestsPanel";
import type { Watching } from "./watching";
import "./project.css";

type Tools = typeof import("./tools");
type Views = { ProjectPicker: ComponentType<PickerProps>; TestsPanel: ComponentType<TestsPanelProps> };
let tools: Tools | null = null, views: Views | null = null;
const loadTools = async () => (tools ??= await import("./tools"));
const loadViews = async () => (views ??= await import("./views"));

const KEY = "project/v1:", SCRIPTS_ACTION = "terminal.scripts.v1";
/** The capability the lists and the watching need (manifest.json). */
const FS_CAP = "host.fs";
/** The host keeps 16 watches for this app; one stays free. */
const WATCHES_MAX = 15;
/** Commands that ended before the plain list was opened, kept until it is. */
const EARLY_MAX = 50;

export interface ProjectDeps {
  os: OsKind;
  settings(): TermSettings;
  /** The pane with the keyboard, whether a command runs in it, and its folder. */
  activeId: string | null;
  running: boolean;
  cwd: string;
  /** Chat is showing in it, or its shell ended: no button. */
  hidden: boolean;
  /** A narrow bar, and a list that lies over the terminal. */
  compact: boolean;
  /** Find, history or snippets is open. */
  aside: boolean;
  session(id: string): LiveSession | undefined;
  all(): Iterable<LiveSession>;
  view(id: string): SessionView | undefined;
  focusPane(id: string): void;
  showTerminal(id: string): void;
  closeOthers(): void;
  openFile(link: FileLink, cwd: string): void;
  /** The list of failed tests opens at the right, so what else stands there goes. */
  opening(): void;
  split(dir: SplitDir): Promise<string | null>;
  /** Open a session in a new tab in `cwd`. `failed` says it itself when it returns true. */
  start(o: { cwd: string; failed(e: unknown): boolean }): Promise<string | null>;
  /** The shells were taken back: the banner says why nothing happened. True when they were. */
  held(): boolean;
  openLibrary(): void;
}

export interface ProjectLab {
  refresh(): void;
  toggle(): void;
  /** Close the list for another panel, which takes the keyboard. */
  leave(): void;
  /** The list's row of More: null while there is none, or while its button is in the bar. */
  row(close: () => void): JSX.Element | null;
  /** "Run…" and the pinned commands, for the tab bar. */
  button: JSX.Element | null;
  /** The picker, over the terminal. */
  picker: JSX.Element | null;
  /** Close the list of failed tests, for another that takes its place. */
  hideTests(): void;
  /** The list of failed tests, at the right. */
  panel: JSX.Element | null;
  foot(id: string): FootProject | null;
  started(id: string): void;
  ended(id: string): void;
  typed(id: string): void;
  /** The session is gone. */
  closed(id: string): void;
  /** Terminal came into sight, or went. */
  seen(visible: boolean): void;
}

/** What is known of one folder. */
interface Known { look: Look; memory: Memory; commands: ProjectCommand[] | null }

const clock = (at: number) => { try { return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); } catch { return new Date(at).toTimeString().slice(0, 5); } };
const isWindows = (f: ShellFamily) => f === "powershell" || f === "cmd";
const running = (e: CmdEntry | null | undefined) => !!e?.running;

export function useProject(d: ProjectDeps): ProjectLab {
  /** The plain list, and everything else. */
  const [on, setOn] = useState(() => d.settings().labsScripts), [full, setFull] = useState(() => d.settings().labsProject);
  const [, redraw] = useState(0);
  const draw = useCallback(() => redraw((n) => n + 1), []);
  const now = useRef(d);
  now.current = d;
  const isOn = useCallback(() => now.current.settings().labsScripts, []), isFull = useCallback(() => now.current.settings().labsProject, []);
  /** Run again when you save (labsRepeat) does the same for any command: with both on there is one way, that one. */
  const mayWatch = useCallback(() => !now.current.settings().labsRepeat, []);
  const known = useRef(new Map<string, Known>()).current;
  const asked = useRef(new Map<string, Promise<Known | null>>()).current;
  const watches = useRef(new Map<string, Watching>()).current;
  /** Folders watched now, all sessions together. */
  const used = useRef(0);
  const [open, setOpen] = useState<{ id: string; cwd: string; n: number } | null>(null);
  const [failed, setFailed] = useState<{ id: string; run: TestRun; entry: CmdEntry; /** All of them once more, in one command. */ again: OnlyThese | null; /** How the ones run alone since went, by their place in the list. */ since: ReadonlyMap<number, boolean> } | null>(null);
  const shownTests = useRef(failed);
  shownTests.current = failed;
  /** The test each command runs alone, for the list that is open. */
  const alone = useRef(new Map<string, number>());
  const count = useRef(0);
  const early = useRef<{ cwd: string; command: string; at: number; exit: number | null; ms: number | null; shell: ShellFamily }[]>([]);
  const dead = useRef(false);
  useEffect(() => { dead.current = false; return () => { dead.current = true; }; }, []);
  const writes = useRef<Promise<unknown>>(Promise.resolve());

  const files = useMemo(() => ({
    stat: (path: string) => mini.fs.stat(path), list: (path: string) => mini.fs.list(path), read: (path: string) => mini.fs.read(path),
    watch: async (path: string, cb: Parameters<typeof mini.fs.watch>[1]) => {
      if (used.current >= WATCHES_MAX) throw Object.assign(new Error("Too many folders are watched already."), { detail: { reason: "too_many_watches" } });
      used.current++;
      let off: () => void;
      try { off = await mini.fs.watch(path, cb); } catch (e) { used.current--; throw e; }
      let ended = false;
      return () => { if (!ended) { ended = true; used.current--; off(); } };
    },
  }), []);

  const familyOf = (id: string): ShellFamily => { const k = shellKind(now.current.view(id)?.shell, now.current.os); return k === "posix" ? "unix" : k; };
  const folderOf = (id: string) => now.current.session(id)?.cwd || now.current.view(id)?.cwd || "";

  // ---- what is known of a folder: looked at when a shell comes to it, and again each time the list is opened
  const learn = useCallback((cwd: string, fresh = false): Promise<Known | null> => {
    if (!cwd || !isOn()) return Promise.resolve(null);
    const has = known.get(cwd), going = asked.get(cwd);
    if (going) return going;
    if (has && !fresh) return Promise.resolve(has);
    const run = (async () => {
      const t = await loadTools(), look = await t.lookAt(files, cwd);
      await writes.current; // how the last command went is on its way
      const memory = look.ok && look.project.has && !look.project.outside && isFull() ? t.readMemory(await mini.kv.get<unknown>(KEY + t.keyFor(look.project.root)).catch(() => undefined)) : known.get(cwd)?.memory ?? t.NOTHING;
      if (!isOn()) return null;
      if (known.size > 60) known.clear();
      const next: Known = { look, memory, commands: known.get(cwd)?.commands ?? null };
      known.set(cwd, next);
      draw();
      return next;
    })().catch(() => null).finally(() => { asked.delete(cwd); });
    asked.set(cwd, run);
    return run;
  }, []);
  const commands = useCallback(async (cwd: string, id: string, fresh = false): Promise<{ known: Known; project: Project; list: ProjectCommand[] } | null> => {
    const k = await learn(cwd, fresh);
    if (!k?.look.ok || !k.look.project.has) return null;
    const { project } = k.look;
    if (!k.commands || fresh) { const got = await (await loadTools()).commandsOf(files, project, isWindows(familyOf(id))).catch(() => null); if (got) k.commands = got; }
    return k.commands ? { known: k, project, list: k.commands } : null;
  }, []);
  /** Change what is kept, from what is stored now: another Terminal view may have written since. The plain list keeps it here only. */
  const keep = useCallback((project: Project, change: (m: Memory) => Memory) => {
    writes.current = writes.current.then(async () => {
      const t = await loadTools(), key = KEY + t.keyFor(project.root);
      let was: Memory | null = null;
      try { if (isFull()) was = t.readMemory(await mini.kv.get<unknown>(key)); } catch { /* no storage: only here, until Terminal closes */ }
      const here = [...known.values()].filter((k) => k.look.ok && k.look.project.root === project.root);
      const next = change(was ?? here[0]?.memory ?? t.NOTHING);
      for (const k of here) k.memory = next;
      draw();
      if (was) await mini.kv.set(key, next).catch(() => {});
    }).catch(() => {});
  }, []);

  const active = d.activeId, cwd = active ? d.cwd : "";
  useEffect(() => { if (full && cwd) void learn(cwd); }, [full, cwd]);

  // ---- off, or the permission taken back
  const stopAll = useCallback((why: string | null) => { for (const w of [...watches.values()]) w.stop(why); }, []);
  const forget = useCallback(() => { known.clear(); setOpen(null); setFailed(null); draw(); }, []);
  const refresh = useCallback(() => {
    setOn(isOn());
    setFull(isFull());
    if (!isFull()) { stopAll(null); setFailed(null); }
    if (!mayWatch()) stopAll("Stopped watching: Run again when you save does this now, from More");
    if (!isOn()) { early.current = []; forget(); }
  }, []);
  useEffect(() => mini.on("access", (c: AccessWord) => {
    if (!isOn() || !(c.lost.includes(FS_CAP) || c.back.includes(FS_CAP))) return;
    if (c.lost.includes(FS_CAP)) stopAll("Stopped watching: Terminal may no longer read this project's files");
    known.clear();
    const id = now.current.activeId;
    if (id && isFull()) void learn(folderOf(id));
    draw();
  }), []);
  // The host ends a watch only when it is told to, so a view that goes away says so.
  useEffect(() => {
    const bye = () => stopAll(null);
    window.addEventListener("pagehide", bye);
    return () => { window.removeEventListener("pagehide", bye); bye(); };
  }, []);

  // ---- the picker
  const close = useCallback((id: string) => { setOpen(null); if (now.current.activeId === id) now.current.session(id)?.focus(); }, []);
  const show = async (): Promise<void> => {
    const id = now.current.activeId;
    if (!id || !now.current.session(id) || !isOn()) return;
    now.current.closeOthers();
    now.current.showTerminal(id);
    const at = folderOf(id);
    try { await Promise.all([loadTools(), loadViews()]); } catch { mini.ui.toastError("Could not open the list. Try again."); return; }
    if (isOn() && now.current.activeId === id && now.current.session(id)) setOpen({ id, cwd: at, n: ++count.current });
  };
  const toggle = () => { if (open && open.id === now.current.activeId && !d.aside) close(open.id); else void show(); };
  const showNow = useRef(show);
  showNow.current = show;
  // From Mini's bar. Only the person's press: it opens the list, and what runs is what they pick there.
  useEffect(() => mini.handle(SCRIPTS_ACTION, async (_input: unknown, ctx) => {
    if (!byPerson(ctx)) throw new Error("Only the person using Mini can do this");
    if (!isOn()) throw new Error("Turn on “Run a project's scripts” in Settings › Labs first");
    if (mini.visible === false || !now.current.activeId) throw new Error("Open a terminal first");
    await showNow.current();
    return { ok: true };
  }), []);
  // It belongs to its session and folder: another one in front, or another list over it, puts it away.
  useEffect(() => { if (open && (open.id !== d.activeId || d.aside || !on)) setOpen(null); }, [open, d.activeId, d.aside, on]);

  /** Why nothing can be typed in this session now, or null. */
  const busy = (id: string, s: LiveSession): string | null => {
    const is = s.rerunNow(!!now.current.view(id)?.agent);
    if (s.ended) return "This session has ended.";
    if (!is.accepting) return "This shell is not connected.";
    if (is.agent) return "A coding agent is running here.";
    if (is.running || is.fullscreen || is.secret || (!s.integrated && !!now.current.view(id)?.fg)) return "A program is running here.";
    return is.typed ? "Something is already typed at the prompt." : null;
  };
  const lineOf = (row: Row, project: Project, list: readonly ProjectCommand[], id: string) => tools?.lineFor(row.c, row.args, project.here, list, familyOf(id)) ?? null;

  const runHere = (id: string, line: string): string | null => {
    const s = now.current.session(id);
    if (!s) return "No terminal session is open";
    if (now.current.held()) return "The Terminal can no longer run commands here";
    const why = busy(id, s);
    if (why) return why;
    now.current.showTerminal(id);
    s.term.scrollToBottom();
    s.type(`${line}\r`);
    s.focus();
    return null;
  };
  const putHere = (id: string, line: string): string | null => {
    const s = now.current.session(id), why = s ? busy(id, s) : "No terminal session is open";
    if (!s || why) return why;
    if (now.current.held()) return "The Terminal can no longer run commands here";
    now.current.showTerminal(id);
    if (!s.seamPaste(line)) return "The shell did not take it. Nothing was put at the prompt.";
    s.focus();
    return null;
  };
  /** Type a line in a session that was just opened, once its shell waits for one. */
  const runFresh = async (id: string | null, line: string, enter = true): Promise<void> => {
    if (!id) return;
    const put = await putCommand(() => now.current.session(id), line, () => !dead.current);
    if (dead.current) return;
    if (!put) { mini.ui.toast(`The new terminal was not ready, so nothing was run: ${line.length > 120 ? `${line.slice(0, 119)}…` : line}`); return; }
    if (enter) now.current.session(id)?.type("\r");
  };
  /** In a new pane beside this one, in the same folder. */
  const runBeside = (line: string) => { if (!now.current.held()) void now.current.split("row").then((id) => runFresh(id, line)); };
  /** In a new tab, in the command's own folder. */
  const runInTab = (c: ProjectCommand, args: string, project: Project, enter: boolean) => {
    const t = tools;
    if (!t || now.current.held()) return;
    const folder = c.folder || "Your workspace folder";
    void now.current.start({
      cwd: t.joined(WORKSPACE, c.folder),
      failed: (e) => {
        const why = (e as { code?: unknown } | null)?.code;
        if (why !== "invalid_input" && why !== "not_found" && why !== "forbidden") return false;
        mini.ui.toastError(`${folder} is gone or can't be opened, so nothing was run.`);
        return true;
      },
    }).then((id) => {
      // A shell that says nothing about its commands: that it was started is all there is to say.
      if (id && enter && !now.current.settings().shellIntegration) keep(project, (m) => t.ran(m, c, { at: Date.now(), exit: null, ms: null }));
      return runFresh(id, `${t.withArgs(c, args)}${enter || args ? "" : " "}`, enter);
    });
  };

  // ---- run it again when a file changes
  const openProject = (e: { cwd: string }) => { const k = known.get(e.cwd); return k?.look.ok ? k : null; };
  const whyNot = (line: string | null, at: string, id: string): string | null => {
    const k = known.get(at);
    if (line === null) return "Terminal did not keep that command";
    if (k && !k.look.ok) return tools?.closedWords(k.look.why).title ?? "This folder can't be watched.";
    if (!k?.look.ok || !k.look.project.has) return "This folder is not a project.";
    if (k.look.project.outside) return "This folder is outside your workspace folder, the only place Terminal can look.";
    const list = k.commands ?? [], own = tools?.whichRan(line, k.look.project.here, list, familyOf(id)) ?? null;
    return tools?.whyNotWatch(line, own, list, now.current.os) ?? null;
  };
  const watch = async (id: string, line: string, at: string, ok: boolean | null): Promise<void> => {
    // What a script runs is looked up first: its name alone may not say that it sends something.
    const got = await commands(at, id).catch(() => null), t = await loadTools(), s = now.current.session(id);
    if (!s || !got || !isOn()) { if (s && isOn()) mini.ui.toast(whyNot(line, at, id) ?? "This project's files could not be read"); return; }
    const no = whyNot(line, at, id);
    if (no) { mini.ui.toast(no); return; }
    watches.get(id)?.stop();
    // The folder of the command's own project file: that is what it is about.
    const above = got.list.filter((c) => got.project.here === c.folder || !c.folder || got.project.here.startsWith(`${c.folder}/`)).sort((a, b) => b.folder.length - a.folder.length)[0];
    const folder = (t.whichRan(line, got.project.here, got.list, familyOf(id)) ?? above)?.folder ?? got.project.here;
    const w: Watching = new t.Watching(line, ok, {
      now: () => Date.now(),
      open: (cb) => t.watchProject(files, t.joined(got.project.top, folder), () => WATCHES_MAX - used.current, cb),
      run: (l) => {
        const pane = now.current.session(id);
        if (!pane?.accepting) return "gone";
        const is = pane.rerunNow(!!now.current.view(id)?.agent);
        if (is.running || is.fullscreen || is.agent || is.secret) return "busy";
        if (is.typed) return "typed";
        pane.separate();
        pane.type(`${l}\r`);
        return "ran";
      },
      changed: () => { now.current.session(id)?.refreshFoot(); draw(); },
      over: (why) => { if (watches.get(id) === w) watches.delete(id); if (why) mini.ui.toast(why); now.current.session(id)?.refreshFoot(); draw(); },
      explain: (e) => t.closedWords(t.closedBy(e)).title,
    });
    watches.set(id, w);
    // Picked with the tick on: its first run may have begun already.
    const e = s.last.entry;
    if (e?.running) w.started(e.command);
    s.refreshFoot();
    draw();
  };

  // ---- a command ended: how it went is kept, whoever typed it
  const ended = (id: string) => {
    const e = isOn() ? now.current.session(id)?.last.entry : null;
    if (!e || running(e)) return;
    if (!isFull()) {
      // The plain list reads nothing before it is opened; what ran is matched to it then.
      if (e.command !== null && e.cwd) early.current = [...early.current, { cwd: e.cwd, command: e.command, at: e.startedAt ?? Date.now(), exit: e.exit, ms: e.startedAt === null || e.endedAt === null ? null : e.endedAt - e.startedAt, shell: familyOf(id) }].slice(-EARLY_MAX);
      return;
    }
    watches.get(id)?.ended(e.command, e.exit);
    const { command, startedAt, endedAt, exit, cwd: at } = e;
    if (at && !known.has(at)) void learn(at).then(() => now.current.session(id)?.refreshFoot());
    if (command === null || startedAt === null || !at) return;
    void (async () => {
      const t = await loadTools();
      if (!t.mayBeProjects(command)) return;
      const got = await commands(at, id), own = got && t.whichRan(command, got.project.here, got.list, familyOf(id));
      if (!got || !own || got.project.outside) return;
      keep(got.project, (m) => t.ran(m, own, { at: startedAt, exit, ms: endedAt === null ? null : endedAt - startedAt }));
    })();
  };

  /** What ran in this project before the list was opened, newest last. */
  const matchEarly = async (project: Project, list: readonly ProjectCommand[]) => {
    const t = await loadTools(), root = t.slashes(project.top), mine = early.current.filter((e) => { const at = t.slashes(e.cwd); return !project.outside && (at === root || at.startsWith(root.endsWith("/") ? root : `${root}/`)); });
    if (!mine.length) return;
    const found = mine.flatMap((e) => { const own = t.whichRan(e.command, t.inTop(t.slashes(e.cwd), root), list, e.shell); return own ? [{ e, own }] : []; });
    // Others may be of a package this list does not hold, seen from another folder.
    early.current = early.current.filter((e) => !found.some((f) => f.e === e));
    if (found.length) { keep(project, (m) => found.reduce((now, { e, own }) => t.ran(now, own, { at: e.at, exit: e.exit, ms: e.ms }), m)); await writes.current; }
  };
  /** The commands of this project that run now, in any session. */
  const runningNow = (project: Project, list: readonly ProjectCommand[]): ReadonlySet<string> => {
    const out = new Set<string>(), t = tools, root = t ? t.slashes(project.top) : "";
    if (t && !project.outside) for (const s of now.current.all()) {
      const e = s.last.entry, at = t.slashes(e?.cwd ?? "");
      if (!e?.running || !e.command || (at !== root && !at.startsWith(root.endsWith("/") ? root : `${root}/`))) continue;
      const own = t.whichRan(e.command, t.inTop(at, root), list, familyOf(s.id));
      if (own) out.add(own.id);
    }
    return out;
  };

  // ---- failed tests
  const openTest = async (t: FailedTest, entry: CmdEntry) => {
    let file = t.file;
    // Go names a file without its folder: the first of the places it may be in that is there.
    for (const p of file ? [] : t.maybe ?? []) if (await mini.fs.stat(p).then((s) => s.kind === "file", () => false)) { file = p; break; }
    if (!file) { mini.ui.toast(`Terminal can't tell where ${t.shown ?? "this test"} is`); return; }
    now.current.openFile({ start: 0, end: 0, path: file, ...(t.line ? { line: t.line } : {}), ...(t.line && t.col ? { col: t.col } : {}) }, entry.cwd);
  };
  const onlyLine = (t: FailedTest, run: TestRun, entry: CmdEntry, id: string): string | null => {
    const k = openProject(entry), own = k?.look.ok && entry.command ? tools?.whichRan(entry.command, k.look.project.here, k.commands ?? [], familyOf(id)) : null;
    return tools?.onlyThis(t, run.runner, { command: entry.command, does: own?.does ?? null, windows: isWindows(familyOf(id)) }) ?? null;
  };
  const closeTests = useCallback(() => { setFailed(null); const id = now.current.activeId; if (id) now.current.session(id)?.focus(); }, []);
  // Another session in front has its own.
  useEffect(() => { if (failed && (failed.id !== d.activeId || !full)) setFailed(null); }, [failed, d.activeId, full]);

  const foot = (id: string): FootProject | null => {
    if (!isFull()) return null;
    const w = watches.get(id) ?? null;
    return {
      watching: w?.now ?? null,
      words: w && tools ? `${tools.watchWords(w.now, clock)}${w.folders && w.folders.watched < w.folders.of && w.now.phase === "waiting" && !w.now.last ? ` in ${w.folders.watched} of ${w.folders.of} folders` : ""}` : "",
      // Not offered where there is no project to watch; without the permission it says so.
      canWatch: (e) => { if (!mayWatch()) return false; const look = known.get(e.cwd)?.look; return !!look && (look.ok ? look.project.has && !look.project.outside : look.why === "access"); },
      whyNot: (e) => whyNot(e.command, e.cwd, id),
      watch: (go, e, ok) => { if (!go) { w?.stop(); return; } if (e?.command) void watch(id, e.command, e.cwd, ok); },
      openTests: (run, entry, again) => { void Promise.all([loadTools(), loadViews(), commands(entry.cwd, id).catch(() => null)]).then(() => { if (isFull()) { now.current.showTerminal(id); now.current.opening(); alone.current.clear(); setFailed({ id, run, entry, again, since: new Map() }); } }, () => mini.ui.toastError("Could not open the list. Try again.")); },
      results: (run, entry, again) => {
        const list = shownTests.current;
        if (!run || list?.id !== id) return;
        const one = entry.command === null ? undefined : alone.current.get(entry.command);
        // One of them by itself: the list stays, and says how that one is now. Any other run is a new list.
        if (one !== undefined) { setFailed({ ...list, since: new Map([...list.since, [one, !run.failed && run.passed !== 0]]) }); return; }
        alone.current.clear();
        setFailed(run.tests.length ? { id, run, entry, again, since: new Map() } : null);
      },
    };
  };

  // ---- drawing
  const here = active ? known.get(cwd) : undefined, project = here?.look.ok && here.look.project.has && !here.look.project.outside ? here.look.project : null;
  const idle = !!active && !d.hidden && !d.running && !d.view(active)?.agent;
  const pins = project && here ? here.memory.pins.flatMap((p) => { const c = here.commands?.find((x) => x.id === p); return c ? [c] : []; }) : [];
  // The buttons need the commands themselves; without pins nothing is read before the list is opened.
  useEffect(() => { if (full && active && project && here?.memory.pins.length && !here.commands) void commands(cwd, active).then(draw); }, [full, active, cwd, project, here?.memory.pins.length, here?.commands]);
  const key = shortcutLabel("scripts", d.os);
  const button = !full || !active || !project || !idle ? null : (
    <span class="project-run" data-mini-region="tab-bar/project" data-mini-region-label="Run a script">
      {!d.compact && pins.map((c) => {
        const line = lineOf({ c, args: "" }, project, here?.commands ?? [], active);
        return line && <Button key={c.id} size="sm" kind="ghost" class="project-pin" title={`Run ${line}`} label={`Run ${c.name}: ${line}`} onClick={() => { const why = runHere(active, line); if (why) mini.ui.toast(why); }}>{c.name}</Button>;
      })}
      <Button size="sm" kind="ghost" icon="play" haspopup="dialog" expanded={!!open} label={`Run a script of ${project.name}`} title={`What this project can run (${key})`} onClick={toggle}>{d.compact ? null : "Run…"}</Button>
    </span>
  );

  const Picker = views?.ProjectPicker, Tests = views?.TestsPanel, t = tools;
  const target = open ? d.session(open.id) : undefined;
  return {
    refresh, toggle, foot, ended, button, leave: () => setOpen(null), hideTests: () => setFailed(null),
    row: (shut) => (!on || button ? null : <MenuItem icon="play" shortcut={key} onClick={() => { shut(); void show(); }}>Run a script…</MenuItem>),
    picker: !on || !open || !target || !Picker || !t ? null : (
      <Picker key={open.n} full={full} watches={full && mayWatch()} os={d.os} busy={busy(open.id, target)}
        load={async () => {
          const k = await learn(open.cwd, true);
          if (k && !k.look.ok) return { closed: k.look.why };
          const got = await commands(open.cwd, open.id, true);
          if (got) await matchEarly(got.project, got.list);
          return got ? { project: got.project, list: got.list, running: runningNow(got.project, got.list) } : { project: k?.look.ok ? k.look.project : null, list: [], running: new Set() };
        }}
        memory={known.get(open.cwd)?.memory ?? t.NOTHING}
        lineOf={(row, p, list) => (p.outside ? null : lineOf(row, p, list, open.id))}
        tabLine={(row) => t.withArgs(row.c, row.args)}
        whyNotWatch={(row, list) => t.whyNotWatch(t.withArgs(row.c, row.args), row.c, list, d.os)}
        onRun={(line, watching) => { const why = runHere(open.id, line); if (why) return why; setOpen(null); if (watching) void watch(open.id, line, open.cwd, null); return null; }}
        onPut={(line) => { const why = putHere(open.id, line); if (!why) setOpen(null); return why; }}
        onTab={(row, p, enter) => { setOpen(null); runInTab(row.c, row.args, p, enter); }}
        onBeside={(line) => { setOpen(null); runBeside(line); }}
        onPin={(c, p) => keep(p, (m) => { const r = t.pin(m, c.id); if (r.let) mini.ui.toast(`${PIN_WORDS} ${known.get(open.cwd)?.commands?.find((x) => x.id === r.let)?.name ?? "The oldest one"} made room`); return r.memory; })}
        onLibrary={() => { setOpen(null); d.openLibrary(); }} onClose={() => close(open.id)} />
    ),
    panel: !failed || failed.id !== d.activeId || !Tests ? null : (
      <Tests key={failed.entry.n} run={failed.run} cwd={failed.entry.cwd} over={d.compact} focus cover={d.session(failed.id)?.covering ? maskedText : undefined}
        lineFor={(x) => onlyLine(x, failed.run, failed.entry, failed.id)}
        onOpen={(x) => { void openTest(x, failed.entry); }}
        since={failed.since} again={failed.again && failed.run.tests.length > 1 ? { ...failed.again, run: () => { failed.again?.run(); if (d.compact) setFailed(null); } } : null}
        onOnly={(line, i) => { alone.current.set(line, i); const why = runHere(failed.id, line); if (why) mini.ui.toast(why); else if (d.compact) setFailed(null); }} onClose={closeTests} />
    ),
    // The session writes the command down right after it says that one began.
    started: (id) => { if (watches.has(id)) queueMicrotask(() => { const e = now.current.session(id)?.last.entry; if (e?.running) watches.get(id)?.started(e.command); }); },
    typed: (id) => { watches.get(id)?.stop("Stopped watching, because you typed here"); },
    closed: (id) => { watches.get(id)?.stop(); },
    seen: (visible) => { if (visible) for (const w of watches.values()) w.look(); },
  };
}
const PIN_WORDS = "Three scripts fit in the bar.";
