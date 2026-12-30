// Labs: Run a project's scripts. App.tsx calls `useScripts` once and places what it returns. The files are read (projectRead.ts) when
// the list opens, and the list (ScriptPicker.tsx) and both readers are loaded then too. Off, there is no menu row, no key and no read.
//
// The person picks a script by its name and sees its exact command, so Enter runs it: in the session in front when that waits at an
// empty prompt and the command means the same there, else in a new tab in the script's folder. Or it is put at the prompt.
import { mini } from "@mini/sdk";
import { MenuItem } from "@mini/kit";
import { WORKSPACE } from "@mini/kit/src/workspacePath";
import type { JSX } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { quoteFor, shellKind } from "./drop";
import { refusal } from "./refusal";
import { shortcutLabel } from "./keys";
import { byPerson } from "./lastActions";
import type { LiveSession } from "./live";
import type { Ran, RunLog, ScriptRow, Scripts } from "./projectRead";
import type { SessionView } from "./sessions";
import type { OsKind, TermSettings } from "./settings";
import { atPrompt, putCommand } from "./setupsLab";

const SCRIPTS_ACTION = "terminal.scripts.v1";
type Reader = typeof import("./projectRead");
type Picker = typeof import("./ScriptPicker").ScriptPicker;

export interface ScriptsDeps {
  settings(): TermSettings;
  os: OsKind;
  /** The pane with the keyboard, and whether another picker is open over it. */
  activeId: string | null;
  others: boolean;
  view(id: string): SessionView | undefined;
  folder(id: string): string;
  live(id: string): LiveSession | undefined;
  all(): Iterable<LiveSession>;
  /** Open a session in a new tab in `cwd`. `failed` says it itself when it returns true. */
  start(o: { cwd: string; failed(e: unknown): boolean }): Promise<string | null>;
  /** The person took the shells back: the banner says why nothing happened. True when they did. */
  held(): boolean;
  /** Chat is showing in the pane: show its terminal. */
  showTerminal(id: string): void;
  /** Close the other pickers. */
  alone(): void;
  library(): void;
}

export interface ScriptsLab {
  open: boolean;
  show(): void;
  /** Close it for another panel, which takes the keyboard. */
  leave(): void;
  /** Settings may have changed. */
  refresh(): void;
  /** A command of session `id` ended. */
  finished(id: string): void;
  /** The row of More, or null while the lab is off. */
  row(close: () => void): JSX.Element | null;
  picker: JSX.Element | null;
}

/** It waits for a command, with nothing typed. */
export const idle = (s: LiveSession | undefined, agent: boolean): s is LiveSession => {
  if (!s || s.ended || !atPrompt(s)) return false;
  const now = s.rerunNow(agent);
  return now.accepting && !now.agent && !now.running && !now.fullscreen && !now.secret && !now.typed;
};

export function useScripts(d: ScriptsDeps): ScriptsLab {
  const [on, setOn] = useState(() => d.settings().labsScripts);
  const [open, setOpen] = useState<{ id: string; found?: Scripts } | null>(null);
  const now = useRef(d);
  now.current = d;
  const code = useRef<{ Picker: Picker; reader: Reader; runs: RunLog } | null>(null);
  /** Commands that ended before the list was first opened, kept until its code is there. */
  const early = useRef<{ cwd: string; command: string; ran: Ran }[]>([]);
  const dead = useRef(false);
  useEffect(() => { dead.current = false; return () => { dead.current = true; }; }, []);
  const refresh = useCallback(() => {
    const next = now.current.settings().labsScripts;
    setOn(next);
    if (!next) { setOpen(null); early.current = []; }
  }, []);
  // The list belongs to one session: another one in front, or another picker, closes it.
  useEffect(() => { if (open && (open.id !== d.activeId || d.others)) setOpen(null); }, [open, d.activeId, d.others]);

  const read = async (id: string) => {
    const c = code.current;
    if (!c) return;
    const kind = shellKind(now.current.view(id)?.shell, now.current.os);
    const found = await c.reader.readScripts(mini.fs, now.current.folder(id), (word) => quoteFor(word, kind)).catch((): Scripts => ({ at: "failed" }));
    setOpen((o) => (o?.id === id ? { id, found } : o));
  };
  const show = async () => {
    const id = now.current.activeId;
    if (!id || !now.current.settings().labsScripts) return;
    now.current.alone();
    if (!code.current) {
      try {
        const [p, reader] = await Promise.all([import("./ScriptPicker"), import("./projectRead")]);
        code.current ??= { Picker: p.ScriptPicker, reader, runs: new reader.RunLog() };
      } catch { mini.ui.toastError("Could not open the scripts. Try again."); return; }
      for (const e of early.current.splice(0)) code.current.runs.note(e.cwd, e.command, e.ran);
    }
    if (dead.current || now.current.activeId !== id) return;
    setOpen({ id });
    await read(id);
  };
  const showNow = useRef(show);
  showNow.current = show;
  const close = () => { setOpen(null); if (open) now.current.live(open.id)?.focus(); };

  const note = (cwd: string, command: string, ran: Ran) => {
    if (code.current) code.current.runs.note(cwd, command, ran);
    else { early.current.push({ cwd, command, ran }); if (early.current.length > 50) early.current.shift(); }
  };
  const finished = (id: string) => {
    if (!now.current.settings().labsScripts) return;
    const e = now.current.live(id)?.last.entry;
    if (e?.command && e.cwd && !e.running) note(e.cwd, e.command, { at: e.endedAt ?? Date.now(), state: "ended", exit: e.exit });
  };
  /** A script that still runs in one of the sessions says so; else what is known of the last time. */
  const ran = (row: ScriptRow, found: Scripts | undefined): Ran | undefined => {
    const c = code.current;
    if (found?.at !== "list" || !c) return undefined;
    const last = c.runs.of(row, found);
    for (const { last: { entry: e } } of now.current.all()) {
      if (e?.running && e.command === row.command && c.reader.runsIn(e.cwd, row, found)) return { at: e.startedAt ?? last?.at ?? Date.now(), state: "running", exit: null };
    }
    return last;
  };

  const inPlace = (row: ScriptRow): boolean => {
    const id = open?.id;
    return !!id && row.here && idle(now.current.live(id), !!now.current.view(id)?.agent);
  };
  const pick = async (row: ScriptRow, run: boolean) => {
    if (!open) return;
    const { id, found } = open, here = inPlace(row), command = row.needs ? `${row.command} ` : row.command;
    setOpen(null);
    const s = now.current.live(id);
    if (now.current.held()) return;
    const root = found?.at === "list" ? found.root : null;
    const started = () => { if (run && root !== null) note(code.current?.reader.folderPath(row.dir, root) ?? "", row.command, { at: Date.now(), state: "started", exit: null }); };
    if (here && s) {
      now.current.showTerminal(id);
      if (run) { s.type(`${command}\r`); started(); } else if (!s.seamPaste(command)) mini.ui.toast("This shell is not connected. Nothing was put at the prompt");
      s.focus();
      return;
    }
    const folder = row.dir || "Your workspace folder";
    const fresh = await now.current.start({
      cwd: row.dir ? `${WORKSPACE}/${row.dir}` : WORKSPACE,
      failed: (e) => {
        const why = (e as { code?: unknown } | null)?.code;
        if (why !== "invalid_input" && why !== "not_found" && why !== "forbidden") return false;
        mini.ui.toastError(`${folder} is gone or can't be opened, so nothing was run.`);
        return true;
      },
    });
    if (!fresh) return;
    const put = await putCommand(() => now.current.live(fresh), command, () => !dead.current);
    if (dead.current) return;
    if (!put) { mini.ui.toast(`The new terminal was not ready, so nothing was run: ${row.command.length > 120 ? `${row.command.slice(0, 119)}…` : row.command}`); return; }
    if (run) { now.current.live(fresh)?.type("\r"); started(); }
  };

  // From Mini's bar. Only the person's press: it opens the list, and what runs is what they pick there.
  useEffect(() => mini.handle(SCRIPTS_ACTION, async (_input: unknown, ctx) => {
    if (!byPerson(ctx)) throw refusal("forbidden", "Only the person using Mini can do this");
    if (!now.current.settings().labsScripts) throw refusal("conflict", "Turn on “Run a project's scripts” in Settings › Advanced › Labs first");
    if (mini.visible === false || !now.current.activeId) throw refusal("conflict", "Open a terminal first");
    await showNow.current();
    return { ok: true };
  }), []);

  const Picker = code.current?.Picker;
  return {
    open: !!open, show: () => { void show(); }, leave: () => setOpen(null), refresh, finished,
    row: (shut) => !on ? null : <MenuItem icon="play" shortcut={shortcutLabel("scripts", d.os)} onClick={() => { shut(); void show(); }}>Run a script…</MenuItem>,
    picker: !on || !open || !Picker || open.id !== d.activeId ? null : (
      <Picker key={open.id} found={open.found} ran={(row) => ran(row, open.found)} inPlace={inPlace} onPick={(row, run) => void pick(row, run)}
        onRetry={() => { setOpen({ id: open.id }); void read(open.id); }} onLibrary={() => { setOpen(null); now.current.library(); }} onClose={close} />
    ),
  };
}
