// Labs: the app's part of Project set-ups (setups.ts holds the rules, SetupDialogs.tsx the two dialogs, loaded when one is first
// opened). App.tsx calls `useSetups` once and places what it returns. Off, there is no menu row and nothing is read or kept.
import { mini } from "@mini/sdk";
import { MenuItem } from "@mini/kit";
import type { JSX } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { newTabKey, type Place, type Tab } from "./layout";
import type { LiveSession } from "./live";
import type { SessionView } from "./sessions";
import type { TermSettings } from "./settings";
import { withUnread } from "./unread";
import { SETUPS_KEY, capture, keepableCommand, openedWords, placePane, readSetups, unputWords, type OpeningTab, type Setup, type SetupPane, type SetupTab } from "./setups";

type Dialogs = typeof import("./SetupDialogs");

/** What `newSession` does differently for a set-up's pane. */
export interface PaneStart {
  cwd?: string;
  name?: string;
  /** It opens behind what the person is looking at: its shell must not be drawn over that while it starts. */
  behind: boolean;
  /** The folder is one that was saved: when it can't be opened, start in the default one and say so here. Absent: start nothing then. */
  folderGone?(): void;
  place(tabs: Tab[], id: string, active: string | null): { tabs: Tab[]; active: string | null };
}

export interface SetupsDeps {
  settings(): TermSettings;
  tabs(): Tab[];
  sessions(): SessionView[];
  places(): Record<string, Place>;
  live(id: string): LiveSession | undefined;
  start(pane: PaneStart): Promise<string | null>;
  /** The keyboard goes back to the terminal. */
  focus(): void;
}

export interface Setups {
  /** Settings may have changed. */
  refresh(): void;
  /** The two rows of More, or null while the lab is off. */
  rows(close: () => void, noStart: boolean): JSX.Element | null;
  dialog: JSX.Element | null;
}

/** How long a new shell gets to show its prompt before its command is given up, and how often it is looked at. */
export const PROMPT_WAIT_MS = 10_000;
const PROMPT_LOOK_MS = 100;

/** A shell that says it is at its prompt: the marks of shell integration, or the paste mode shells turn on only there. */
export const atPrompt = (s: LiveSession): boolean => {
  const now = s.callTypeNow(false);
  return now.accepting && !now.fullscreen && !now.running && !now.secret && (s.marks.promptLine !== null || s.term.modes.bracketedPasteMode);
};

/**
 * Wait for the prompt, then put the command there. Never Enter, and never before the shell says it is ready: a question asked
 * while it starts ("Update now? [Y/n]") would take the first letter as its answer.
 */
export async function putCommand(session: () => LiveSession | undefined, command: string, going: () => boolean): Promise<boolean> {
  const until = Date.now() + PROMPT_WAIT_MS;
  for (let ready = 0; Date.now() < until;) {
    await new Promise((r) => setTimeout(r, PROMPT_LOOK_MS));
    const s = session();
    if (!s || s.ended || !going()) return false;
    ready = atPrompt(s) ? ready + 1 : 0;
    if (ready < 2) continue; // the mark comes just before the prompt is drawn
    // The person began a line of their own. (Unknown, null, is a terminal's automatic answer to its shell.)
    if (s.typedNow) return false;
    // One line, to this shell only: a line break is refused here again, and the tab's other panes never get it (broadcast).
    return s.seamPaste(command);
  }
  return false;
}

/** What a set-up keeps of a pane. The command is the one running or the last one, if it may be kept at all. */
function look(d: SetupsDeps, id: string): SetupPane {
  const v = d.sessions().find((s) => s.id === id), place = d.places()[id], s = d.live(id);
  const command = keepableCommand(s?.log?.log.last?.command);
  return { cwd: v?.cwd || s?.cwd || place?.cwd || "", name: v ? v.customName : place?.name, ...(command ? { command } : {}) };
}

const SETUPS = "Your set-ups";
export function useSetups(d: SetupsDeps): Setups {
  const [on, setOn] = useState(() => d.settings().labsSetups);
  const [which, setWhich] = useState<{ kind: "save"; tabs: SetupTab[]; left: number } | { kind: "open" } | null>(null);
  const [list, setList] = useState<Setup[] | "loading" | "failed">("loading");
  const [opening, setOpening] = useState(false);
  const dialogs = useRef<Dialogs | null>(null);
  const now = useRef(d);
  now.current = d;
  const dead = useRef(false);
  useEffect(() => { dead.current = false; return () => { dead.current = true; }; }, []);
  const going = useCallback(() => !dead.current && now.current.settings().labsSetups, []);
  const refresh = useCallback(() => {
    const next = now.current.settings().labsSetups;
    setOn(next);
    if (!next) setWhich(null);
  }, []);

  const read = useCallback(async () => {
    setList("loading");
    try { const stored = await mini.kv.get<unknown>(SETUPS_KEY); withUnread([], stored, () => true, SETUPS); setList(readSetups(stored)); } catch { setList("failed"); }
  }, []);
  // Every change starts from what is stored now, one at a time: another Terminal view may have saved a set-up since this one read.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const change = useCallback((next: (list: Setup[]) => Setup[] | null): Promise<boolean> => {
    const run = queue.current.then(async () => {
      const stored = await mini.kv.get<unknown>(SETUPS_KEY), kept = readSetups(stored);
      const changed = next(kept);
      if (!changed) { setList(kept); return false; }
      await mini.kv.set(SETUPS_KEY, withUnread(changed, stored, (row) => readSetups([row]).length > 0, SETUPS));
      setList(changed);
      return true;
    });
    queue.current = run.catch(() => {});
    return run;
  }, []);

  const show = (kind: "save" | "open") => {
    void (dialogs.current ? Promise.resolve(dialogs.current) : import("./SetupDialogs")).then(async (m) => {
      dialogs.current = m;
      await read(); // first, so the dialog opens with the keyboard on the first set-up
      if (!going()) return;
      setWhich(kind === "open" ? { kind } : { kind, ...capture(now.current.tabs(), (id) => look(now.current, id)) });
    }, () => mini.ui.toastError("Could not open set-ups. Try again."));
  };
  const close = () => { setWhich(null); now.current.focus(); };

  const busy = useRef(false);
  const open = async (s: Setup) => {
    if (busy.current) return;
    busy.current = true;
    setOpening(true);
    close();
    const gone: string[] = [], puts: Promise<boolean>[] = [];
    let opened = 0, tabs = 0, stopped = false;
    try {
      for (const tab of s.tabs) {
        const at: OpeningTab = { key: newTabKey(), tab, ids: new Map() };
        for (const [i, p] of tab.panes.entries()) {
          if (!going()) { stopped = true; break; }
          const first = opened === 0;
          const id = await now.current.start({
            cwd: p.cwd, name: p.name, behind: !first, folderGone: () => { if (p.cwd) gone.push(p.cwd); },
            // The first tab comes to the front; the rest fill in behind it, wherever the person has gone since.
            place: (all, sid, active) => ({ tabs: placePane(all, at, String(i), sid), active: first ? at.key : active }),
          });
          if (!id) { stopped = true; break; } // the banner says why; the next one would fail the same way
          at.ids.set(String(i), id);
          opened++;
          if (p.command) puts.push(putCommand(() => now.current.live(id), p.command, going));
        }
        if (at.ids.size) tabs++;
        if (stopped) break;
      }
    } finally { busy.current = false; if (!dead.current) setOpening(false); }
    if (!going()) return;
    mini.ui.toast(openedWords({ name: s.name, tabs, panes: opened, asked: s.tabs.reduce((n, t) => n + t.panes.length, 0), gone }));
    const unput = (await Promise.all(puts)).filter((ok) => !ok).length;
    if (unput && going()) mini.ui.toast(unputWords(s.name, unput));
  };

  const D = dialogs.current;
  return {
    refresh,
    rows: (shut, noStart) => !on ? null : <>
      {d.tabs().length > 0 && <MenuItem icon="bookmark" onClick={() => { shut(); show("save"); }}>Save these tabs as a set-up…</MenuItem>}
      <MenuItem icon="layers" disabled={noStart || opening} onClick={() => { shut(); show("open"); }}>Open a set-up…</MenuItem>
    </>,
    dialog: !on || !which || !D ? null : which.kind === "save"
      ? <D.SaveSetup tabs={which.tabs} left={which.left} list={list} onRetry={() => void read()} onChange={change} onClose={close} onSaved={(name) => { mini.ui.toast(`Saved “${name}”. Open it from More`); close(); }} />
      : <D.OpenSetup list={list} busy={opening} onRetry={() => void read()} onChange={change} onClose={close} onOpen={(s) => void open(s)} onSaveNew={d.tabs().length > 0 ? () => show("save") : undefined} />,
  };
}
