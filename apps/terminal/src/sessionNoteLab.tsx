// Labs: the app's part of Save a session as a note (sessionNote.ts makes the text, SessionNoteDialog.tsx shows it, loaded when it is
// first opened). App.tsx calls `useSessionNote` once and places what it returns. Off, there is no menu row and nothing is read.
//
// What the dialog shows is kept in memory while it is open and nowhere else: Terminal stores and logs none of it.
import { mini } from "@mini/sdk";
import { MenuItem } from "@mini/kit";
import type { JSX } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { readLines, type CmdEntry } from "./cmdLog";
import type { LiveSession } from "./live";
import type { NoteSource } from "./SessionNoteDialog";
import type { TermSettings } from "./settings";

type Parts = typeof import("./SessionNoteDialog") & typeof import("./sessionNote");

export interface SessionNote {
  /** Settings may have changed. */
  refresh(): void;
  /** The row of More, or null while the lab is off. */
  row(close: () => void): JSX.Element | null;
  /** The dialog with these commands ticked (Commands in this session, Select). */
  these(ns: readonly number[]): void;
  dialog: JSX.Element | null;
}

/** The session's commands with what they printed, as they are now. */
function read(parts: Parts, s: LiveSession, shellIntegration: boolean): NoteSource {
  const known: readonly CmdEntry[] = s.log?.log.entries ?? [];
  // Turned on a moment ago, the log is still empty; the last command is always known.
  const from = known.length || !s.last.entry ? s.log : s.last;
  const entries = known.length ? known : s.last.entry ? [s.last.entry] : [];
  const now = Date.now(), open = entries.filter((e) => !parts.isPrivate(e));
  const b = s.term.buffer.normal;
  return {
    commands: open.map((e) => parts.noteCommand(e, from?.output(e) ?? null, now, s.term.cols)), hidden: entries.length - open.length, shellIntegration, cols: s.term.cols,
    // Only where no command is known at all: the lines of one that was kept private must not come in this way. Rows that only wrapped
    // are joined, so a value broken over two rows is seen whole.
    screen: entries.length ? [] : readLines(b, { from: 0, to: b.length - 1, endCol: Number.POSITIVE_INFINITY, cut: false }),
  };
}

export function useSessionNote(d: { settings(): TermSettings; session(): LiveSession | undefined }): SessionNote {
  const [on, setOn] = useState(() => d.settings().labsSessionNote);
  const [source, setSource] = useState<NoteSource | null>(null);
  const parts = useRef<Parts | null>(null);
  const now = useRef(d);
  now.current = d;
  const dead = useRef(false);
  useEffect(() => { dead.current = false; return () => { dead.current = true; }; }, []);
  const refresh = useCallback(() => {
    const next = now.current.settings().labsSessionNote;
    setOn(next);
    if (!next) setSource(null);
  }, []);

  const open = async (only?: readonly number[]) => {
    const s = now.current.session();
    if (!s) return;
    try {
      if (!parts.current) {
        const [a, b] = await Promise.all([import("./SessionNoteDialog"), import("./sessionNote")]);
        parts.current = { ...a, ...b };
      }
    } catch { mini.ui.toastError("Could not open this. Try again."); return; }
    // While it loaded, the lab may have gone off, or another session come to the front.
    if (dead.current || !now.current.settings().labsSessionNote || now.current.session() !== s) return;
    setSource({ ...read(parts.current, s, now.current.settings().shellIntegration), ...(only ? { only } : {}) });
  };
  const close = () => { setSource(null); now.current.session()?.focus(); };

  const P = parts.current;
  return {
    refresh,
    these: (ns) => { void open(ns); },
    row: (shut) => (on ? <MenuItem icon="note" onClick={() => { shut(); void open(); }}>Save this session as a note…</MenuItem> : null),
    // `shell.views` open, as `mini.ui.openView` does it, but asked by this view itself: a refusal comes back here, not as a toast alone,
    // and the dialog stays open with what the person chose.
    dialog: on && source && P ? <P.SessionNoteDialog source={source} onClose={close}
      onSend={async (title, text) => { await mini.cap("shell.views", "open", P.notesSheet(title, text)); setSource(null); }} /> : null,
  };
}
