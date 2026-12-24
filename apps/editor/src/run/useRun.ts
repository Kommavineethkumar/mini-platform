// Run and fix (Labs, `labsRun`), the Editor's half: the keys, which panel is open, the marks in the file in front, and what the
// desk (desk.ts) needs of the Editor. The desk, the reader of output and the views load with the first press; with the switch off
// nothing of this is in a buffer, listens for a key or asks anything of Terminal.
import type { RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { EditorState, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { libraryTargetFor } from "@mini/sdk/access-taken";
import { platformKind } from "@mini/kit";
import type { CodeSelection } from "../ask";
import { loadedEditorCore } from "../editorCoreLazy";
import { explain, fsx } from "../files";
import { useLabSwitch } from "../labSwitch";
import { extname } from "../paths";
import type { Desk, DeskHost } from "./desk";
import type { RunError, Runnable } from "./model";

const TERMINAL = "dev.mini.terminal", RUN_ACTION = "terminal.task.run.v1", KEPT = "editor.run.v1:";

interface OpenTab { path: string; name: string; dirty: boolean; kind: string; draft?: boolean; external?: boolean; unavailable?: boolean }
/** What a run needs of the Editor (App.tsx). */
export interface RunParts {
  view: RefObject<EditorView>;
  front: RefObject<string | null>;
  tabs: RefObject<OpenTab[]>;
  states: RefObject<Map<string, EditorState>>;
  saved: RefObject<Map<string, Text>>;
  /** The file's text shows, not a preview, a table or a comparison. */
  shows: RefObject<boolean>;
  /** Save one open file as a Save would, without a question; false when it could not be. */
  save(path: string): Promise<boolean>;
  open(path: string, at?: { line?: number; column?: number }): Promise<string>;
  ask(about: CodeSelection): void;
  /** Why nothing runs here now (the folder was taken back, or there is none), or null. */
  refusal(): string | null;
  /** The project's checkers (../checks), when they are in use: what they say too is marked once, and F8 walks through everything there (../problems/useAll.ts). */
  others?: { on: boolean; covers(e: { command: string | null; since: number; path: string; line: number; words: string }): boolean; subscribe(fn: () => void): () => void };
}
/** Why a command cannot be run through Terminal, and whether Library is the place to put that right. */
export interface NoTerminal { line: string; library: boolean }

export interface Run {
  on: boolean;
  desk: Desk | null;
  /** The list to pick from is open; the results are open under the text. */
  picker: boolean;
  panel: boolean;
  openPicker(): void;
  closePicker(): void;
  setPanel(open: boolean): void;
  pick(what: Runnable): void;
  again(): void;
  goTo(error: RunError): Promise<void>;
  askFix(error: RunError): Promise<void>;
  /** A file was saved. */
  saved(): void;
  /** The words of the error the person went to, for a screen reader. */
  said: string | null;
  noTerminal(): Promise<NoTerminal | null>;
  /** Terminal's own page in Library. */
  openLibrary(): void;
}

const nextFrame = () => new Promise<void>((r) => { requestAnimationFrame(() => r()); });
const code = (e: unknown) => (e as { code?: unknown } | null)?.code;
const GONE = "Terminal is not installed, or it is turned off. Runs need it.";

async function noTerminal(): Promise<NoTerminal | null> {
  const [caps, actions] = await Promise.all([mini.capabilities().catch(() => null), mini.actions.list().catch(() => null)]);
  if (caps?.["host.pty"]?.available === false) return { line: "Mini can't open terminals where it runs now, so it can't run commands here.", library: false };
  if (!Array.isArray(actions)) return null; // not known: the run itself will say
  const own = actions.filter((a: { appId?: unknown }) => a?.appId === TERMINAL);
  if (own.some((a: { id?: unknown }) => a?.id === RUN_ACTION)) return null;
  return own.length ? { line: "Terminal needs its newest version to run commands from here. Update it in Library.", library: true } : { line: GONE, library: true };
}

/** `front`: the file in front; `busy`: another list is open over the text, so this one goes away. */
export function useRun(parts: RunParts, front: string | null, busy: boolean): Run {
  const on = useLabSwitch("labsRun");
  const now = useRef(parts); now.current = parts;
  const live = useRef(on); live.current = on;
  const [desk, setDesk] = useState<Desk | null>(null);
  const deskRef = useRef<Desk | null>(null), loading = useRef<Promise<Desk | null> | null>(null);
  const [picker, setPicker] = useState(false), pickerRef = useRef(picker); pickerRef.current = picker;
  const [panel, setPanelState] = useState(false), panelRef = useRef(panel); panelRef.current = panel;
  const [said, setSaid] = useState<string | null>(null);
  /** The person closed the results of this command: runs after a save do not open them again. */
  const shut = useRef(false);

  const make = useMemo(() => {
    const stateOf = (path: string): EditorState | undefined => { const p = now.current, v = p.view.current; return v && p.front.current === path ? v.state : p.states.current?.get(path); };
    const host: DeskHost = {
      workspace: () => mini.context.workspace,
      call: (action, input) => mini.call(action, input),
      saveAll: async () => {
        const p = now.current, saved: string[] = [], held: string[] = [];
        for (const t of [...(p.tabs.current ?? [])]) {
          const text = stateOf(t.path)?.doc, base = p.saved.current?.get(t.path);
          // A draft with no file yet is not part of the project, so no command would see it.
          if (t.kind !== "text" || t.draft || !text || (base ? text.eq(base) : !t.dirty)) continue;
          (!t.external && !t.unavailable && (await p.save(t.path).catch(() => false)) ? saved : held).push(t.name);
        }
        return { saved, held };
      },
      onDisk: () => { const p = now.current; return new Map((p.tabs.current ?? []).flatMap((t) => { const text = p.saved.current?.get(t.path); return text && !t.external ? [[t.path, text] as const] : []; })); },
      exists: async (rel) => (await fsx.stat(rel)).exists !== false,
      refusal: () => now.current.refusal(),
      project: async () => {
        const { findProjectCommands } = await import("../../../terminal/src/projectCommands");
        const file = now.current.front.current;
        return findProjectCommands(
          { names: async (folder) => (await fsx.list(folder)).map((e) => e.name), read: (path) => fsx.read(path) },
          { file: file && now.current.tabs.current?.some((t) => t.path === file && !t.draft) ? file : null, windows: platformKind() === "windows" },
        );
      },
      remembered: { load: async (ws) => mini.kv?.get(KEPT + encodeURIComponent(ws), ws), save: async (ws, list) => { await mini.kv?.set(KEPT + encodeURIComponent(ws), list, ws); } },
      toast: (text) => { mini.ui.toast(text); },
      explain: (e) => (code(e) === "not_found" && /action/i.test((e as Error).message ?? "") ? GONE : code(e) === "network_error" ? explain(e) : (e as Error)?.message || "It could not be started."),
      now: () => Date.now(),
    };

    /** The marks of the file in front follow the last run. */
    const mark = () => {
      const p = now.current, core = loadedEditorCore(), v = p.view.current, path = p.front.current;
      if (!core || !v || !path) return;
      const s = live.current ? deskRef.current?.state() : undefined, result = s?.result ?? null, all = result?.found.files.find((f) => f.inside && f.path === path)?.errors;
      const twice = p.others?.on ? all?.filter((e) => p.others?.covers({ command: s?.what?.command ?? null, since: s?.startedAt ?? 0, path, line: e.line, words: e.message })) ?? [] : [];
      const errors = twice.length ? all?.filter((e) => !twice.includes(e)) : all;
      core.showRun(v, result && errors ? { run: result.id, errors, without: twice.map((e) => e.id).join(","), ...(result.disk.get(path) ? { disk: result.disk.get(path) } : {}) } : null, { onShow: setSaid, onAsk: (e) => { void api.askFix(e); } });
    };

    const load = (): Promise<Desk | null> => (loading.current ??= import("./desk").then(({ makeDesk }) => {
      const d = makeDesk(() => host);
      let result = d.state().result, phase = d.state().phase;
      d.subscribe(() => {
        const s = d.state();
        if (s.result !== result) { result = s.result; mark(); }
        // A failure shows what to fix, once: what the person closed stays closed until they run something themselves.
        if (s.phase !== phase) { phase = s.phase; if ((phase === "failed" || phase === "refused" || phase === "closed" || phase === "untold") && !shut.current) setPanelState(true); else if (phase === "idle") setPanelState(false); }
      });
      deskRef.current = d;
      setDesk(d);
      return d;
    }, () => { loading.current = null; mini.ui.toastError("Could not load this part of the Editor. Try again."); return null; }));

    const api = {
      mark, load,
      openPicker: () => { if (!live.current) return; setPicker(true); void load().then((d) => { if (!d) setPicker(false); }); },
      closePicker: () => { setPicker(false); now.current.view.current?.focus(); },
      setPanel: (open: boolean) => { shut.current = !open; setPanelState(open); if (!open) now.current.view.current?.focus(); },
      pick: (what: Runnable) => { shut.current = false; api.closePicker(); void load().then((d) => d?.run(what)); },
      again: () => { shut.current = false; void load().then((d) => { if (d && live.current && !d.again()) api.openPicker(); }); },
      goTo: async (error: RunError) => {
        if (!deskRef.current?.state().result?.found.files.some((f) => f.inside && f.errors.includes(error))) return;
        const p = now.current;
        // The column and line are only the first guess: the mark, which moved with the text, has the last word.
        try { await p.open(error.path, { line: error.line, ...(error.col ? { column: error.col } : {}) }); } catch { return; } // the Editor says why
        for (let i = 0; i < 3 && !p.shows.current; i++) await nextFrame();
        mark();
        const v = p.view.current, core = loadedEditorCore();
        if (v && core && p.front.current === error.path) core.openRunError(v, error.id);
      },
      askFix: async (error: RunError) => {
        const d = deskRef.current, what = d?.state().what, p = now.current;
        if (!what) return;
        const open = stateOf(error.path), core = loadedEditorCore();
        let lines: string[], line = error.line;
        if (open && core) {
          lines = open.doc.toJSON();
          const placed = core.runNow(open).list.find((x) => x.error.id === error.id);
          if (placed) line = open.doc.lineAt(placed.from).number;
        } else {
          try { lines = (await fsx.read(error.path)).split(/\r\n?|\n/); } catch (e) { mini.ui.toastError(explain(e)); return; }
        }
        const { aroundError, fixInstruction, saidBy } = await import("./model");
        line = Math.min(line, lines.length);
        p.ask({ ...aroundError(error.path, lines, line, extname(error.path) || undefined), about: { ask: fixInstruction(what.command, error.path, line), said: saidBy(what.command, error, line) } });
      },
      /** The next place to look at: in the file in front first, among both kinds of marks, then in the next file of the list. */
      step: (dir: 1 | -1) => {
        const p = now.current, v = p.view.current, core = loadedEditorCore(), found = deskRef.current?.state().result?.found;
        const here = p.shows.current && v && core ? p.front.current : null;
        const stops: { from: number; open: boolean; go(): void }[] = [];
        if (here && v && core) {
          const run = core.runNow(v.state), own = core.problemsNow(v.state);
          for (const x of run.list) stops.push({ from: x.from, open: x.error.id === run.open, go: () => { core.openRunError(v, x.error.id); } });
          for (const x of own.list) stops.push({ from: x.from, open: x === own.open, go: () => { core.openProblem(v, x); } });
          stops.sort((a, b) => a.from - b.from);
        }
        const head = v?.state.selection.main.head ?? 0, at = stops.findIndex((s) => s.open);
        const next = at >= 0 ? stops[at + dir] : dir > 0 ? stops.find((s) => s.from >= head) : [...stops].reverse().find((s) => s.from <= head);
        if (next) { next.go(); return; }
        void import("./model").then(({ nextFile }) => {
          const path = nextFile(found?.files ?? [], here, dir), file = found?.files.find((f) => f.inside && f.path === path);
          // Around the end of this file, when it is the only one.
          if (!file || path === here) { (dir > 0 ? stops[0] : stops[stops.length - 1])?.go(); return; }
          const inOrder = [...file.errors].sort((a, b) => a.line - b.line || (a.col ?? 0) - (b.col ?? 0)), to = dir > 0 ? inOrder[0] : inOrder[inOrder.length - 1];
          if (to) void api.goTo(to);
        });
      },
      hasStops: () => !!deskRef.current?.state().result?.found.files.some((f) => f.inside),
    };
    return api;
  }, []);

  useEffect(() => { if (busy) setPicker(false); }, [busy]);
  // The file in front changed, or its text came to show: its marks come with it.
  useEffect(() => { make.mark(); }, [front, on, desk]);
  const others = on && parts.others?.on ? parts.others : undefined;
  useEffect(() => { if (!others) return; make.mark(); const off = others.subscribe(make.mark); return () => { off(); make.mark(); }; }, [others]);

  useEffect(() => {
    if (!on) return;
    // Before the text's own keys, so F8 is one walk through everything there is to look at.
    const key = (e: KeyboardEvent) => {
      if ((e.key !== "F8" && e.key !== "F9") || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof Element && e.target.closest('[role="dialog"]')) return;
      if (e.key === "F8" && (now.current.others?.on || !make.hasStops())) return; // the problems lab has the key to itself
      e.preventDefault(); e.stopPropagation();
      if (e.key === "F8") make.step(e.shiftKey ? -1 : 1);
      else if (!e.repeat) { if (e.shiftKey) make.openPicker(); else make.again(); }
    };
    window.addEventListener("keydown", key, true);
    const away = mini.on("context", () => { deskRef.current?.leave(); setPicker(false); setPanelState(false); setSaid(null); shut.current = false; });
    return () => {
      window.removeEventListener("keydown", key, true); away();
      // Switched off, or the Editor closes: a command that runs goes on in Terminal, and nothing is followed here any more.
      deskRef.current?.close(); deskRef.current = null; loading.current = null;
      setDesk(null); setPicker(false); setPanelState(false); setSaid(null); shut.current = false;
    };
  }, [on]);

  return {
    on, desk, picker: on && picker, panel: on && panel && !!desk, said,
    openPicker: make.openPicker, closePicker: make.closePicker, setPanel: make.setPanel, pick: make.pick, again: make.again, goTo: make.goTo, askFix: make.askFix,
    saved: () => { deskRef.current?.saved(); }, noTerminal,
    openLibrary: () => { mini.ui.openView(libraryTargetFor(TERMINAL, Date.now())); },
  };
}
