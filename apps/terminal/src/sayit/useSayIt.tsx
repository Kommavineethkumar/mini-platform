// Labs: the app's part of Say what you want done and What went wrong. App.tsx calls `useSayIt` once and places what it returns. Off,
// nothing is loaded, kept or shown. The panels (SayView, WrongView) are loaded when one is first opened; the model is only asked by a
// press in them.
import { mini } from "@mini/sdk";
import { Button } from "@mini/kit";
import type { ComponentType, JSX } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { CmdRun } from "../cmdStatus";
import { shellKind } from "../drop";
import type { Rect } from "../layout";
import type { LiveSession } from "../live";
import type { Snippet } from "../profiles";
import type { SessionView } from "../sessions";
import type { OsKind, TermSettings } from "../settings";
import { familyOf } from "./ask";
import { commandLine, isRemote, promptBusy, somethingTyped } from "./line";
import type { Pane } from "./parts";
import type { Failed } from "./WrongView";
import { namesIn, worthAsking } from "./wrong";
import "./sayit.css";

type Views = { SayView: ComponentType<{ pane: Pane }>; WrongView: ComponentType<{ pane: Pane; failed: Failed }> };
let views: Views | null = null;
const load = async () => { views ??= await import("./views"); };

/** The last rows of a failed command's output that are read. */
const READ_ROWS = 600;
/** Rows of the screen above it that may name what was meant. */
const SEEN_ROWS = 400;

export interface SayItDeps {
  os: OsKind;
  settings(): TermSettings;
  /** The pane with the keyboard, and how its last command went (the status pill's own record). */
  activeId: string | null;
  run: CmdRun | undefined;
  /** A narrow bar. */
  short: boolean;
  /** Find, history or snippets is open: the panel steps aside and comes back. */
  aside: boolean;
  /** The line at the foot of the pane in front has "What went wrong?" in it: no second button for it. */
  footHolds: boolean;
  session(id: string): LiveSession | undefined;
  view(id: string): SessionView | undefined;
  /** Where the pane is on the screen; undefined in another tab. */
  rect(id: string): Rect | undefined;
  history(): string[];
  snippets: readonly Snippet[];
  focusPane(id: string): void;
  /** Chat is showing in the pane: show its terminal. */
  showTerminal(id: string): void;
  /** Close Find, history and snippets. */
  closeOthers(): void;
}

export interface SayIt {
  /** The lab is on. */
  on: boolean;
  /** Settings may have changed. */
  refresh(): void;
  /** Open the field at the prompt, or close it when it is open there. */
  toggle(): void;
  /** "What went wrong?" about a session's last command, for the line at the foot of its pane; null when there is nothing to ask. */
  wrongOf(id: string): (() => void) | null;
  /** "What went wrong?", beside the status pill. */
  button: JSX.Element | null;
  panel: JSX.Element | null;
}

type Open = { n: number; id: string } & ({ kind: "say" } | { kind: "wrong"; failed: Failed; entry: number });

export function useSayIt(d: SayItDeps): SayIt {
  const [on, setOn] = useState(() => d.settings().labsSayIt);
  const [open, setOpen] = useState<Open | null>(null);
  const now = useRef(d);
  now.current = d;
  const count = useRef(0);
  const refresh = useCallback(() => setOn(now.current.settings().labsSayIt), []);
  const close = useCallback((id: string) => { setOpen(null); if (now.current.activeId === id) now.current.session(id)?.focus(); }, []);
  // Loaded once the lab is on and there is a terminal, so that what is typed right after the key goes to the field and not to the shell.
  const ready = on && !!d.activeId;
  useEffect(() => { if (ready) void load().catch(() => { /* tried again when it is opened */ }); }, [ready]);
  // Turned off, or its pane closed: the panel goes, and a question on its way is dropped with it.
  const lost = !!open && (!on || !d.session(open.id));
  useEffect(() => {
    if (!lost) return;
    setOpen(null);
    // The terminal gets the keyboard only if the panel had it, never from another field or window.
    if (document.hasFocus() && (!document.activeElement || document.activeElement === document.body)) { const id = now.current.activeId; if (id) now.current.session(id)?.focus(); }
  }, [lost]);

  type Opening = { id: string; kind: "say" } | { id: string; kind: "wrong"; failed: Failed; entry: number };
  const show = (next: Opening) => {
    now.current.closeOthers();
    now.current.showTerminal(next.id);
    const put = () => { if (now.current.session(next.id) && now.current.settings().labsSayIt) setOpen({ ...next, n: ++count.current }); };
    if (views) put(); else void load().then(put, () => mini.ui.toastError("Could not open this. Try again."));
  };
  const toggle = () => {
    const id = now.current.activeId;
    if (!id || !now.current.session(id) || !now.current.settings().labsSayIt) return;
    if (open?.kind === "say" && open.id === id && !d.aside) { close(id); return; }
    now.current.session(id)?.term.scrollToBottom();
    show({ kind: "say", id });
  };

  // ---- the failed command
  const session = d.activeId ? d.session(d.activeId) : undefined, last = session?.log?.log.last ?? null;
  const failedNow = on && !!d.run && d.run.took !== undefined && worthAsking(d.run.exit) && !!last && !last.running && last.exit === d.run.exit && !d.view(d.activeId ?? "")?.agent;
  const explain = (id = d.activeId) => {
    const session = id ? now.current.session(id) : undefined, log = session?.log, last = log?.log.last;
    if (!id || !session || !log || !last || last.running || last.exit === null) return;
    if (open?.kind === "wrong" && open.id === id && open.entry === last.n) { close(id); return; }
    show({ kind: "wrong", id, entry: last.n, failed: { command: last.command, exit: last.exit, output: log.tail(last, READ_ROWS), cols: session.term.cols, seen: namesIn(session.text(SEEN_ROWS)) } });
  };

  // ---- the pane a panel belongs to
  const paneOf = (id: string, s: LiveSession): Pane => {
    const v = () => now.current.view(id);
    const remote = () => { const e = s.log?.log.last; return isRemote(v()?.fg, e?.running ? e.command : null); };
    const busy = () => {
      const at = s.callTypeNow(!!v()?.agent), b = s.term.buffer.active, row = b.getLine(b.baseY + b.cursorY);
      const typed = !!row && somethingTyped(s.typedNow, row.translateToString(false, 0, b.cursorX), row.translateToString(false, b.cursorX));
      // With no shell integration the host's word on the program in front is all there is.
      return promptBusy({ ...at, typed, remote: remote(), running: at.running || (!s.integrated && !!v()?.fg) });
    };
    return {
      session: s, rect: d.aside ? null : d.rect(id) ?? null, front: d.activeId === id, os: d.os, shell: remote() ? "unix" : familyOf(shellKind(v()?.shell, d.os)),
      place: () => ({ os: now.current.os, shell: v()?.shell, cwd: s.cwd || v()?.cwd || "", remote: remote() }),
      busy,
      put: (raw) => {
        const line = commandLine(raw), why = line.ok ? busy() : line.why;
        if (!line.ok || why) return why;
        now.current.showTerminal(id);
        // To this shell only (never every pane of a broadcast tab), and never followed by Enter.
        if (now.current.session(id) !== s || !s.seamPaste(line.line)) return "The shell did not take it. Nothing was put at the prompt.";
        setOpen(null);
        now.current.focusPane(id);
        requestAnimationFrame(() => s.focus());
        return null;
      },
      history: () => now.current.history(), snippets: d.snippets, onClose: () => close(id),
    };
  };

  const s = open && !lost ? d.session(open.id) : undefined;
  return {
    on, refresh, toggle,
    wrongOf: (id) => { const e = now.current.session(id)?.log?.log.last; return now.current.settings().labsSayIt && e && !e.running && worthAsking(e.exit) && !now.current.view(id)?.agent ? () => explain(id) : null; },
    button: failedNow && !d.footHolds ? (
      <Button size="sm" kind="ghost" expanded={open?.kind === "wrong" && open.id === d.activeId} haspopup="dialog" title="The last command failed. See why, in plain words" label="What went wrong?" onClick={() => explain()}>{d.short ? "Why?" : "What went wrong?"}</Button>
    ) : null,
    panel: !open || !s || !views ? null : open.kind === "say" ? <views.SayView key={open.n} pane={paneOf(open.id, s)} /> : <views.WrongView key={open.n} pane={paneOf(open.id, s)} failed={open.failed} />,
  };
}
