// Labs: Work through a note's commands. App.tsx calls `useNoteSteps` once and places what it returns. This part is small and always
// there; the notes, the steps and the panel (stepsRun.ts, StepsPanel.tsx) are loaded when it is first opened. Off, there is no row, no
// read and nothing is kept. Beside the terminal the panel stays while the person works; over it (a narrow pane) it steps aside once a
// command is at the prompt, and a button in the tab bar says how far the note is and brings it back.
import { mini } from "@mini/sdk";
import { MenuItem } from "@mini/kit";
import type { JSX } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { putAtPrompt } from "../commandLabs";
import type { LiveSession } from "../live";
import type { TermSettings } from "../settings";
import { atPrompt } from "../setupsLab";
import type { StepsRun } from "./stepsRun";

type Code = { StepsRun: typeof StepsRun } & typeof import("./StepsPanel");
const LAB = "Work through a note's commands";
/** The buttons of the toasts. Their words are this lab's own: the app hears only the words that were pressed (teamShare.tsx has some too). */
const TURN_ON = "Turn it on", SHOW = "Show the note", UNDO = "Undo save";

export interface NoteStepsDeps {
  settings(): TermSettings;
  /** The pane with the keyboard. */
  activeId: string | null;
  /** The panel lies over the terminal instead of beside it. */
  over: boolean;
  live(id: string): LiveSession | undefined;
  /** What the app knows of a session: whether a coding agent or another program is in front there. */
  view(id: string): { agent: boolean; fg: boolean } | undefined;
  folder(id: string): string;
  broadcasting(): boolean;
  /** Chat is showing in the pane: show its terminal. */
  showTerminal(id: string): void;
  start(cwd: string): Promise<string | null>;
  held(): boolean;
  /** Ask the Agent about the last command of a session; absent while there is no Agent. */
  ask: ((id: string) => void) | undefined;
  /** The panel opens, so another list at the right goes. */
  opening(): void;
}

export interface NoteSteps {
  /** The panel is beside the terminal, where the sessions are otherwise. */
  open: boolean;
  /** Close it for another list, which takes its place. */
  hide(): void;
  /** Settings may have changed. */
  refresh(): void;
  /** Terminal was opened with these view params. */
  asked(params: unknown): void;
  /** Enter with this line at the prompt of a session, then its command started, then ended. */
  entered(line: string, id: string): void;
  started(id: string): void;
  finished(id: string): void;
  /** The row of More, or null while the lab is off. */
  row(close: () => void): JSX.Element | null;
  button: JSX.Element | null;
  panel: JSX.Element | null;
}

/** `{ steps: { noteId } }` and nothing looser: another app sends it. */
export function stepsParam(params: unknown): string | null {
  const steps = params && typeof params === "object" ? (params as { steps?: unknown }).steps : undefined;
  const id = steps && typeof steps === "object" ? (steps as { noteId?: unknown }).noteId : undefined;
  return typeof id === "string" && /^n_[a-z0-9]{1,100}$/.test(id) ? id : null;
}

export function useNoteSteps(d: NoteStepsDeps): NoteSteps {
  const [on, setOn] = useState(() => d.settings().labsNoteSteps);
  const [open, setOpen] = useState(false);
  /** Over the terminal, and out of the way of it. */
  const [aside, setAside] = useState(false);
  const code = useRef<Code | null>(null), run = useRef<StepsRun | null>(null);
  const takeFocus = useRef(false);
  const now = useRef(d);
  now.current = d;

  /** The note another app asked for while the switch is off. */
  const [wanted, setWanted] = useState<string | null>(null);
  const waiting = useRef<string | null>(null);
  waiting.current = wanted;

  const refresh = useCallback(() => {
    const next = now.current.settings().labsNoteSteps;
    setOn(next);
    if (next) {
      const id = waiting.current;
      setWanted(null);
      if (id) void showNow.current(id);
      return;
    }
    setOpen(false);
    run.current?.close(); run.current = null;
  }, []);
  useEffect(() => () => { run.current?.close(); }, []);
  // A step whose shell was closed does not run any more. Cheap: only the sessions that hold a step are looked at.
  useEffect(() => { run.current?.check(); });

  const show = async (noteId?: string) => {
    if (!now.current.settings().labsNoteSteps) return;
    try {
      if (!code.current) { const [a, b] = await Promise.all([import("./stepsRun"), import("./StepsPanel")]); code.current = { ...a, ...b }; }
    } catch { mini.ui.toastError("Could not open the steps. Try again."); return; }
    if (!now.current.settings().labsNoteSteps) return;
    run.current ??= new code.current.StepsRun(() => ({
      ...now.current, putAtPrompt, atPrompt,
      front: () => {
        const id = now.current.activeId, session = id ? now.current.live(id) : undefined;
        return id && session && !session.ended ? { id, session, ...(now.current.view(id) ?? { agent: false, fg: false }) } : undefined;
      },
    }));
    now.current.opening();
    takeFocus.current = true;
    setAside(false); setOpen(true);
    // The note that is being worked through is where the person left it.
    const id = noteId ?? run.current.open?.id;
    await (id ? run.current.show(id) : run.current.load());
  };
  const showNow = useRef(show);
  showNow.current = show;
  const focus = () => { const id = now.current.activeId; if (id) now.current.live(id)?.focus(); };
  const close = () => { setOpen(false); focus(); };

  // Another app opened a note here while the switch is off: said once, with the way to turn it on.
  const asked = useCallback((params: unknown) => {
    const id = stepsParam(params);
    if (!id) return;
    if (now.current.settings().labsNoteSteps) { void showNow.current(id); return; }
    setWanted(id);
    mini.ui.toast(`“${LAB}” is an experiment, and it is off`, TURN_ON);
  }, []);
  // The view may have been opened for it. (Some hosts have no view params at all.)
  useEffect(() => { asked(mini.view.params); }, []);
  const undo = useRef<(() => void) | null>(null);
  useEffect(() => on || wanted ? mini.on("command", (c: { name?: string; args?: unknown }) => {
    const pressed = c.name === "toast.action" ? (c.args as { action?: unknown } | undefined)?.action : undefined;
    // What was asked for opens once the setting comes back (`refresh`).
    if (pressed === TURN_ON) void mini.updateSettings({ labsNoteSteps: true }).catch(() => mini.ui.toastError(`Could not turn it on. Look for “${LAB}” in Settings › Advanced › Labs.`));
    else if (pressed === UNDO) { undo.current?.(); undo.current = null; }
    else if (pressed === SHOW) { const id = run.current?.open?.id; if (id) openNote(id); }
  }) : undefined, [on, !!wanted]);
  const openNote = (noteId: string) => mini.ui.openView({ app: "dev.mini.notes", view: "main", params: { noteId } });
  const save = async () => {
    const r = run.current, id = r?.open?.id;
    if (!r || !id) return;
    const back = await r.save();
    if (back === undefined) return;
    undo.current = back ? () => { void r.undoSave(id, back); } : null;
    mini.ui.toast("Saved the results to the note", SHOW, ...(back ? [UNDO] : []));
  };

  const shown = on && open && !!run.current && !!code.current, C = code.current, r = run.current;
  const tucked = d.over && aside;
  return {
    open: shown && !tucked, hide: () => setOpen(false), refresh, asked,
    entered: (line, id) => run.current?.entered(line, id), started: (id) => run.current?.started(id), finished: (id) => run.current?.finished(id),
    row: (shut) => !on ? null : <MenuItem icon="note" onClick={() => { shut(); void show(); }}>Work through a note…</MenuItem>,
    button: shown && tucked && r?.open && C ? <C.StepsButton run={r} onClick={() => { now.current.opening(); takeFocus.current = true; setAside(false); }} /> : null,
    panel: !shown || tucked || !C || !r ? null : (
      <C.StepsPanel run={r} over={d.over} focus={takeFocus} front={d.activeId} onClose={close} onNote={openNote} onNotes={() => mini.ui.openView({ app: "dev.mini.notes", view: "main" })} onSave={() => void save()} ask={d.ask}
        onPut={() => { if (now.current.over) setAside(true); setTimeout(focus, 0); /* after the panel has let go of the keyboard */ }} />
    ),
  };
}
