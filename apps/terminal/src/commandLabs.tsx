// Labs: the app's part of Commands in this session, Keep the command in sight, Errors you can open and Open what just started. App.tsx calls
// `useCommandLabs` once and places what it returns; the log is kept per session in live.ts (sessionLog.ts), the lists are drawn by
// CommandsPanel and ProblemsPanel (loaded when one is first opened), and the pinned line belongs to the pane (stickyCommand.tsx).
import { mini } from "@mini/sdk";
import { Button, MenuItem } from "@mini/kit";
import type { JSX } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { asSteps, type CmdEntry } from "./cmdLog";
import { copyToClipboard, type LiveSession } from "./live";
import type { Site } from "./localSite";
import { LocalSiteButton } from "./localSiteButton";
import { commandAndOutput } from "./copyBlock";
import { lineCount } from "./paste";
import { SNIPPET_MAX_CHARS, SNIPPETS_MAX, type Snippet } from "./profiles";
import { maskedText } from "./secretCover";
import type { SessionLog } from "./sessionLog";
import type { TermSettings } from "./settings";
import type { FileLink } from "./shellint";
import type { Rect } from "./layout";

type Panels = Pick<typeof import("./CommandsPanel"), "CommandsPanel"> & Pick<typeof import("./ProblemsPanel"), "ProblemsPanel">;
let panels: Panels | null = null;
const loadPanels = async () => {
  const [a, b] = await Promise.all([import("./CommandsPanel"), import("./ProblemsPanel")]);
  panels = { CommandsPanel: a.CommandsPanel, ProblemsPanel: b.ProblemsPanel };
};

let FilterView: typeof import("./OutputFilterPanel").OutputFilter | null = null;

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
  /** Open a web address the way a pressed link opens. */
  openLink(url: string): void;
  /** Chat is showing in the pane: show its terminal. */
  showTerminal(id: string): void;
  /** Typing in the pane in front goes to the other panes of its tab too. */
  broadcasting(): boolean;
  /** Share one with the workspace; absent where that is not possible. */
  share: ((e: CmdEntry) => void) | undefined;
  /** The bar offers Open for this address already (servers.tsx). */
  offered(site: Site): boolean;
  /** A list opens, so what else stands at the right goes. */
  opening(): void;
}

export interface CommandLabs {
  /** Commands in this session is on. */
  list: boolean;
  /** A list is open beside or over the terminal. */
  open: boolean;
  toggleCommands(): void;
  /** Close the list, for another that takes its place. The keyboard is left alone. */
  hide(): void;
  /** The errors of the last command, as the button in the tab bar opens them. */
  toggleErrors(): void;
  /** Settings may have changed. */
  refresh(): void;
  /** A session's log changed (live.ts `onLogChange`). */
  changed(): void;
  /** Cover secrets on screen is on. */
  cover: boolean;
  /** Only the lines that match is on. */
  canFilter: boolean;
  /** Filter the output of the running or last command of the session in front. */
  filterLast(): void;
  /** The filter, over the pane it belongs to (`rect`: where that is, as fractions of the screen). */
  filter(rect: Rect | undefined): JSX.Element | null;
  /** "Open localhost:5173" and "3 errors to open", for the tab bar. */
  button: JSX.Element | null;
  panel: JSX.Element | null;
}

const scrolledAway = "That command has scrolled out of the terminal";

export function useCommandLabs(d: CommandLabsDeps): CommandLabs {
  const [list, setList] = useState(() => d.settings().labsCommandList);
  const [errors, setErrors] = useState(() => d.settings().labsOpenErrors);
  const [sites, setSites] = useState(() => d.settings().labsLocalSite);
  const [canFilter, setCanFilter] = useState(() => d.settings().labsOutputFilter);
  const [cover, setCover] = useState(() => d.settings().labsCoverSecrets);
  const [filtering, setFiltering] = useState<{ id: string; n: number } | null>(null);
  const [which, setWhich] = useState<"commands" | "problems" | null>(null);
  const bus = useRef(new Bus()).current;
  const now = useRef(d);
  now.current = d;
  const filterRequest = useRef(0);
  const currentSession = d.session();
  const filterOwner = useRef({ id: d.activeId, session: currentSession });
  if (filterOwner.current.id !== d.activeId || filterOwner.current.session !== currentSession) {
    filterOwner.current = { id: d.activeId, session: currentSession };
    filterRequest.current++;
  }
  // A delayed Errors list owns the pane and Lab visit that asked for it.
  const openingProblems = useRef<{ id: string; session: LiveSession } | null>(null);
  if (openingProblems.current && (openingProblems.current.id !== d.activeId || openingProblems.current.session !== currentSession)) openingProblems.current = null;
  useLayoutEffect(() => () => { filterRequest.current++; openingProblems.current = null; }, []);
  const refresh = useCallback(() => {
    const s = now.current.settings();
    setList(s.labsCommandList); setErrors(s.labsOpenErrors); setSites(s.labsLocalSite); setCanFilter(s.labsOutputFilter); setCover(s.labsCoverSecrets);
    // Retire a pending import immediately, even when Off and On are batched into a single drawing.
    if (!s.labsOutputFilter) filterRequest.current++;
    if (!s.labsOpenErrors) openingProblems.current = null;
  }, []);
  const changed = useCallback(() => bus.fire(), [bus]);
  /** A list takes the keyboard when the person opens it, not when another tab comes to the front. */
  const takeFocus = useRef(false);
  const openPanel = (w: "commands" | "problems") => {
    openingProblems.current = null;
    if (w === "commands") {
      takeFocus.current = true; now.current.opening(); void loadPanels().then(() => setWhich(w), () => mini.ui.toastError("Could not open the list. Try again."));
      return;
    }
    const h = now.current, session = h.session();
    if (!h.settings().labsOpenErrors || !h.activeId || !session) return;
    const request = { id: h.activeId, session };
    openingProblems.current = request;
    h.opening();
    const current = () => openingProblems.current === request && now.current.settings().labsOpenErrors &&
      now.current.activeId === request.id && now.current.session() === session;
    void loadPanels().then(() => {
      if (!current()) return;
      openingProblems.current = null;
      if (!session.log?.found) return;
      takeFocus.current = true;
      setWhich(w);
    }, () => {
      if (!current()) return;
      openingProblems.current = null;
      mini.ui.toastError("Could not open the list. Try again.");
    });
  };
  const close = useCallback(() => { openingProblems.current = null; setWhich(null); now.current.session()?.focus(); }, []);
  /** A list or the filter went away by itself: the terminal gets the keyboard only if that had it, never from another field or window. */
  const toTerminal = () => {
    if (document.hasFocus() && (!document.activeElement || document.activeElement === document.body)) now.current.session()?.focus();
  };
  const gone = useCallback(() => { setWhich(null); toTerminal(); }, []);
  const shown = which === "commands" ? list : which === "problems" ? errors : false;
  // Its lab was turned off while it was open: it is closed, not waiting to come back.
  useEffect(() => { if (which && !shown) gone(); }, [which, shown, gone]);

  // The filter belongs to one session: another one in front, or its lab off, closes it.
  useEffect(() => {
    if (!filtering || (canFilter && filtering.id === d.activeId)) return;
    setFiltering(null);
    if (!canFilter) toTerminal();
  }, [filtering, canFilter, d.activeId]);
  const openFilter = (e: CmdEntry | null | undefined) => {
    const id = now.current.activeId;
    if (!id || !now.current.settings().labsOutputFilter) return;
    if (!e) {
      mini.ui.toast(now.current.settings().shellIntegration ? "There is no output to filter yet. Run a command first" : "Terminal can't see your commands. Turn on Shell integration in its settings, then open a new session");
      return;
    }
    const session = now.current.session(), log = session?.log;
    if (!log?.log.entries.includes(e)) return;
    if (filterOwner.current.id !== id || filterOwner.current.session !== session) filterOwner.current = { id, session };
    const owner = filterOwner.current, request = ++filterRequest.current;
    const current = () => filterRequest.current === request && filterOwner.current === owner &&
      now.current.activeId === id && now.current.session() === session && session?.log === log &&
      now.current.settings().labsOutputFilter;
    now.current.showTerminal(id);
    void import("./OutputFilterPanel").then((m) => {
      FilterView = m.OutputFilter;
      if (current() && log.log.entries.some((entry) => entry.n === e.n)) setFiltering({ id, n: e.n });
    }, () => { if (current()) mini.ui.toastError("Could not open the filter. Try again."); });
  };
  const closeFilter = useCallback(() => { filterRequest.current++; setFiltering(null); now.current.session()?.focus(); }, []);

  const toggleErrors = () => { if (which === "problems") close(); else openPanel("problems"); };
  const read = () => d.session()?.log ?? null;
  const frame = { activeId: d.activeId, bus, read, over: d.over, takeFocus, close, gone, now };
  return {
    list, open: shown && !!d.activeId, refresh, changed, canFilter, cover,
    filterLast: () => openFilter(read()?.log.last),
    filter: (rect) => {
      const session = d.session(), log = session?.log;
      if (!filtering || !canFilter || filtering.id !== d.activeId || !FilterView || !session || !log || !rect) return null;
      return <FilterView key={`${filtering.id}/${filtering.n}`} session={session} log={log} n={filtering.n} rect={rect} onLogs={(fn) => bus.on(fn)} onClose={closeFilter} />;
    },
    toggleCommands: () => { if (which === "commands") close(); else openPanel("commands"); },
    hide: () => { openingProblems.current = null; setWhich(null); },
    toggleErrors,
    button: d.activeId && (errors || sites) ? <>
      {sites && <SitesButton key={d.activeId} bus={bus} read={read} short={d.over} offered={d.offered} onOpen={(url) => now.current.openLink(url)} />}
      {errors && <ProblemsButton bus={bus} read={read} short={d.over} open={which === "problems"} inLine={() => !!d.session()?.errorsInLine} onPress={toggleErrors} />}
    </> : null,
    panel: !shown || !d.activeId ? null : which === "commands" ? <CommandsPane key={d.activeId} {...frame} onFilter={canFilter ? openFilter : undefined} onShare={d.share} /> : <ProblemsPane key={d.activeId} {...frame} />,
  };
}

/** More: whether secrets are covered in the session in front, and the way to stop or start that. */
export function CoverItem({ session, onDone }: { session: LiveSession | undefined; onDone(): void }) {
  if (!session) return null;
  const on = session.covering;
  return (
    <MenuItem icon={on ? "eyeoff" : "eye"} check={on} sub={on ? "It can miss some. Press to stop in this session" : undefined}
      onClick={() => { session.coverSecrets(!on); onDone(); session.focus(); }}>{on ? "Secrets covered" : "Cover secrets in this session"}</MenuItem>
  );
}

function SitesButton(p: { bus: Bus; read(): SessionLog | null; short: boolean; offered(site: Site): boolean; onOpen(url: string): void }) {
  useLogs(p.bus);
  return <LocalSiteButton sites={(p.read()?.sites ?? []).filter((s) => !p.offered(s))} short={p.short} onOpen={p.onOpen} />;
}

function ProblemsButton(p: { bus: Bus; read(): SessionLog | null; short: boolean; open: boolean; /** The line at the foot of the pane counts them already (Labs, What to do after a command fails). */ inLine(): boolean; onPress(): void }) {
  useLogs(p.bus);
  const words = p.read()?.found?.words;
  if (!words || p.inLine()) return null;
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

/** Put a command at a session's prompt without Enter. False when it was not put there, and the person has been told why. */
export async function putAtPrompt(pane: LiveSession, command: string, broadcasting: boolean, before: () => void): Promise<boolean> {
  const no = (why: string) => { mini.ui.toast(why); return false; };
  const is = pane.callTypeNow(false);
  if (!is.accepting) return no("This shell is not connected. Nothing was put at the prompt");
  if (is.fullscreen || is.running || is.secret) return no("A program is running in this terminal. Nothing was put at the prompt");
  // Without bracketed paste a shell runs each line as it arrives, and this promises that nothing runs. While typing goes to every
  // pane, one of the others may be such a shell.
  if (command.includes("\n") && (broadcasting || !pane.term.modes.bracketedPasteMode)) return no(`This command has several lines, and ${broadcasting ? "another pane" : "this shell"} would run them at once. Copy it instead`);
  before();
  return pane.pasteText(command);
}

function CommandsPane(p: PaneProps & { onFilter: ((e: CmdEntry) => void) | undefined; onShare: ((e: CmdEntry) => void) | undefined }) {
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
  const copyBoth = (e: CmdEntry) => {
    const out = p.read()?.output(e) ?? null;
    if (out === null || e.command === null) { mini.ui.toast(scrolledAway); return; }
    const { text, said } = commandAndOutput(e.command, out);
    void copy(text, said);
  };
  const toPrompt = async (e: CmdEntry) => {
    const pane = session();
    if (!pane || e.command === null || !(await putAtPrompt(pane, e.command, d().broadcasting(), terminal)) || session() !== pane) return;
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
    <Panel cover={s?.covering ? maskedText : undefined} entries={log?.log.entries ?? []} shell={heard ? "ready" : d().settings().shellIntegration ? "silent" : "off"} over={p.over} focus={opening}
      onGo={go} onCopyCommand={(e) => void copy(e.command ?? "", "Copied")} onCopyOutput={copyOutput} onCopyBoth={copyBoth} onPutAtPrompt={(e) => void toPrompt(e)}
      {...(p.onShare ? { onShare: p.onShare } : {})}
      {...(p.onFilter ? { onFilterOutput: (e: CmdEntry) => { if (p.over) p.close(); p.onFilter?.(e); } } : {})}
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
  return <Panel key={found.entry.n} cover={p.now.current.session()?.covering ? maskedText : undefined} found={found.result} cwd={cwd} over={p.over} focus={opening} onClose={p.close}
    onOpen={(file, x) => p.now.current.openFile({ start: 0, end: 0, path: file.path, line: x.line, ...(x.col ? { col: x.col } : {}) }, cwd)} />;
}
