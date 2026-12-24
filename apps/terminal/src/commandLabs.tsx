// Labs: the app's part of Commands in this session, Keep the command in sight and Errors you can open. App.tsx calls
// `useCommandLabs` once and places what it returns; the log is kept per session in live.ts (sessionLog.ts), the lists are drawn by
// CommandsPanel and ProblemsPanel (loaded when one is first opened), and the pinned line belongs to the pane (stickyCommand.tsx).
import { mini } from "@mini/sdk";
import { Button } from "@mini/kit";
import type { JSX } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { asSteps, type CmdEntry } from "./cmdLog";
import { copyToClipboard, type LiveSession } from "./live";
import { lineCount } from "./paste";
import { SNIPPET_MAX_CHARS, SNIPPETS_MAX, type Snippet } from "./profiles";
import type { SessionLog } from "./sessionLog";
import type { TermSettings } from "./settings";
import type { FileLink } from "./shellint";

type Panels = Pick<typeof import("./CommandsPanel"), "CommandsPanel"> & Pick<typeof import("./ProblemsPanel"), "ProblemsPanel">;
let panels: Panels | null = null;
const loadPanels = async () => {
  const [a, b] = await Promise.all([import("./CommandsPanel"), import("./ProblemsPanel")]);
  panels = { CommandsPanel: a.CommandsPanel, ProblemsPanel: b.ProblemsPanel };
};

/** Tells whoever shows a log that some session's log changed. */
class Bus {
  private readonly all = new Set<() => void>();
  on(fn: () => void): () => void { this.all.add(fn); return () => { this.all.delete(fn); }; }
  fire(): void { for (const f of this.all) f(); }
}

/** Draw again when a log changes, at most ten times a second. */
function useLogs(bus: Bus): void {
  const [, draw] = useState(0);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { t ??= setTimeout(() => { t = undefined; draw((n) => n + 1); }, 100); };
    const off = bus.on(soon);
    draw((n) => n + 1); // a session may have been attached between this render and now
    return () => { off(); clearTimeout(t); };
  }, [bus]);
}

export interface CommandLabsDeps {
  /** The pane with the keyboard. */
  activeId: string | null;
  session(): LiveSession | undefined;
  settings(): TermSettings;
  /** The lists lie over the terminal instead of beside it. */
  over: boolean;
  snippets: readonly Snippet[];
  openSnippet(draft: string): void;
  openFile(link: FileLink, cwd: string): void;
  /** Chat is showing in the pane: show its terminal. */
  showTerminal(id: string): void;
}

export interface CommandLabs {
  /** Commands in this session is on. */
  list: boolean;
  /** A list is open beside or over the terminal. */
  open: boolean;
  toggleCommands(): void;
  /** Settings may have changed. */
  refresh(): void;
  /** A session's log changed (live.ts `onLogChange`). */
  changed(): void;
  /** "3 errors to open", for the tab bar. */
  button: JSX.Element | null;
  panel: JSX.Element | null;
}

const scrolledAway = "That command has scrolled out of the terminal";

export function useCommandLabs(d: CommandLabsDeps): CommandLabs {
  const [list, setList] = useState(() => d.settings().labsCommandList);
  const [errors, setErrors] = useState(() => d.settings().labsOpenErrors);
  const [which, setWhich] = useState<"commands" | "problems" | null>(null);
  const bus = useRef(new Bus()).current;
  const now = useRef(d);
  now.current = d;
  const refresh = useCallback(() => { const s = now.current.settings(); setList(s.labsCommandList); setErrors(s.labsOpenErrors); }, []);
  const changed = useCallback(() => bus.fire(), [bus]);
  /** A list takes the keyboard when the person opens it, not when another tab comes to the front. */
  const takeFocus = useRef(false);
  const openPanel = (w: "commands" | "problems") => { takeFocus.current = true; void loadPanels().then(() => setWhich(w), () => mini.ui.toastError("Could not open the list. Try again.")); };
  const close = useCallback(() => { setWhich(null); now.current.session()?.focus(); }, []);
  /** The list went away by itself: the terminal gets the keyboard only if the list had it, never from another field or window. */
  const gone = useCallback(() => {
    setWhich(null);
    if (document.hasFocus() && (!document.activeElement || document.activeElement === document.body)) now.current.session()?.focus();
  }, []);
  const shown = which === "commands" ? list : which === "problems" ? errors : false;
  // Its lab was turned off while it was open: it is closed, not waiting to come back.
  useEffect(() => { if (which && !shown) gone(); }, [which, shown, gone]);

  const read = () => d.session()?.log ?? null;
  const frame = { activeId: d.activeId, bus, read, over: d.over, takeFocus, close, gone, now };
  return {
    list, open: shown && !!d.activeId, refresh, changed,
    toggleCommands: () => { if (which === "commands") close(); else openPanel("commands"); },
    button: errors && d.activeId ? <ProblemsButton bus={bus} read={read} short={d.over} open={which === "problems"} onPress={() => (which === "problems" ? close() : openPanel("problems"))} /> : null,
    panel: !shown || !d.activeId ? null : which === "commands" ? <CommandsPane key={d.activeId} {...frame} /> : <ProblemsPane key={d.activeId} {...frame} />,
  };
}

function ProblemsButton(p: { bus: Bus; read(): SessionLog | null; short: boolean; open: boolean; onPress(): void }) {
  useLogs(p.bus);
  const words = p.read()?.found?.words;
  if (!words) return null;
  return (
    <Button size="sm" kind="ghost" icon={words.includes("error") ? "danger" : "warn"} expanded={p.open} title="Files and lines the last command complained about"
      label={`${words} to open`} onClick={p.onPress}>{p.short ? words : `${words} to open`}</Button>
  );
}

interface PaneProps { bus: Bus; read(): SessionLog | null; over: boolean; takeFocus: { current: boolean }; close(): void; gone(): void; now: { current: CommandLabsDeps } }

/** Whether this is the person opening the list: true for the first drawing only, so a list drawn again later leaves the keyboard alone. */
function useOpening(p: PaneProps): boolean {
  const opening = useRef(p.takeFocus.current);
  useEffect(() => { p.takeFocus.current = opening.current = false; }, []);
  return opening.current;
}

function CommandsPane(p: PaneProps) {
  useLogs(p.bus);
  const opening = useOpening(p);
  const Panel = panels?.CommandsPanel;
  if (!Panel) return null;
  const log = p.read(), d = () => p.now.current, session = () => d().session();
  const s = session();
  const heard = !!log?.log.heard || !!s?.integrated || !!s?.marks.commands.length;
  const copy = async (text: string, said: string) => { if (await copyToClipboard(text)) mini.ui.toast(said); else mini.ui.toastError("Could not copy"); };
  const terminal = () => { const id = d().activeId; if (id) d().showTerminal(id); };

  const go = (e: CmdEntry) => {
    terminal();
    const here = p.read();
    if (!here?.goTo(e)) { mini.ui.toast(session()?.term.buffer.active.type === "alternate" ? "A full-screen program is using this terminal" : scrolledAway); return; }
    if (p.over) p.close(); // over the terminal, the list would hide what it just showed
  };
  const copyOutput = (e: CmdEntry) => {
    const out = p.read()?.output(e) ?? null;
    if (out === null) { mini.ui.toast(scrolledAway); return; }
    if (!out.text) { mini.ui.toast("That command printed nothing"); return; }
    const n = lineCount(out.text);
    void copy(out.text, `Copied ${n} ${n === 1 ? "line" : "lines"}${out.cut ? ". The rest had scrolled out of the terminal" : ""}`);
  };
  const putAtPrompt = async (e: CmdEntry) => {
    const pane = session();
    if (!pane || e.command === null) return;
    const is = pane.callTypeNow(false);
    if (!is.accepting) { mini.ui.toast("This shell is not connected. Nothing was put at the prompt"); return; }
    if (is.fullscreen || is.running || is.secret) { mini.ui.toast("A program is running in this terminal. Nothing was put at the prompt"); return; }
    // Without bracketed paste a shell runs each line as it arrives, and this row promises that nothing runs.
    if (e.command.includes("\n") && !pane.term.modes.bracketedPasteMode) { mini.ui.toast("This command has several lines, and this shell would run them at once. Copy it instead"); return; }
    terminal();
    if (!(await pane.pasteText(e.command)) || session() !== pane) return;
    if (p.over) p.close(); else pane.focus();
  };
  const saveSnippet = (commands: string[]) => {
    const text = commands.join("\n");
    if (text.length > SNIPPET_MAX_CHARS) { mini.ui.toast("These commands are too long for one snippet. Select fewer"); return false; }
    if (d().snippets.length >= SNIPPETS_MAX) { mini.ui.toast(`You have ${SNIPPETS_MAX} snippets, the most Terminal keeps. Delete one first`); return false; }
    if (p.over) p.close();
    d().openSnippet(text);
    return true;
  };
  return (
    <Panel entries={log?.log.entries ?? []} shell={heard ? "ready" : d().settings().shellIntegration ? "silent" : "off"} over={p.over} focus={opening}
      onGo={go} onCopyCommand={(e) => void copy(e.command ?? "", "Copied")} onCopyOutput={copyOutput} onPutAtPrompt={(e) => void putAtPrompt(e)}
      onSaveSnippet={saveSnippet} onCopySteps={(c) => void copy(asSteps(c), `Copied ${c.length} ${c.length === 1 ? "step" : "steps"}`)} onClose={p.close} />
  );
}

function ProblemsPane(p: PaneProps) {
  useLogs(p.bus);
  const opening = useOpening(p);
  const found = p.read()?.found ?? null;
  // The next command started, or another session is in front: these are not its errors.
  useEffect(() => { if (!found) p.gone(); }, [found]);
  const Panel = panels?.ProblemsPanel;
  if (!found || !Panel) return null;
  const { cwd } = found.entry;
  return <Panel key={found.entry.n} found={found.result} cwd={cwd} over={p.over} focus={opening} onClose={p.close}
    onOpen={(file, x) => p.now.current.openFile({ start: 0, end: 0, path: file.path, line: x.line, ...(x.col ? { col: x.col } : {}) }, cwd)} />;
}
