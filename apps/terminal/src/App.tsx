import type { ComponentChildren, ComponentType } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type PtySession, mini } from "@mini/sdk";
import { FoldedRows, Rare } from "@mini/kit/src/foldedRows";
import { textScaleNow } from "@mini/kit/src/textScale";
import { Banner, Button, Checkbox, Dialog, EmptyPanel, ErrorNote, Icon, IconButton, MenuItem, MenuSep, Pill, Popover, RollingTally, Spinner, listStep, useListMotion, type DeskProject } from "@mini/kit";
import { tookOf } from "./cmdLog";
import { refusal } from "./refusal";
import { cmdPill, commandAlert, commandSaid, withTimes, type CmdRun } from "./cmdStatus";
import { PTY_CAP, cameBack, libraryTarget, nextTaken, ptyTakenBanner, wentAway, type AccessWord, type Held } from "./accessTaken";
import type { FindState } from "./FindBar";
import { CommandHistory, HistoryFeed } from "./history";
import { KeptHistory } from "./keptHistory";
import { KeptLayout } from "./keptLayout";
import { CALL_TYPE_COMMAND, plainCallLine, typeRefusal, type PaneNow } from "./callType";
import { callLineIn, openInBar, openedNote, useCopyCall, watchCopyCall, type OpenLine } from "./callOpen";
import { watchDpr } from "./dpr";
import { fontsReady } from "./fonts";
import { shortcutFor, shortcutLabel, type Shortcut } from "./keys";
import { dividerKey, tabStep } from "./barKeys";
import {
  MAX_CLOSED, MAX_PANES, closePane, cycle, dividers, equalize, isFilled, keepPlaces, neighbor, newTabKey, onScreen, pane, panes, readPlaces, readTabs, reconcile, rects, reopenTab, replace, restoreTabs, setRatio, split,
  tabOf, type ClosedTab, type Divider, type Place, type SplitDir, type Tab,
} from "./layout";
import { moveShown } from "./desk/model";
import { Past, openWhereItRan } from "./desk/past";
import type { Ran } from "./desk/ran";
import { SessionsSaid } from "./desk/sessions";
import { useEverywhere, type Everywhere } from "./desk/useEverywhere";
import { deskFolder, deskTakesKeys, follow, newDesk, sayFolderGone, startedIn, useDesk } from "./desk/useDesk";
import { ProjectVars } from "./desk/vars";
import { type Laid, movePanes, useTabMotion } from "./motion";
import { LiveSession, copyToClipboard, debounce, type LiveHooks } from "./live";
import { commandAndOutput } from "./copyBlock";
import { lineCount, pastePreview, sanitizePaste } from "./paste";
import { dropPlan, shellKind, type Dropped } from "./drop";
import { DEFAULT_PROFILE, exportName, exportText, readProfile, readProfiles, snippetInput, spawnArgs, type Profile, type Snippet } from "./profiles";
import { PtyLink } from "./ptylink";
import { BarDryRunView, useBarDryRun } from "./BarDryRun";
import { useBarFill } from "./barFill";
import { CoverItem, useCommandLabs, type CommandLabs } from "./commandLabs";
import { textLines } from "./barPreview";
import { KIN_STARTED_KEY, dropStarted, isStartedChange, keepStartedListed, readStarted, sameStarted, startedLinkOf, starterOf, updateStarted, withStarted, type StartedBy } from "./kinStarted";
import { byPerson, lastActions } from "./lastActions";
import { type LastRunLink, lastRunLink } from "./lastRunLink";
import { type ShownValuesLink, shownValuesLink } from "./shownValuesLink";
import { checksLink } from "./checksLink";
import { SameChat, TELL_WORDS } from "./sameChat";
import { type SessionView, applyAgent, basename, dotState, endedAlert, explainIntent, inTabOrder, linkData, orderSessions, promptJumpHint, rowName, rowState, rowTip, shellPrefix, sameAgent, sidebarEntries, subline, tabSaid, watched, withAgent } from "./sessions";
import { madeFor } from "./task";
import { NO_WATCH, parseAgent, readPatterns, tabAgent, unseenIds, watchAgents, type AgentInfo, type AgentPattern } from "./agents";
import { mergeRows, withUnread } from "./unread";
import { SNIPPETS_KEY, SnippetStore } from "./snippetStore";
import { syncKeepShells } from "./keepShells";
import { SEND_TO, sendTo } from "@mini/sdk/sendTo";
import { aroundSelection, coverText, outputRequest } from "./sendTo";
import { fontStack, osOf, readSettings, zoomFont, type TermSettings } from "./settings";
import { EditorFolderRow } from "./editorFolder";
import { findSend, findable } from "./findInFiles";
import { mayNamePlaces, type SelectedPlaces, selectedPlaces } from "./selectedPlaces";
import { resolvePath, type FileLink } from "./shellint";
import { placeElsewhere } from "./linkPlace";
import type { FolderStat } from "@mini/kit/src/workspacePath";
import { RepeatMark, useRepeat, type RepeatLab } from "./repeatLab";
import { useServers, type Servers } from "./servers";
import { useScripts, type ScriptsLab } from "./scriptsLab";
import { useSayIt, type SayIt } from "./sayit/useSayIt";
import { useAtWork, type AtWork } from "./atwork/useAtWork";
import { useRunCard, type RunCardApp } from "./runcard/useRunCard";
import { FIRST_TRIES_KEY } from "./firstTries";
import { useFirstTries } from "./useFirstTries";
import { useSessionNote, type SessionNote } from "./sessionNoteLab";
import { useSetups, type PaneStart, type Setups } from "./setupsLab";
import { useTeamShare, type TeamShareApp } from "./teamShare";
import { useRunTime, type RunTime } from "./runtime/useRunTime";
import { useNoteSteps, type NoteSteps } from "./steps/useNoteSteps";
import { terminalAsks, type TerminalAsks } from "./openTerminal";
import { EndedHere, EndedRun, putBack } from "./endedRun";
import { endedName, keepRuns, type LastRun, readRuns } from "./keptRun";
import { useAgentChanges, type AgentChanges } from "./agentChangesBar";
import { followPackGround } from "./theme";
import { isThemeId, shownTheme, xtermTheme } from "./themes/registry";
import { NAMED, yours as yourSample } from "./themes/sample";
import { useThemes } from "./themes/useThemes";
import { type Insights, useInsights } from "./insights/useInsights";
import { type Highlights, useHighlights } from "./highlights/useHighlights";
import { TabRecording } from "./replay/Mark";
import { type Recordings, useRecordings } from "./replay/useRecordings";
import { type Pictures, usePictures } from "./pictures/usePictures";
import { pictureOf } from "./atwork/picture";
import { maskedText } from "./secretCover";
import { SEAM_UNDO, SEAM_UPDATE, createTermLandings, placeSeams, reportPaste, seamSession, termSeamUndo, termSeamUpdate, type ShellNow, type TermSeamDeps } from "./seams";

const FIND_CLOSED: FindState = { open: false, query: "", caseSensitive: false, regex: false, index: -1, count: 0 };

function lazyComponent<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  let cached: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  return function LazyComponent(props: P) {
    const [Comp, setComp] = useState<ComponentType<P> | null>(() => cached);
    useEffect(() => {
      if (cached) { setComp(() => cached); return; }
      let live = true;
      pending ??= load().then((c) => { cached = c; return c; }, (err) => { pending = null; throw err; });
      pending.then((c) => { if (live) setComp(() => c); }, () => {});
      return () => { live = false; };
    }, []);
    return Comp ? <Comp {...props} /> : null;
  };
}

const FindBar = lazyComponent(() => import("./FindBar").then((m) => m.FindBar));
const HistoryPicker = lazyComponent(() => import("./HistoryPicker").then((m) => m.HistoryPicker));
const SnippetPicker = lazyComponent(() => import("./SnippetPicker").then((m) => m.SnippetPicker));
const ProfileDialog = lazyComponent(() => import("./ProfileDialog").then((m) => m.ProfileDialog));
const KeysDialog = lazyComponent(() => import("./KeysDialog").then((m) => m.KeysDialog));
const AgentCommandsDialog = lazyComponent(() => import("./AgentCommandsDialog").then((m) => m.AgentCommandsDialog));

const ChatView = lazyComponent(() => import("./ChatView").then((m) => m.ChatView));
const AGENT_APP = "dev.mini.agent";
const OS = osOf(typeof navigator === "undefined" ? "" : navigator.platform, typeof navigator === "undefined" ? "" : navigator.userAgent);
const MOD = OS === "mac" ? "⌘" : "Ctrl+Shift+";
const NO_SESSIONS: readonly SessionView[] = [];
const LAYOUT_KEY = "layout/v1";
const PROFILES_KEY = "profiles/v1";
const AGENT_COMMANDS_KEY = "agent-commands/v1";
const CHAT_KEY = "chat-view/v1";
/** What was saved about Chat: the sessions shown as chat, and whether Chat was the last choice. Anything odd is "nothing". */
export const readChat = (raw: unknown): { panes: string[]; prefer: boolean } => {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as { panes?: unknown; prefer?: unknown } : {};
  return { panes: Array.isArray(r.panes) ? r.panes.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 200).slice(-50) : [], prefer: r.prefer === true };
};
const GAP = 2;

const sameSessions = (a: SessionView[], b: SessionView[]) =>
  a.length === b.length && a.every((x, i) => {
    const y = b[i]!;
    return x.id === y.id && x.ended === y.ended && x.exitCode === y.exitCode && x.title === y.title && x.pid === y.pid && x.cwd === y.cwd && x.lastExit === y.lastExit && x.running === y.running && x.fg === y.fg && sameAgent(x, y);
  });

function explain(e: unknown): string {
  const code = (e as { code?: string })?.code;
  const msg = (e as { message?: string })?.message ?? String(e);
  if (code === "capability_not_granted" || code === "capability_not_declared") return "Terminal is not allowed to run shells. Allow “Run shell sessions” for Terminal in Library › Installed.";
  if (code === "unsupported_role") return "This Mini host cannot run terminals (it needs to run on your computer).";
  if (code === "network_error") return "Can't reach Mini right now. Is it still running?";
  return msg;
}

/** Save a text file through the browser; false when the webview refuses downloads. */
function download(name: string, text: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = name; a.style.display = "none";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return true;
  } catch { return false; }
}

const kvGet = async <T,>(key: string): Promise<T | undefined> => { try { return await mini.kv.get<T>(key); } catch { return undefined; } };
/** The same, asked again twice when storage does not answer (not when it may not), and it throws when it never did. */
const kvAsk = async <T,>(key: string): Promise<T | undefined> => {
  for (const wait of [150, 600]) { try { return await mini.kv.get<T>(key); } catch (e) { if (String((e as { code?: unknown } | null)?.code).startsWith("capability")) throw e; await new Promise((r) => setTimeout(r, wait)); } }
  return mini.kv.get<T>(key);
};
// Storage is a convenience here: without it (no grant, an old host) Terminal still works, it just does not remember.
const kvSet = async (key: string, v: unknown) => { try { await mini.kv.set(key, v); } catch { /* not remembered */ } };
/** Claude Code's own record of a session's conversation, from a host that can read it; `null` from one that cannot. */
const readTranscript = async (id: string): Promise<string | null> => {
  const ask = (mini.pty as { transcript?: (id: string) => Promise<{ lines?: unknown } | null> }).transcript;
  if (typeof ask !== "function") return null;
  const got = await ask.call(mini.pty, id);
  return got && typeof got.lines === "string" ? got.lines : null;
};

/** Goes to where a session's last command started. */
function showStart(l: LiveSession | undefined): void {
  if (l && !l.showLastCommand()) mini.ui.toast("That command has scrolled out of the terminal");
  l?.focus();
}

export function App() {
  const [listed, setSessions] = useState<SessionView[] | null>(null);
  const live = useRef(new Map<string, LiveSession>());
  /** Labs: Sessions by what they are doing (atwork/). Off, `sessions` is the list as it came. */
  const work = useAtWork(listed, {
    settings: () => settingsRef.current, live: (id) => live.current.get(id), again: () => { void refresh(); },
    select: (id) => select(id), start: () => { void newSession(); }, focus: () => activeLive()?.focus(), os: OS,
    showTerminal: (id) => showTerminal(id), runAgain: (id) => runAgain(id), close: (ids) => closeAll(ids), restart: (id) => restart(id), rename: (id, name) => renameSession(id, name), taken: () => ptyTaken(),
    reopen: (n) => { void (async () => { for (let i = 0; i < n; i++) await reopenClosed(); })(); },
  });
  const atWork = useRef<AtWork>(work);
  atWork.current = work;
  const sessions = work.sessions;
  const [tabs, setTabsState] = useState<Tab[]>([]);
  const [activeTab, setActiveTab] = useState<string | null>(null);
  /** Labs: A project keeps its terminals (desk/). `tabs` is always all of them; what shows, and what is in front, is asked of the desk. */
  const [desk] = useState(newDesk);
  const shown = desk.shown(tabs);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** What the person took back on Mini's map (accessTaken.ts): the Terminal's shells. Only followed, never asked for. */
  const [taken, setTakenState] = useState<string[]>([]);
  const takenRef = useRef<string[]>([]);
  const setTaken = useCallback((next: string[]) => { takenRef.current = next; setTakenState(next); }, []);
  const ptyTaken = () => takenRef.current.includes(PTY_CAP);
  /** The last press that did nothing while the shells are taken, said in the banner instead of a raw refusal. */
  const [held, setHeld] = useState<Held | null>(null);
  // Keep raw selection text in a ref so dragging a selection never re-renders App on every character;
  // the right-click menu reads it when it opens.
  const selectionRef = useRef("");
  // Copy as call (callOpen.ts): a selection that is one `mini call` line can be opened in Mini's bar, shown and not run.
  const [selCall, setSelCall] = useState<OpenLine | null>(null);
  const copyCall = useCopyCall();
  const updateSelection = useCallback((text: string) => {
    selectionRef.current = text;
    const nonEmpty = text.trim().length > 0;
    const call = nonEmpty ? callLineIn(text) : null;
    setSelCall((prev) => (prev?.line === call?.line ? prev : call));
  }, []);
  useEffect(() => watchCopyCall(mini), []);
  const [menu, setMenu] = useState<{ x: number; y: number; places?: SelectedPlaces | null } | null>(null);
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; key: string } | null>(null);
  const [newMenu, setNewMenu] = useState<{ x: number; y: number } | null>(null);
  const [moreMenu, setMoreMenu] = useState<{ x: number; y: number } | null>(null);
  /** Moves on when the line after a failure comes or goes (afterFailBar.tsx): the bar's pill gives way to it. */
  const [, setAfterLine] = useState(0);
  // Chat view: the panes drawn as a conversation with their agent instead of a terminal screen (ChatView.tsx).
  // The choice is remembered per session, and the last choice decides how the next agent session opens.
  const [chatPanes, setChatPanes] = useState<ReadonlySet<string>>(() => new Set());
  const chatPanesRef = useRef(chatPanes);
  chatPanesRef.current = chatPanes;
  const chatPrefer = useRef(false);
  const chatSeen = useRef<Set<string> | null>(null);
  const [chatReady, setChatReady] = useState(false);
  const saveChat = (panes: ReadonlySet<string>) => void kvSet(CHAT_KEY, { panes: [...panes].slice(-50), prefer: chatPrefer.current });
  const setChat = (id: string, on: boolean) => {
    const next = new Set(chatPanesRef.current);
    if (on) next.add(id); else next.delete(id);
    chatPanesRef.current = next;
    chatPrefer.current = on;
    setChatPanes(next);
    saveChat(next);
    if (!on) requestAnimationFrame(() => live.current.get(id)?.focus());
  };
  const setChatRef = useRef(setChat);
  setChatRef.current = setChat;
  useEffect(() => {
    void kvGet<unknown>(CHAT_KEY).then((raw) => {
      const saved = readChat(raw);
      chatPrefer.current = saved.prefer;
      if (saved.panes.length) { const next = new Set([...chatPanesRef.current, ...saved.panes]); chatPanesRef.current = next; setChatPanes(next); }
      setChatReady(true);
    });
  }, []);
  // An agent that starts while Chat was the last choice opens as Chat. Sessions already running when Terminal opens keep
  // what was saved for them; a session that is gone is dropped from the saved list.
  useEffect(() => {
    if (!sessions || !chatReady) return;
    const withAgent = new Set(sessions.filter((s) => s.agent && !s.ended).map((s) => s.id));
    const first = chatSeen.current === null;
    const seen = chatSeen.current ?? new Set<string>();
    const next = new Set([...chatPanesRef.current].filter((id) => sessions.some((s) => s.id === id)));
    let changed = next.size !== chatPanesRef.current.size;
    for (const id of withAgent) if (!seen.has(id)) { seen.add(id); if (!first && chatPrefer.current && !next.has(id)) { next.add(id); changed = true; } }
    chatSeen.current = seen;
    if (changed) { chatPanesRef.current = next; setChatPanes(next); saveChat(next); }
  }, [sessions, chatReady]);
  type TabRename = { key: string; value: string };
  const [renaming, renderRename] = useState<TabRename | null>(null);
  const renameDraft = useRef<TabRename | null>(null);
  const renameComposition = useRef<HTMLInputElement | null>(null);
  /** What the name field started with. Left as it was, no name was given: the tab goes on following its shell. */
  const renameFrom = useRef("");
  const setRenaming = (draft: TabRename | null) => {
    if (draft?.key !== renameDraft.current?.key) { renameComposition.current = null; renameFrom.current = draft?.value ?? ""; }
    renameDraft.current = draft;
    renderRename(draft);
  };
  const [bells, setBells] = useState<Set<string>>(new Set());
  // The focused session's command: running now (with a clock) or how the last one ended. Per session, from OSC 133 C and D.
  const [cmdRuns, setCmdRuns] = useState<Record<string, CmdRun>>({});
  const cmdRunsRef = useRef<Record<string, CmdRun>>({});
  const [clock, setClock] = useState(() => Date.now());
  const [{ listed: agent, checked: agentCatalogueChecked }, setAgentCatalogue] =
    useState<{ listed: boolean | null; checked: boolean | null }>({ listed: null, checked: null });
  const agentRef = useRef(agent);
  agentRef.current = agent;
  // The pill next to a selection depends on the Agent being there; show or hide it when the probe answers.
  useEffect(() => { for (const s of live.current.values()) s.refreshAskPill(); }, [agent]);
  const [width, setWidth] = useState(9999);
  const [find, setFind] = useState<FindState>(FIND_CLOSED);
  const [findTick, setFindTick] = useState(0);
  type PasteAsk = { text: string; valid(): boolean; done(ok: boolean): void };
  const [pasteAsk, setPasteAsk] = useState<PasteAsk | null>(null);
  const pendingPaste = useRef<PasteAsk | null>(null);
  const cancelPaste = () => {
    const previous = pendingPaste.current;
    if (!previous) return;
    pendingPaste.current = null;
    previous.done(false);
    setPasteAsk(null);
  };
  const [neverAsk, setNeverAsk] = useState(false);
  type PickerTarget = { pane: string; target: LiveSession | undefined; epoch: number };
  const [histOpen, paintHistory] = useState<PickerTarget | null>(null);
  const historyTarget = useRef<PickerTarget | null>(null);
  const setHistOpen = useCallback((next: PickerTarget | null) => {
    historyTarget.current = next;
    paintHistory(next);
  }, []);
  type SnippetReview = PickerTarget & { draft?: string };
  const [snipOpen, paintSnippet] = useState<SnippetReview | null>(null);
  const snippetReview = useRef<SnippetReview | null>(null);
  const setSnipOpen = useCallback((next: SnippetReview | null) => {
    snippetReview.current = next;
    paintSnippet(next);
  }, []);
  const [profilesOpen, setProfilesOpen] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const [profiles, setProfiles] = useState<Profile[]>([DEFAULT_PROFILE]);
  const [profilesState, setProfilesState] = useState<"loading" | "ready" | "unavailable">("loading");
  const retryingProfiles = useRef(false);
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [snippetStore] = useState(() => new SnippetStore({ get: (key) => mini.kv.get<unknown>(key), set: (key, v) => mini.kv.set(key, v) }, setSnippets, (words) => mini.ui.toastError(words)));
  const dragTab = useRef<number | null>(null);
  /** The tab the dragged one is over: a line beside it says where it will stand. */
  const [dropAt, setDropAt] = useState<number | null>(null);
  const history = useRef(new CommandHistory()).current;
  const historyFeed = useRef(new HistoryFeed(history)).current;
  const searchHistory = useCallback((q: string) => history.search(q), [history]);
  /** Labs, with the desk: where each of those commands ran (desk/past.ts). */
  const [past] = useState(() => new Past({ desk, history, persist: () => settingsRef.current.persistHistory, tab: (id) => tabOf(tabsRef.current, id), folder: (id) => folderOf(id) }));
  const settingsRef = useRef<TermSettings>(readSettings(mini.settings));
  /** Setting "Screen reader support", for the button that turns it on from here. */
  const [reading, setReading] = useState(settingsRef.current.screenReader);
  const findRef = useRef<FindState>(FIND_CLOSED);
  findRef.current = find;
  /** What was last looked for in each session, for when Find opens there again. In memory only. */
  const lastFinds = useRef(new Map<string, Pick<FindState, "query" | "caseSensitive" | "regex">>());
  const findSeq = useRef(0);
  const screen = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const tabStripRef = useRef<HTMLDivElement>(null);
  /** The tab holding the row's one Tab stop while the keyboard is in the row; the active tab otherwise. */
  const [tabStop, setTabStop] = useState<string | null>(null);
  /** The same for the Sessions list: the row the arrows went to, or none (then it is the one in front). */
  const [rowStop, setRowStop] = useState<string | null>(null);
  /** A few things to try in someone's first terminal, gone after the first command. */
  const tries = useFirstTries({
    os: OS, read: () => mini.kv.get(FIRST_TRIES_KEY), save: (state) => { void kvSet(FIRST_TRIES_KEY, state); },
    insert: (command) => activeLive()?.insert(command), erase: (n) => activeLive()?.term.input("\x7f".repeat(n)),
  });
  /** The key of the tab the next arrange gives the keyboard back to, or "" for wherever it is, instead of the terminal. */
  const keepKeys = useRef<string | null>(null);
  const focusTab = (key: string | null | undefined) => tabStripRef.current?.querySelector<HTMLElement>(`[data-tab-key="${key}"]`)?.focus();
  const sideListRef = useRef<HTMLDivElement>(null);
  const tabBarRef = useRef<HTMLDivElement>(null);
  useTabMotion(tabBarRef, tabStripRef, shown.map((t) => t.key), profiles.length > 1 ? 2 : 1, desk.drawn !== desk.key);
  const shownIds = shown.flatMap((t) => panes(t.layout));
  const sideRows = inTabOrder(desk.here ? (sessions ?? []).filter((s) => shownIds.includes(s.id)) : sessions ?? [], shownIds);
  useListMotion(sideListRef, sideRows.map((s) => s.id), { selector: ".srow", still: desk.drawn !== desk.key });
  const laid = useRef<Laid>({ tab: null, where: new Map() });
  // The row of the session in front is on screen in the list too, not only its tab.
  const sideShown = useRef<string | null>(null);
  useEffect(() => {
    const row = sideListRef.current?.querySelector('[aria-current="true"]');
    if (!row || sideShown.current === activeId) return;
    sideShown.current = activeId;
    row.scrollIntoView?.({ block: "nearest" });
  }, [activeId, sessions]);
  /** Marks which edges of the tab strip hide more tabs, so the strip can fade there (CSS) and show that it scrolls. */
  const edgeCue = useCallback(() => {
    const el = tabStripRef.current;
    if (!el) return;
    el.toggleAttribute("data-more-start", el.scrollLeft > 1);
    el.toggleAttribute("data-more-end", el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);
  const opening = useRef(new Set<LiveSession>());
  const activeRef = useRef<string | null>(null);
  const pasteScope = useRef(0);
  const tabsRef = useRef<Tab[]>([]);
  const activeTabRef = useRef<string | null>(null);
  const schemes = useRef<Record<string, string>>({});
  const themesRef = useRef<{ refresh: () => void; open: () => void } | null>(null);
  const insightsRef = useRef<Insights | null>(null);
  const highlightsRef = useRef<Highlights | null>(null);
  const recordingsRef = useRef<Recordings | null>(null);
  const picturesRef = useRef<Pictures | null>(null);
  const profilesRef = useRef<Profile[]>([DEFAULT_PROFILE]);
  profilesRef.current = profiles;
  const lookingRef = useRef(mini.visible !== false);
  const sessionsRef = useRef<SessionView[]>([]);
  const compact = width <= 700 || mini.view.slot === "dock";
  sessionsRef.current = sessions ?? [];
  // Restored panes whose session the host no longer has (Mini quit, or the shell ended while Terminal was closed). They keep their
  // place and say "Session ended" until the person starts a new session there or closes the pane; nothing ever attaches to them.
  const [ended, setEndedState] = useState<ReadonlySet<string>>(() => new Set());
  const endedRef = useRef<ReadonlySet<string>>(ended);
  const setEnded = useCallback((next: ReadonlySet<string>) => { endedRef.current = next; setEndedState(next); }, []);
  const forgetEnded = useCallback((id: string) => {
    if (!endedRef.current.has(id)) return;
    const left = new Set(endedRef.current);
    left.delete(id);
    setEnded(left);
  }, [setEnded]);
  /** The first session list fits the saved tabs with `restoreTabs` (keeping ended panes); later ones with `reconcile`. */
  const restored = useRef(false);

  // ---- persistence of the arrangement (tabs, splits, per-session colours, and where each pane's shell was)
  /** Folder and name of each pane's session, kept after the session is gone so a new one can open in the same place. */
  const places = useRef<Record<string, Place>>({});
  /** What was run last in each pane and how it ended (keptRun.ts), for the ones whose shell is gone when Terminal opens again. */
  const runs = useRef<Record<string, LastRun>>({});
  /** Storage never said what was kept: it is left as it is, and this arrangement is not remembered. */
  const layoutUnread = useRef(false);
  const [keptLayout] = useState(() => new KeptLayout({
    get: (key) => mini.kv.get<unknown>(key), set: (key, v) => mini.kv.set(key, v), compareExchange: async (key, was, v) => mini.kv.compareExchange?.(key, was, v),
  }, LAYOUT_KEY, (raw) => readRuns(raw, settingsRef.current.persistHistory)));
  const leaving = useRef(false);
  const saveLayout = useRef(debounce(() => {
    if (layoutUnread.current) return;
    const keep = new Set(tabsRef.current.flatMap((t) => panes(t.layout)));
    const sch = Object.fromEntries(Object.entries(schemes.current).filter(([id]) => keep.has(id)));
    const where = Object.fromEntries(Object.entries(places.current).filter(([id]) => keep.has(id)));
    runs.current = keepRuns(runs.current, keep, (id) => live.current.get(id)?.last?.entry, settingsRef.current.persistHistory);
    void keptLayout.save({ tabs: tabsRef.current, ...desk.kept(tabsRef.current, activeTabRef.current), schemes: sch, places: where, runs: runs.current }, leaving.current);
  }, 300, 1200)).current;
  const [keptHistory] = useState(() => new KeptHistory({ get: (key) => mini.kv.get<unknown>(key), set: (key, v) => mini.kv.set(key, v), delete: (key) => mini.kv.delete(key) }, history, () => settingsRef.current.persistHistory));
  const saveHistory = useRef(debounce(() => { if (settingsRef.current.persistHistory) { void keptHistory.save(leaving.current); past.save(); } }, 1000, 5000)).current;

  const setTabs = useCallback((next: Tab[], active?: string | null) => {
    tabsRef.current = next;
    activeTabRef.current = desk.front(next, active === undefined ? activeTabRef.current : active, activeTabRef.current);
    setTabsState(next);
    setActiveTab(activeTabRef.current);
    saveLayout();
  }, []);

  const metaRefresh = useRef(debounce(() => { void refresh(); }, 250, 1000)).current;
  /** Typing and output are when the foreground program changes (vim opens, a build ends): look 250 ms after, at most every 2 s. */
  const activityRefresh = useRef(debounce(() => { void refresh(); }, 250, 2000)).current;

  /** Which chat waits for a command to run again (sameChat.ts), and how it went, for the Agent (checksLink.ts). */
  const checks = useRef<ReturnType<typeof checksLink> | null>(null);
  const same = useRef(new SameChat({ session: (id) => { const s = live.current.get(id); return s?.last ? s : undefined; }, changed: () => checks.current?.changed() })).current;
  /** The errors of the last run, for the Editor while it asks (lastRunLink.ts). */
  const lastRuns = useRef<LastRunLink | null>(null);
  /** The values that lines added in the Editor print (shownValuesLink.ts). */
  const values = useRef<ShownValuesLink | null>(null);

  // Coding agents: what each session's agent was last seen doing, which alerts went out, and which finished turns the
  // person has not looked at yet. The rules live in `watchAgents`; this only feeds it and sends what it asks for.
  const agentWatch = useRef(NO_WATCH);
  const [unseen, setUnseen] = useState<ReadonlySet<string>>(new Set());
  const watchNow = useCallback(() => {
    const st = settingsRef.current;
    const tab = tabsRef.current.find((t) => t.key === activeTabRef.current);
    const r = watchAgents(agentWatch.current, watched(sessionsRef.current, new Set(tab ? panes(tab.layout) : []), lookingRef.current), { waiting: st.agentNotifyWaiting, done: st.agentNotifyDone });
    agentWatch.current = r.watch;
    // The host decides whether each one shows (Do Not Disturb, mute and limits apply), as for a session that ended.
    for (const a of r.alerts) void mini.activities.trigger(a.name, a.data, a.fallback).catch(() => {});
    highlightsRef.current?.looked();
    const ids = unseenIds(r.watch);
    setUnseen((cur) => (cur.size === ids.length && ids.every((id) => cur.has(id)) ? cur : new Set(ids)));
  }, []);
  const [patterns, setPatterns] = useState<AgentPattern[]>([]);
  const patternsRef = useRef(patterns);
  const [patternsState, setPatternsState] = useState<"loading" | "ready" | "unavailable">("loading");
  const [patternsRead, setPatternsRead] = useState(0);
  const [agentsOpen, setAgentsOpen] = useState(false);
  useEffect(() => {
    let active = true;
    setPatternsState("loading");
    void mini.kv.get<unknown>(AGENT_COMMANDS_KEY).then((raw) => {
      if (!active) return;
      patternsRef.current = readPatterns(raw);
      setPatterns(patternsRef.current);
      setPatternsState("ready");
    }, () => { if (active) setPatternsState("unavailable"); });
    return () => { active = false; };
  }, [patternsRead]);
  const savePatterns = async (next: AgentPattern[]) => {
    // Another Terminal on screen may have added one since this one read them.
    const stored = await mini.kv.get<unknown>(AGENT_COMMANDS_KEY), rows = (list: AgentPattern[]) => list.map((p) => ({ id: p.pattern, ...p }));
    const merged = mergeRows(rows(readPatterns(next)), rows(patternsRef.current), rows(readPatterns(stored))).map(({ pattern, agent }): AgentPattern => ({ pattern, agent }));
    const all = withUnread(merged, stored, (row) => readPatterns([row]).length > 0, "Your agent commands") as AgentPattern[], list = readPatterns(all);
    try {
      await mini.kv.set(AGENT_COMMANDS_KEY, all);
    } catch (error) {
      // A lost reply is not evidence the settings were lost. Verify the exact list without writing again.
      const saved = await mini.kv.get<unknown>(AGENT_COMMANDS_KEY).catch(() => undefined);
      if (!Array.isArray(saved) || saved.length !== all.length ||
          !all.every((entry, i) => saved[i]?.pattern === entry.pattern && saved[i]?.agent === entry.agent)) throw error;
    }
    patternsRef.current = list;
    setPatterns(list);
    // Sessions that are already open learn the new list too; an older host that cannot take it is left alone.
    if (!ptyTaken()) for (const s of sessionsRef.current) if (!s.ended) void mini.pty.update(s.id, { agentPatterns: list }).catch(() => {});
  };

  /** A line the person sent to this session, for the history. */
  const noteTyped = useCallback((line: string, id: string, atPrompt: boolean) => { if (historyFeed.typed(line, id, atPrompt)) { past.typed(line, id, atPrompt); saveHistory(); } }, []);
  const hooks = useCallback((): LiveHooks => ({
    onSelection: (t) => updateSelection(t),
    onContextMenu: (x, y) => {
      const text = selectionRef.current, id = activeRef.current;
      if (!mayNamePlaces(text)) setMenu({ x, y });
      else void selectedPlaces(text, id ? live.current.get(id)?.cwdOfSelection ?? "" : "").then((places) => setMenu({ x, y, places }));
    },
    onPicture: (id, n, at) => { if (at) picturesRef.current?.menu(id, n, at.x, at.y); else picturesRef.current?.open(id, n); },
    onAskAgent: () => askAgent(),
    askAvailable: () => agentRef.current !== false,
    onCopied: (ok) => ok ? mini.ui.toast("Copied") : mini.ui.toastError("Could not copy"),
    onExit: (code, id) => {
      void refresh();
      const alert = endedAlert(sessionsRef.current.find((s) => s.id === id), code, Date.now(), lookingRef.current);
      if (alert) void mini.activities.trigger(alert.name, alert.data, alert.fallback).catch(() => {});
    },
    onFind: () => openFind(),
    onFindStep: (d) => stepFind(d),
    onZoom: (step) => zoom(step),
    onConfirmPaste: (text, valid) => new Promise<boolean>((done) => {
      cancelPaste();
      const next = { text, valid, done };
      pendingPaste.current = next;
      setNeverAsk(false);
      setPasteAsk(next);
    }),
    capturePasteScope: (id) => {
      const epoch = pasteScope.current;
      const target = live.current.get(id);
      return () => Boolean(target) && live.current.get(id) === target && activeRef.current === id && lookingRef.current && pasteScope.current === epoch;
    },
    // Kin: the link names the session row it was followed from (`kinFrom`, the host stamps the Terminal as sender).
    onLink: (uri) => openLink(uri),
    onFindResults: (index, count, id) => setFind((f) => (f.open && f.query && findRef.current.open && activeRef.current === id ? { ...f, index, count } : f)),
    onHistory: () => openHistory(),
    onCommand: (line, id, atPrompt) => { if (atPrompt) noteSteps.current?.entered(line, id); noteTyped(line, id, atPrompt); },
    copilotHistory: () => history.list(),
    onShortcut: (sc) => shortcut(sc),
    onFocus: (id) => focusPane(id),
    onInput: (data, id) => {
      runTime.current?.typed(id, data);
      tries.typed(data);
      agentChanges.current?.input(data, id);
      repeat.current?.input(data, id);
      const t = tabOf(tabsRef.current, id);
      if (!t?.broadcast) return;
      let kept = 0;
      for (const p of panes(t.layout)) if (p !== id && live.current.get(p)?.along(data) === false) kept++;
      if (kept) mini.ui.toast(kept === 1 ? "One pane did not get this paste: it would have run every line at once" : `${kept} panes did not get this paste: they would have run every line at once`);
    },
    onActivity: (id) => { activityRefresh(); highlightsRef.current?.touch(id); lastRuns.current?.printed(id); servers.current?.printed(id); atWork.current.printed(id); },
    onLogChange: (id) => { commandLabs.current?.changed(); if (id) atWork.current.changed(id); },
    onRunAgain: (id) => { void runAgain(id); },
    openedFor: (id, command) => madeFor(sessionsRef.current.find((s) => s.id === id)?.customName, command),
    onRunOnly: (id, command, cwd) => { const why = last.only(id, command, cwd); if (why && !ptyTaken()) mini.ui.toast(why); },
    onPutNext: (id, command, cwd) => { const why = last.put(id, command, cwd); if (why && !ptyTaken()) mini.ui.toast(why); },
    shellOf: (id) => shellKind(sessionsRef.current.find((s) => s.id === id)?.shell, OS),
    onAskLast: (id) => { last.ask(id); },
    onShowLast: (id) => showStart(live.current.get(id)),
    onAfterLine: () => setAfterLine((n) => n + 1),
    tellOf: (id) => same.tell(id),
    onListErrors: () => commandLabs.current?.toggleErrors(),
    onCwd: (cwd, id) => { repeat.current?.moved(id, cwd); metaRefresh(); },
    onTitle: () => metaRefresh(),
    onCommandStart: (id, readBack) => { insightsRef.current?.began(id, readBack ? null : Date.now()); tries.ran(); noteSteps.current?.started(id); runTime.current?.started(id); repeat.current?.began(id); lastRuns.current?.started(id); values.current?.started(id); servers.current?.started(id); same.started(id); cmdRunsRef.current = { ...cmdRunsRef.current, [id]: { since: Date.now(), ...(readBack ? { readBack: "start" as const } : {}) } }; setCmdRuns(cmdRunsRef.current); saveLayout(); },
    onCommandDone: (exitCode, id, readBack) => {
      lastRuns.current?.ended(id);
      values.current?.ended(id);
      servers.current?.ended(id, exitCode);
      same.ended(id);
      repeat.current?.ended(id, exitCode);
      const watched = lookingRef.current && (activeRef.current === id || !!everywhere.current?.watches(id));
      everywhere.current?.ended(id);
      const s = sessionsRef.current.find((x) => x.id === id), was = cmdRunsRef.current[id], now = Date.now();
      // One that was running when this window opened: the host knows since when.
      const timed = was && was.took === undefined ? withTimes(was, s) : undefined;
      const run = timed && (readBack || timed.readBack) ? { ...timed, readBack: "end" as const } : timed;
      if (run) {
        cmdRunsRef.current = { ...cmdRunsRef.current, [id]: { ...run, took: tookOf(live.current.get(id)?.last?.entry) ?? now - run.since, exit: exitCode } };
        setCmdRuns(cmdRunsRef.current);
        insightsRef.current?.ended(id, run.readBack ? null : cmdRunsRef.current[id]?.took ?? null);
        // A long command that finished while you were elsewhere (another session, or away from Terminal). Agents alert on their own.
        const alert = s?.agent ? null : commandAlert(run, exitCode, now, watched, atWork.current.titleOf(id) ?? s?.title ?? "Terminal", id);
        if (alert) void mini.activities.trigger(alert.name, alert.data, alert.fallback).catch(() => {});
      }
      scripts.current?.finished(id);
      runTime.current?.ended(id);
      noteSteps.current?.finished(id);
      metaRefresh();
      saveLayout();
    },
    onBell: (id) => { if (id !== activeRef.current || !lookingRef.current) setBells((b) => new Set(b).add(id)); },
    onFileLink: (l, cwd, id) => openFileLink(l, cwd || sessionsRef.current.find((s) => s.id === id)?.cwd || ""),
    onDropped: (d, id) => { void dropInto(d, id); },
    // Living seams (labs; seams.ts): a paste that reached the shell is reported by kind, with a token when it can be taken back out.
    onPasted: (text, id) => {
      const now = seamNowOf(id);
      const token = now ? seamLandings.current.land(id, text, now, Boolean(tabOf(tabsRef.current, id)?.broadcast)) : null;
      reportPaste(text, token);
    },
  }), []);

  /** Labs: Commands in this session, Errors you can open, Open what just started and the others that read a command (commandLabs.tsx). */
  const commandLabs = useRef<CommandLabs | null>(null);
  const teamShare = useRef<TeamShareApp | null>(null);
  /** See what changed, after a coding agent's turn (agentChangesBar.tsx). */
  const agentChanges = useRef<AgentChanges | null>(null);
  /** Labs: Project set-ups (setupsLab.tsx). */
  const setups = useRef<Setups | null>(null);
  /** Labs: Run a project's scripts (scriptsLab.tsx). */
  const scripts = useRef<ScriptsLab | null>(null);
  /** Labs, with the desk: Mini's sidebar hears which project each session is of (desk/sessions.ts), and a project's new terminals get its variables (desk/vars.ts). */
  const [saidSessions] = useState(() => new SessionsSaid());
  const runningIds = () => (restored.current ? new Set([...sessionsRef.current.filter((s) => !s.ended).map((s) => s.id), ...[...live.current].flatMap(([id, s]) => (s.ended ? [] : [id]))]) : null);
  const [projectVars] = useState(() => new ProjectVars({
    live: (id) => live.current.get(id), project: (id) => desk.known(tabOf(tabsRef.current, id)?.project), say: () => saidSessions.say(desk, tabsRef.current, runningIds()),
  }));
  /** Labs, with the desk: one command in several projects (desk/useEverywhere.tsx). */
  const everywhere = useRef<Everywhere | null>(null);
  /** Labs: Run again when you save (repeatLab.tsx). */
  const repeat = useRef<RepeatLab | null>(null);
  /** The address a running command serves at, or the port it could not have (servers.tsx). */
  const servers = useRef<Servers | null>(null);
  /** Labs: Say what you want done, and What went wrong (sayit/). */
  const sayIt = useRef<SayIt | null>(null);
  /** Labs: Time left, and a time to run it later (runtime/). */
  const runTime = useRef<RunTime | null>(null);
  const openAsks = useRef<TerminalAsks | null>(null);
  /** Labs: Work through a note's commands (steps/). */
  const noteSteps = useRef<NoteSteps | null>(null);
  /** Labs: A card for the last command (runcard/). */
  const runCard = useRef<RunCardApp | null>(null);
  const sessionNote = useRef<SessionNote | null>(null);
  /** Goes up when a list sends commands to the snippet form, so an open one starts again with them; nothing else restarts it. */
  const snipForm = useRef(0);

  // ---- Living seams (labs; seams.ts, CONTRACT § 5). A paste from another pane is kept here with a token the shell gets in its
  // place; only the person's press of Undo or Take the change in the seam's ledger sends `seam.undo` or `seam.update`, which
  // erase (and swap) it with Backspace in that shell only, while it is in front here and nothing was typed into it since.
  const seamLandings = useRef(createTermLandings());
  const seamNowOf = (id: string): ShellNow | null => {
    const s = live.current.get(id);
    if (!s || endedRef.current.has(id)) return null;
    return { front: activeRef.current === id && lookingRef.current, ...s.seamNow() };
  };
  useEffect(() => {
    const deps: TermSeamDeps = {
      landings: seamLandings.current,
      now: (id) => seamNowOf(id),
      keys: (id, data) => live.current.get(id)?.seamKeys(data) ?? false,
      paste: (id, text) => live.current.get(id)?.seamPaste(text) ?? false,
    };
    const offUndo = mini.handle(SEAM_UNDO, (input: unknown) => termSeamUndo(deps, input));
    const offUpdate = mini.handle(SEAM_UPDATE, (input: unknown) => termSeamUpdate(deps, input));
    // A copy or drag out of here names the session in front, so "Go to where it came from" brings that shell back.
    const offPlace = placeSeams(() => activeRef.current);
    return () => { offUndo(); offUpdate(); offPlace(); };
  }, []);

  const newLive = useCallback((scheme?: string, cwd?: string): LiveSession =>
    new LiveSession(screen.current!, { dark: mini.theme === "dark", settings: settingsRef.current, os: OS, hooks: hooks(), ...(scheme ? { scheme } : {}), ...(cwd ? { cwd } : {}) }), [hooks]);
  /** A socket to a host session. `after` is the stream position this view's screen has reached, so the host sends only what followed. */
  const link = (id: string, after?: number | null) => new PtyLink(mini.wsUrl(`/api/v1/ws/pty/${encodeURIComponent(id)}`, after != null ? { after } : undefined));
  /** Sessions this view closed. The host forgets them, but a list fetched before the close can still name one: never bring it back. */
  const closedIds = useRef(new Set<string>());
  /** The newest `refresh` asked, and the newest whose answer was applied. */
  const refreshAsked = useRef(0);
  const refreshApplied = useRef(0);
  const agentEvents = useRef(new Map<string, { asked: number; agent: AgentInfo | null }>());
  /** A lost socket is reopened to the same id; the host's session list tells "gone" from "host unreachable". */
  const recover = (id: string) => ({ open: () => link(id, live.current.get(id)?.resumeAt), exists: async () => (await mini.pty.list()).some((p) => String(p.id) === id) });

  /** Attach (or reattach) to a host session: the host replays its scrollback on connect. */
  const attach = useCallback((id: string) => {
    if (closedIds.current.has(id)) return undefined;
    if (live.current.has(id) || !screen.current) return live.current.get(id);
    // A pane not yet connected stays as it is while the shells are taken; it connects once access comes back.
    if (ptyTaken()) return undefined;
    const s = newLive(schemes.current[id], sessionsRef.current.find((x) => x.id === id)?.cwd);
    s.bind(id, link(id), recover(id));
    live.current.set(id, s);
    return s;
  }, [newLive]);

  /** Show the active tab's panes where its layout puts them; hide every other session. */
  const arrange = useCallback(() => {
    const t = tabsRef.current.find((x) => x.key === activeTabRef.current);
    const where = t ? rects(onScreen(t)) : new Map();
    const focus = t?.focus ?? null;
    const keep = keepKeys.current, take = keep === null;
    keepKeys.current = null;
    if (activeRef.current !== focus) {
      setHistOpen(null); setSnipOpen(null);
      pasteScope.current++;
      cancelPaste();
      findSeq.current++;
      const prior = activeRef.current, { open: hadFind, query, caseSensitive, regex } = findRef.current;
      if (prior && query && live.current.has(prior)) lastFinds.current.set(prior, { query, caseSensitive, regex });
      else if (prior) lastFinds.current.delete(prior);
      const lastFind = focus ? lastFinds.current.get(focus) : undefined;
      if (hadFind || query || lastFind) {
        findRef.current = { ...FIND_CLOSED, ...lastFind };
        setFind(findRef.current);
        if (prior && hadFind) live.current.get(prior)?.clearFind();
      }
    }
    activeRef.current = focus;
    setActiveId(focus);
    // Not before the first session list: restored tabs can name sessions that ended or were closed while this view was away
    // (by another view, or a host restart), and the first refresh drops those before anything connects (boot arranges again then).
    if (refreshApplied.current > 0) for (const id of where.keys()) if (!endedRef.current.has(id)) attach(id);
    for (const [id, s] of live.current) {
      const r = where.get(id);
      if (!r || !lookingRef.current) { s.hide(); continue; }
      s.place(r, id === focus, GAP);
      if (!s.shown) s.show(take && id === focus); else s.scheduleFit();
      if (take && id === focus) s.focus();
    }
    const now = { tab: activeTabRef.current, where };
    movePanes(laid.current, now, (id) => live.current.get(id)?.el);
    laid.current = now;
    // A tab that moved in the row lost the keyboard with the move.
    if (keep) focusTab(keep);
    if (focus) setBells((b) => { if (!b.has(focus)) return b; const n = new Set(b); n.delete(focus); return n; });
    updateSelection("");
  }, [attach, updateSelection, setHistOpen, setSnipOpen]);
  useLayoutEffect(() => { arrange(); }, [tabs, activeTab, arrange]);
  // The selected tab is always in view: scroll the strip (only the strip) to it when it changes or the strip resizes.
  useEffect(() => {
    const el = tabStripRef.current;
    if (!el) return;
    const show = () => {
      const tab = el.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      if (tab) {
        const l = tab.offsetLeft - el.offsetLeft, r = l + tab.offsetWidth;
        if (l < el.scrollLeft) el.scrollLeft = Math.max(0, l - 24);
        else if (r > el.scrollLeft + el.clientWidth) el.scrollLeft = r - el.clientWidth + 24;
      }
      edgeCue();
    };
    show();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(show);
    ro?.observe(el);
    // Tabs grow too: a longer title, a bigger text size, the names that arrive after a restart. One before the selected tab
    // pushes it out of view just the same, so all are watched, until the person scrolls the strip to look elsewhere.
    for (const t of el.querySelectorAll('[role="tab"]')) ro?.observe(t);
    const letGo = () => ro?.disconnect();
    el.addEventListener("wheel", letGo, { passive: true });
    return () => { ro?.disconnect(); el.removeEventListener("wheel", letGo); };
  }, [tabs, activeTab, edgeCue]);

  const refresh = useCallback(async (prefetched?: { asked: number; list: Promise<PtySession[]> }) => {
    // Refreshes overlap (events, the poll, actions), and their answers can arrive out of order: one asked before a session
    // went away must not be applied after one asked since, or it brings the gone session back as a tab and attaches to it.
    // While the shells are taken the host would only refuse: keep what is known and ask nothing.
    if (ptyTaken() && !prefetched) return sessionsRef.current;
    const asked = prefetched?.asked ?? ++refreshAsked.current;
    try {
      const list = await (prefetched?.list ?? mini.pty.list());
      if (asked < refreshApplied.current) return sessionsRef.current;
      refreshApplied.current = asked;
      // The host keeps a session this view hung up listed until its process has exited (so it still counts as live);
      // once it shows as ended, close it again so the host forgets it. One the host no longer lists cannot come back.
      for (const id of [...closedIds.current]) {
        const s = (list as PtySession[]).find((x) => x.id === id);
        if (!s) closedIds.current.delete(id);
        else if (s.status !== "running") void mini.pty.kill(id).catch(() => {});
      }
      // Mini started again while the view was open: its shells are over, and nobody closed them. What they printed is only on this
      // screen, so an attached one stays as a session that ended; one never looked at keeps its place, as after opening Terminal again.
      const listed = new Set((list as PtySession[]).map((s) => s.id));
      const lost = sessionsRef.current.filter((v) => !listed.has(v.id) && live.current.get(v.id)?.away).map((v): SessionView => {
        live.current.get(v.id)?.overWhileAway();
        return v.ended ? v : { ...v, ended: true, running: false, fg: undefined, agent: undefined };
      });
      const unseen = lost.length ? sessionsRef.current.filter((v) => !listed.has(v.id) && !live.current.has(v.id)).map((v) => v.id) : [];
      if (unseen.length) setEnded(new Set([...endedRef.current, ...unseen]));
      const agentsEnabled = settingsRef.current.agentDetect;
      atWork.current.listed(list as PtySession[]);
      const ordered = [...orderSessions((list as PtySession[]).filter((s) => !closedIds.current.has(s.id)), { agents: agentsEnabled })
        .map((session) => {
          const event = agentEvents.current.get(session.id);
          // An event that arrived during this request is newer than its snapshot, only for that session's agent.
          return agentsEnabled && event && event.asked >= asked ? withAgent(session, event.agent) : session;
        }), ...lost];
      const currentIds = new Set(ordered.filter((s) => !s.ended).map((s) => s.id));
      for (const [id, event] of agentEvents.current) {
        if (!currentIds.has(id) || event.asked < asked) agentEvents.current.delete(id);
      }
      setSessions((cur) => (cur && sameSessions(cur, ordered) ? cur : ordered));
      sessionsRef.current = atWork.current.name(ordered);
      const ids = ordered.map((s) => s.id);
      for (const [id, s] of live.current) if (!ids.includes(id)) { s.dispose(); live.current.delete(id); historyFeed.forget(id); lastFinds.current.delete(id); }
      let next: Tab[];
      if (!restored.current) {
        restored.current = true;
        const r = restoreTabs(tabsRef.current, ids);
        next = r.tabs;
        if (r.gone.length) setEnded(new Set(r.gone));
      } else next = desk.stay(reconcile(tabsRef.current, [...ids, ...endedRef.current]), tabsRef.current);
      if (JSON.stringify(next) !== JSON.stringify(tabsRef.current)) {
        const stillActive = next.some((t) => t.key === activeTabRef.current);
        const here = desk.shown(next), fallback = here.find((t) => panes(t.layout).some((p) => !ordered.find((s) => s.id === p)?.ended)) ?? here[0];
        setTabs(next, stillActive ? activeTabRef.current : fallback?.key ?? null);
      }
      const where = keepPlaces(places.current, ordered, next.flatMap((t) => panes(t.layout)));
      if (JSON.stringify(where) !== JSON.stringify(places.current)) {
        places.current = where;
        saveLayout();
      }
      for (const v of ordered) { const s = live.current.get(v.id); if (s && v.ended && !s.ended) s.ended = true; }
      setError(null);
      return ordered;
    } catch (e) {
      if (asked >= refreshApplied.current) {
        setError(explain(e));
        setSessions((c) => c ?? []);
      }
      return null;
    }
  }, [saveLayout, setEnded, setTabs]);

  /** The plus on Terminal's row in Mini's sidebar: `ready` once the tabs are restored, `asked` when it was pressed before that. */
  const plus = useRef({ ready: false, asked: false });

  /** The folder a session's shell is in now, as the shell last said it ("" when it never did). */
  const folderOf = useCallback((id: string): string => live.current.get(id)?.cwd || sessionsRef.current.find((s) => s.id === id)?.cwd || places.current[id]?.cwd || "", []);

  /** What a new shell where this one is starts with: its folder, its name and its profile (an SSH profile connects again). */
  const startOf = useCallback((id: string): Place => {
    const name = sessionsRef.current.find((s) => s.id === id)?.customName || places.current[id]?.name, profile = places.current[id]?.profile;
    return { cwd: folderOf(id), ...(name ? { name } : {}), ...(profile ? { profile } : {}) };
  }, [folderOf]);

  /** `beside`: start in the folder of that session, as a split does with the pane it divides. `into`: an ended pane the new session takes the place of (same tab, same spot in its splits); with `quiet` the tab and the pane in front stay in front. */
  const newSession = useCallback(async (opts: { cwd?: string; profile?: string; split?: SplitDir; name?: string; beside?: string; into?: string; quiet?: boolean; setup?: PaneStart; /** Not where the project starts its terminals: the caller was told another place. */ plain?: boolean; /** Another app or an agent asked for it: it gets what they were told, and none of the project's variables. */ asked?: boolean; /** The project its tab is of, when that is not the one the person is in. */ project?: DeskProject; /** Said in the caller's own words when it returns true. */ failed?: (e: unknown) => boolean } = {}): Promise<string | null> => {
    if (!screen.current) return null;
    if (ptyTaken()) { setHeld("start"); return null; }
    const splitFrom = opts.split ? tabsRef.current.find(t => t.key === activeTabRef.current) : undefined;
    const prof = profilesRef.current.find((p) => p.id === opts.profile) ?? DEFAULT_PROFILE;
    // A profile with a folder of its own keeps it.
    const beside = opts.beside ?? splitFrom?.focus;
    const near = !opts.cwd && !prof.cwd && beside ? folderOf(beside) : "";
    // The project the person is in: a new tab is of that one, and starts in its folder when nothing else says where.
    const project = opts.project ?? desk.here;
    const base = !opts.cwd && !near && !prof.cwd && !opts.into && !opts.setup && !opts.plain ? deskFolder(project) : "";
    const folder = opts.cwd || near || base || undefined;
    setBusy(true);
    const s = newLive(prof.scheme || undefined, folder || prof.cwd || undefined);
    opening.current.add(s);
    // As one started from Mini's sidebar has them. Not where a folder or a profile was picked, or something else goes to its prompt first.
    const own = prof === DEFAULT_PROFILE && !opts.setup && !opts.plain && !opts.asked && !opts.beside && (!opts.cwd || opts.into !== undefined);
    const vars = own && projectVars.hold(s, desk.takes(opts.into ? tabOf(tabsRef.current, opts.into) : splitFrom, project));
    try {
      // Fit immediately while visible. A parked frame may never run an animation callback.
      if (lookingRef.current && !opts.setup?.behind) {
        s.show();
        s.safeFit();
      }
      const spawn = (cwd?: string) => mini.pty.spawn(spawnArgs(prof, { cwd, cols: s.term.cols, rows: s.term.rows, name: opts.name, shellIntegration: settingsRef.current.shellIntegration, agentPatterns: patternsRef.current }));
      // A remembered folder, or the one next to it, may be gone, no longer allowed or on another computer, and the host then
      // refuses it: open in the default folder instead, so a split and "New session" on an ended pane always give a shell.
      const remembered = opts.into !== undefined && !!opts.cwd && opts.cwd === places.current[opts.into]?.cwd;
      const created = await spawn(folder).catch(async (e: unknown) => {
        if (!remembered && !near && !base && !(opts.setup?.folderGone && opts.cwd)) throw e;
        const again = await spawn();
        if (base) sayFolderGone(base);
        opts.setup?.folderGone?.();
        return again;
      });
      const id = String(created.id);
      agentChanges.current?.started(folder ?? (prof.cwd || undefined), created.cwd);
      startedIn(folder ?? (prof.cwd || undefined), created.cwd);
      if (!opening.current.has(s)) return id;
      // The pane it was for was closed while it started: nobody waits for it, and it would come back as a tab of its own.
      if (opts.into !== undefined && !tabOf(tabsRef.current, opts.into) && !ptyTaken()) {
        closedIds.current.add(id);
        s.dispose();
        void mini.pty.kill(id).catch(() => {}).then(() => refresh());
        return null;
      }
      s.bind(id, link(id), recover(id), true);
      // Taken while the shell was starting: it is the host's now and keeps running, but this pane sends nothing to it.
      if (ptyTaken()) s.hold(true);
      live.current.set(id, s);
      if (prof.scheme) schemes.current[id] = prof.scheme;
      if (prof !== DEFAULT_PROFILE) places.current = { ...places.current, [id]: { cwd: created.cwd || folder || prof.cwd, ...(opts.name ? { name: opts.name } : {}), profile: prof.id } };
      highlightsRef.current?.started(id, prof.id);
      let next = closePane(tabsRef.current, id);
      let active = activeTabRef.current;
      const cur = next.find((t) => t.key === active);
      const splitTarget = splitFrom && next.find((t) => t.key === splitFrom.key && panes(t.layout).includes(splitFrom.focus));
      const followSplit = !cur || (cur.key === splitFrom?.key && cur.focus === splitFrom.focus);
      const into = opts.into;
      const home = into ? tabOf(next, into) : undefined;
      if (opts.setup) {
        const put = opts.setup.place(next, id, active);
        next = put.tabs; active = put.active;
      } else if (into && home) {
        next = next.map((t) => (t.key === home.key ? { ...t, layout: replace(t.layout, into, id), focus: opts.quiet && t.focus !== into ? t.focus : id } : t));
        if (!opts.quiet) active = home.key;
        forgetEnded(into);
      } else if (opts.split && splitFrom && splitTarget && panes(splitTarget.layout).length < MAX_PANES) {
        next = next.map((t) => (t.key === splitTarget.key
          ? { ...t, layout: split(t.layout, splitFrom.focus, id, opts.split!), focus: followSplit ? id : t.focus, filled: false }
          : t));
        if (followSplit) active = splitTarget.key;
      } else {
        if (opts.split) mini.ui.toast(splitTarget
          ? `A tab holds at most ${MAX_PANES} panes: opened a new tab`
          : "The original pane is no longer available. Opened a new tab.");
        const t: Tab = { key: newTabKey(), name: "", layout: pane(id), focus: id };
        const beside = splitTarget ?? cur;
        const at = beside ? next.indexOf(beside) + 1 : next.length;
        next = [...next.slice(0, at), t, ...next.slice(at)];
        if (!opts.split || followSplit) active = t.key;
      }
      setTabs(desk.took(next, id, project, tabsRef.current), active);
      if (vars) projectVars.give(id);
      await refresh();
      return id;
    } catch (e) {
      if (opening.current.has(s)) {
        s.dispose();
        if (!opts.failed?.(e)) setError(explain(e));
      }
      return null;
    } finally {
      if (opening.current.delete(s)) setBusy(opening.current.size > 0);
    }
  }, [folderOf, forgetEnded, newLive, refresh, setTabs]);

  /** A new session where an ended pane is; `command`, the one that was run there last, waits at its prompt. */
  const startAgain = async (id: string, command?: string) => {
    const at = places.current[id], made = await newSession({ into: id, ...at });
    if (made && command) void projectVars.settled(made).then(() => putBack(() => live.current.get(made), command));
  };

  const focusPane = useCallback((id: string) => {
    const t = tabOf(tabsRef.current, id);
    if (!t) return;
    if (t.focus === id && activeTabRef.current === t.key) return;
    setTabs(tabsRef.current.map((x) => (x.key === t.key ? { ...x, focus: id } : x)), t.key);
  }, [setTabs]);
  /** Show this session, on the person's press: where its tab is of another project, Mini goes there with it. */
  const select = useCallback((id: string) => { focusPane(id); follow(desk, tabOf(tabsRef.current, id)); }, [focusPane]);

  /** Tabs closed since Terminal opened, newest last, and the ones whose panes are being closed together. */
  const closedTabs = useRef<ClosedTab[]>([]);
  const closingTabs = useRef(new Set<string>());
  /** The tab as it is now, with where each of its shells is. Asked before the shells stop. */
  const keepTab = (t: Tab): ClosedTab => ({
    tab: desk.signed(t), at: tabsRef.current.indexOf(t),
    places: Object.fromEntries(panes(t.layout).flatMap((id) => {
      const at = startOf(id);
      return at.cwd ? [[id, at]] : [];
    })),
  });
  // Drawn again for it: the button that brings a tab back is on the page the last one leaves.
  const [, setClosedSaid] = useState(0);
  const didClose = (c: ClosedTab) => { closedTabs.current = [...closedTabs.current, c].slice(-MAX_CLOSED); setClosedSaid((n) => n + 1); };

  /** What the sidebar's × needs of the question below, as it is now. */
  const closeFor = useRef<{ running(ids: readonly string[]): string[]; ask(id: string): void }>({ running: () => [], ask: () => {} });
  const closing = useRef(new Map<string, Promise<boolean>>());
  const close = useCallback((id: string): Promise<boolean> => {
    const pending = closing.current.get(id);
    if (pending) return pending;
    if (closedIds.current.has(id)) return Promise.resolve(true);
    const completed = Promise.resolve().then(async () => {
      const home = tabOf(tabsRef.current, id);
      const kept = home && home.layout.kind === "pane" && !closingTabs.current.has(home.key) ? keepTab(home) : null;
      if (endedRef.current.has(id)) forgetEnded(id); // an ended pane has no host session to kill: only the pane goes
      else if (ptyTaken()) { setHeld("close"); return false; } // the shell can't be hung up, so its pane and scrollback stay
      else {
        // One that ended while Mini was away, or that another Terminal closed, is gone from the host already.
        const over = live.current.get(id);
        if (!(over?.away && over.ended)) try { await mini.pty.kill(id); } catch (e) { if ((e as { code?: unknown } | null)?.code !== "not_found") { setError(explain(e)); return false; } }
        closedIds.current.add(id);
      }
      live.current.get(id)?.dispose(); live.current.delete(id); historyFeed.forget(id); lastFinds.current.delete(id);
      delete schemes.current[id];
      const tabsBefore = tabsRef.current;
      const at = tabsBefore.findIndex((t) => panes(t.layout).includes(id));
      const next = desk.stay(closePane(tabsBefore, id), tabsBefore);
      const gone = at >= 0 && !next.some((t) => t.key === tabsBefore[at]!.key);
      if (gone && kept) didClose(kept);
      setTabs(next, gone && tabsBefore[at]!.key === activeTabRef.current ? desk.after(tabsBefore, next, activeTabRef.current) : undefined);
      await refresh();
      return true;
    }).finally(() => { closing.current.delete(id); });
    closing.current.set(id, completed);
    return completed;
  }, [forgetEnded, refresh, setTabs]);

  const closeTab = async (key: string) => {
    const t = tabsRef.current.find((x) => x.key === key);
    if (!t) return;
    const kept = keepTab(t);
    closingTabs.current.add(key);
    try { for (const id of panes(t.layout)) await close(id); } finally { closingTabs.current.delete(key); }
    if (!tabsRef.current.some((x) => x.key === key)) didClose(kept);
  };
  /** A command that still runs would stop with its shell, and nothing brings that back: asked first. */
  const [closeAsk, setCloseAsk] = useState<{ what: "tab" | "pane"; names: string[]; go: () => void } | null>(null);
  /** The programs that run in these shells now, by name where Mini knows it. What the shell itself reported is newer than the host's list. */
  const stillRunning = (ids: readonly string[]): string[] => ids.flatMap((id) => {
    const v = sessionsRef.current.find((s) => s.id === id), own = cmdRunsRef.current[id];
    if (!v || v.ended || live.current.get(id)?.ended || !(own ? own.took === undefined : v.running || v.fg)) return [];
    return [v.agent?.label ?? v.fg ?? ""];
  });
  /** Does `go`, or asks first while something runs in one of `ids`. True when it asked. */
  const askToClose = (what: "tab" | "pane", ids: readonly string[], go: () => void): boolean => {
    const names = ptyTaken() ? [] : stillRunning(ids);
    if (names.length) setCloseAsk({ what, names, go }); else go();
    return names.length > 0;
  };
  const askCloseTab = (key: string, go: () => void = () => void closeTab(key)) => {
    const t = tabsRef.current.find((x) => x.key === key);
    if (t) askToClose("tab", panes(t.layout), go);
  };
  const askClosePane = (id: string) => {
    const t = tabOf(tabsRef.current, id);
    askToClose(t && panes(t.layout).length > 1 ? "pane" : "tab", [id], () => void close(id));
  };
  closeFor.current = { running: stillRunning, ask: askClosePane };
  /** The tab closed last, in a project the last of its own. */
  const lastClosed = () => closedTabs.current.filter((c) => !desk.here || c.tab.project === desk.here.id).at(-1);
  /** The tab closed last comes back where it stood, with new shells in the folders its panes were in. */
  const reopenClosed = async () => {
    if (ptyTaken()) { setHeld("start"); return; }
    const last = lastClosed();
    if (!last) { mini.ui.toast("No closed tab to bring back"); return; }
    closedTabs.current = closedTabs.current.filter((c) => c !== last);
    const back = reopenTab(last);
    const ids = panes(back.tab.layout);
    places.current = { ...places.current, ...back.places };
    setEnded(new Set([...endedRef.current, ...ids]));
    const at = Math.max(0, Math.min(last.at, tabsRef.current.length));
    setTabs([...tabsRef.current.slice(0, at), back.tab, ...tabsRef.current.slice(at)], back.tab.key);
    await startEnded(ids);
  };
  /** A new shell in each of these ended panes, where its own was. One that can't start stays, and says how to start it; one that was closed meanwhile holds up none of the others. */
  const startEnded = async (ids: readonly string[]) => {
    for (const id of ids) {
      if (endedRef.current.has(id) && !(await newSession({ into: id, quiet: true, ...places.current[id] })) && endedRef.current.has(id)) return;
    }
  };
  const endedHere = shownIds.filter((id) => ended.has(id));
  /** Close these sessions, wherever they are. How many tabs went with them, which can come back. */
  const closeAll = async (ids: readonly string[]) => {
    const was = tabsRef.current.map((t) => t.key);
    for (const id of ids) await close(id);
    return Math.min(MAX_CLOSED, was.filter((k) => !tabsRef.current.some((t) => t.key === k)).length);
  };
  const restarting = useRef(new Map<string, Promise<void>>());
  /** A new shell where this one was, in its folder and by its name. It is closed first, so its pane waits as a stopped one until the new shell is there. */
  const restart = (id: string): Promise<void> => {
    // Pressed twice before the host has answered: it is one new shell.
    const work = restarting.current.get(id) ?? restartNow(id).finally(() => { restarting.current.delete(id); });
    restarting.current.set(id, work);
    return work;
  };
  const restartNow = async (id: string) => {
    if (ptyTaken()) { setHeld("start"); return; }
    if (!endedRef.current.has(id)) {
      const at = startOf(id);
      // A shell that ended by itself may be gone from the host's list already: there is nothing left to stop.
      try { await mini.pty.kill(id); } catch (e) { if (!live.current.get(id)?.ended) { setError(explain(e)); return; } }
      closedIds.current.add(id);
      live.current.get(id)?.dispose(); live.current.delete(id); historyFeed.forget(id);
      places.current = { ...places.current, [id]: at };
      setEnded(new Set([...endedRef.current, id]));
    }
    await startEnded([id]);
  };
  /** A name for a pane whose shell is gone: the host has nothing to name, so it waits here for the shell that starts there. */
  const nameStopped = (id: string, name: string): boolean => {
    const at = places.current[id];
    if (!at || !endedRef.current.has(id)) return false;
    const { name: _was, ...kept } = at;
    places.current = { ...places.current, [id]: { ...kept, ...(name ? { name } : {}) } };
    return true;
  };
  const renameSession = async (id: string, name: string) => {
    if (ptyTaken()) { setHeld("rename"); return; }
    try { await mini.pty.rename(id, name || null); } catch (e) { mini.ui.toastError(explain(e)); }
    const t = tabOf(tabsRef.current, id);
    if (t?.name && t.layout.kind === "pane") setTabs(tabsRef.current.map((x) => (x.key === t.key ? { ...x, name: "" } : x)));
    await refresh();
  };
  /** Close every tab but one. One where a command still runs stays, and the line says so: nothing is asked for each of them. */
  const closeOthers = async (key: string) => {
    const others = desk.shown(tabsRef.current).filter((t) => t.key !== key), stay = others.filter((t) => stillRunning(panes(t.layout)).length > 0);
    setTabs(tabsRef.current, key);
    for (const t of others) if (!stay.includes(t)) await closeTab(t.key);
    if (stay.length) mini.ui.toast(stay.length === 1 ? `A command is running in ${tabLabel(stay[0] as Tab)}, so it stays open` : `Commands are running in ${stay.length} tabs, so they stay open`);
  };
  const closeEnded = async () => { for (const id of endedHere) await close(id); };
  const closedName = () => {
    const c = lastClosed();
    const p = c?.places[c.tab.focus];
    return c && (c.tab.name || p?.name || (p ? basename(p.cwd) : "") || "shell");
  };

  const askAgent = useCallback(() => {
    const id = activeRef.current;
    const s = id ? live.current.get(id) : undefined;
    const text = s?.term.getSelection() ?? "";
    // Nothing selected: the question is about the last command.
    if (!text.trim()) { if (!last.ask(id)) mini.ui.toast("Select some terminal output first"); return; }
    const view = sessionsRef.current.find((x) => x.id === id);
    // The same rules as "Send to…" and the question about the last command: a password that was selected along does not go.
    const said = coverText(text, s && aroundSelection(s.term));
    sendToAgent(explainIntent(said.text, view?.title ?? "terminal", view?.cwd, view?.lastExit, said.covered));
  }, []);
  function sendToAgent(intent: Parameters<typeof mini.intents.send>[0]) {
    void mini.intents.send(intent).then((r) => { if (!r.ok && r.status === "error" && r.error) mini.ui.toastError(r.error.message); }).catch((e) => mini.ui.toastError(explain(e)));
  }

  /** Run the last command again, and Ask the Agent about it (lastActions.ts). */
  const last = useRef(lastActions({
    activeId: () => activeRef.current,
    session: (id) => live.current.get(id),
    view: (id) => { const v = sessionsRef.current.find((x) => x.id === id); return v && { title: v.title, agent: !!v.agent, cwd: v.cwd }; },
    held: () => { if (ptyTaken()) setHeld("run"); return ptyTaken(); },
    showTerminal: (id) => { if (chatPanesRef.current.has(id)) setChatRef.current(id, false); },
    same, send: sendToAgent, toast: (text) => mini.ui.toast(text), toastError: (text) => mini.ui.toastError(text),
  })).current;
  const runAgain = async (id = activeRef.current) => { const why = await last.again(id); if (why && !ptyTaken()) mini.ui.toast(why); };

  const openLink = (uri: string, beside = false) => {
    void mini.intents.send({ intent: "open.url", data: linkData(uri, activeRef.current, sessionsRef.current), ...(beside ? { beside } : {}) })
      .then((r) => { if (!r.ok && r.status === "error" && r.error) mini.ui.toastError(r.error.message); }).catch(() => {});
  };

  const openFileLink = (l: FileLink, cwd: string) => {
    const path = resolvePath(l.path, cwd);
    // A place in a file means text, whatever its name says (Makefile, an extension nobody knows).
    const page = l.line ? { line: l.line, ...(l.col ? { column: l.col } : {}) } : undefined;
    const mime = page || /(?:^|[\\/])[^\\/.]+$/.test(path) ? { mime: "text/plain" } : {};
    void (async () => mini.intents.send((l.line && await placeElsewhere(l, path, cwd, ((p) => mini.fs.stat(p)) as FolderStat)) || { intent: "open.file", data: { path, ...mime, ...(page ? { page } : {}) } }))()
      .then((r) => { if (!r.ok && r.status === "error" && r.error) mini.ui.toastError(r.error.message); })
      .catch((e) => mini.ui.toastError(explain(e)));
  };

  // ---- find in output (xterm search addon, lazy-loaded on Cmd+F)
  const activeLive = () => (activeRef.current ? live.current.get(activeRef.current) : undefined);
  /** Copy what the focused session's last finished command printed (between its OSC 133 C and D marks). */
  const copyLastOutput = async () => {
    const text = activeLive()?.lastOutput() ?? null;
    if (text === null) { mini.ui.toast("The last command printed nothing that is still on screen"); return; }
    const n = lineCount(text);
    if (await copyToClipboard(text)) mini.ui.toast(`Copied ${n} ${n === 1 ? "line" : "lines"}`);
    else mini.ui.toastError("Could not copy");
    activeLive()?.focus();
  };
  /** The same with the command that printed it, as one Markdown code block (copyBlock.ts). */
  const copyLastBoth = async () => {
    const s = activeLive(), e = s?.last.entry, out = s && e ? s.last.output(e) : null;
    if (!e || e.running || e.command === null || !out) { mini.ui.toast("The last command printed nothing that is still on screen"); s?.focus(); return; }
    const { text, said } = commandAndOutput(e.command, out);
    if (await copyToClipboard(text)) mini.ui.toast(said);
    else mini.ui.toastError("Could not copy");
    activeLive()?.focus();
  };
  /** "Send to…": the selection, else what the last finished command printed, to an app the person picks (sendTo.ts). */
  const sendOutput = async () => {
    const s = activeLive(), session = activeRef.current;
    if (!s || !session) return;
    const picked = s.term.getSelection(), view = sessionsRef.current.find((x) => x.id === session);
    const req = outputRequest(picked.trim() ? { text: picked, around: aroundSelection(s.term), view, session } : { text: s.lastOutput() ?? "", view, session, exit: view?.lastExit });
    if (!req) { mini.ui.toast("The last command printed nothing that is still on screen"); s.focus(); return; }
    await sendTo(mini, req, () => activeLive()?.focus());
  };
  const copyFolder = async (id: string) => {
    if (await copyToClipboard(folderOf(id))) mini.ui.toast("Copied the folder's path");
    else mini.ui.toastError("Could not copy");
  };
  const runFind = (f: FindState, dir: 1 | -1 = 1, incremental = false) => {
    const s = activeLive();
    if (!s) return;
    const seq = ++findSeq.current;
    if (!f.query) { s.clearFind(); setFind((x) => ({ ...x, index: -1, count: 0 })); return; }
    void s.find(f.query, { caseSensitive: f.caseSensitive, regex: f.regex }, dir, incremental).then((hit) => {
      if (seq === findSeq.current && !hit) setFind((x) => (x.open ? { ...x, index: -1, count: 0 } : x));
    });
  };
  const openFind = () => {
    const cur = activeLive();
    cur?.preloadFind();
    const sel = cur?.term.getSelection() ?? "";
    setFind((f) => {
      const q = sel && !sel.includes("\n") && sel.length < 200 ? sel : f.query;
      const next = { ...f, open: true, query: q };
      // Closing Find cleared its marks and its count, so the search it kept is run again.
      if (q && (q !== f.query || !f.open)) {
        const pane = activeRef.current, opening = findSeq.current;
        setTimeout(() => {
          if (pane === activeRef.current && opening === findSeq.current && findRef.current.open && findRef.current.query === q) runFind(next, sel ? 1 : -1, true); // what is selected is itself the match
        }, 0);
      }
      return next;
    });
    setFindTick((n) => n + 1);
    setHistOpen(null); setSnipOpen(null);
  };
  const stepFind = (dir: 1 | -1) => {
    if (!findRef.current.open) { openFind(); return; }
    runFind(findRef.current, dir);
  };
  const closeFind = () => {
    findSeq.current++;
    findRef.current = { ...findRef.current, open: false, index: -1, count: 0 };
    setFind(findRef.current);
    activeLive()?.clearFind();
    activeLive()?.focus();
  };
  const changeFind = (patch: Partial<FindState>) => {
    const next = { ...findRef.current, ...patch };
    findRef.current = next;
    setFind(next);
    if ("query" in patch) runFind(next, -1, true); else runFind(next);
  };

  // ---- command history (Ctrl+Alt+R) and snippets: insert a line
  const focusedPaneNow = () => tabsRef.current.find(tab => tab.key === activeTabRef.current)?.focus;
  const capturePickerTarget = () => {
    const pane = activeRef.current;
    return pane && pane === focusedPaneNow() ? { pane, target: activeLive(), epoch: pasteScope.current } : null;
  };
  const currentPickerTarget = (review: PickerTarget) => {
    if (review.pane !== focusedPaneNow() || review.pane !== activeRef.current || review.target !== activeLive()
      || review.epoch !== pasteScope.current || !lookingRef.current || endedRef.current.has(review.pane)) return;
    return review.target;
  };
  const openHistory = () => {
    const target = capturePickerTarget();
    if (!target) return;
    if (findRef.current.open) { activeLive()?.clearFind(); setFind((f) => ({ ...f, open: false, index: -1, count: 0 })); }
    setSnipOpen(null);
    setHistOpen(target);
  };
  const closeHistory = () => { setHistOpen(null); activeLive()?.focus(); };
  const pickHistory = (review: PickerTarget, command: string) => {
    const s = historyTarget.current === review ? currentPickerTarget(review) : undefined;
    if (!s) return;
    setHistOpen(null);
    s.insert(command);
  };
  const openPast = async (review: PickerTarget, command: string, ran: Ran) => {
    if (historyTarget.current !== review || !currentPickerTarget(review)) return;
    setHistOpen(null);
    if (!(await openWhereItRan(command, ran, { desk, start: newSession, live: (id) => live.current.get(id), show: select }))) activeLive()?.focus();
  };
  const openSnippets = (draft?: string) => {
    const target = capturePickerTarget();
    if (!target) return;
    setHistOpen(null);
    setSnipOpen({ ...target, draft });
  };
  const pickSnippet = (review: SnippetReview, text: string, run: boolean) => {
    const s = snippetReview.current === review ? currentPickerTarget(review) : undefined;
    if (!s) return;
    setSnipOpen(null);
    // A snippet that runs goes in as typed input. One to read first goes in like a paste: several lines wait at the prompt together, and
    // where the shell would run each as it comes, the person is asked as before any such paste.
    const lines = text.replace(/[\r\n]+$/, "");
    if (!run && !lines.includes("\n")) s.insert(lines); else if (!run) void s.pasteText(lines).then(() => s.focus()); else { s.type(snippetInput(sanitizePaste(text), run, s.term.modes.bracketedPasteMode)); s.focus(); }
  };
  const pickTeamSnippet = async (review: SnippetReview, text: string) =>
    snippetReview.current === review && !!currentPickerTarget(review) && team.put(text, () => setSnipOpen(null));
  const retryProfiles = async () => {
    if (retryingProfiles.current) return;
    retryingProfiles.current = true;
    setProfilesState("loading");
    try {
      const raw = await mini.kv.get<unknown>(PROFILES_KEY);
      setProfiles(readProfiles(raw));
      setProfilesState("ready");
    } catch {
      setProfilesState("unavailable");
    } finally { retryingProfiles.current = false; }
  };
  const saveProfiles = async (list: Profile[]) => {
    const stored = await mini.kv.get<unknown>(PROFILES_KEY);
    // Another Terminal on screen may have added one since this one read them.
    const next = withUnread(mergeRows(list, profiles, readProfiles(stored)), stored, (row) => readProfile(row) !== null, "Your profiles");
    try {
      await mini.kv.set(PROFILES_KEY, next);
    } catch (error) {
      const saved = await mini.kv.get<unknown>(PROFILES_KEY).catch(() => undefined);
      // Storage may reorder object keys; the profile list and argument order must still match exactly.
      const ordered = (value: unknown) => JSON.stringify(value, (_key, node) =>
        node && typeof node === "object" && !Array.isArray(node)
          ? Object.fromEntries(Object.keys(node).sort().map(key => [key, node[key]]))
          : node);
      if (!Array.isArray(saved) || saved.length !== next.length || ordered(saved) !== ordered(next)) throw error;
    }
    setProfiles(readProfiles(next));
  };

  // ---- font zoom (persisted as the fontSize setting)
  const saveFont = useRef(debounce(() => { void mini.updateSettings({ fontSize: settingsRef.current.fontSize }).catch(() => {}); }, 400, 1500)).current;
  const zoom = (step: 1 | -1 | 0) => {
    const size = zoomFont(settingsRef.current.fontSize, step);
    if (size === settingsRef.current.fontSize) return;
    settingsRef.current = { ...settingsRef.current, fontSize: size };
    live.current.forEach((x) => { x.apply(settingsRef.current); });
    saveFont();
  };

  // ---- tabs and panes
  const activeTabObj = () => tabsRef.current.find((t) => t.key === activeTabRef.current);
  const stepTab = (d: 1 | -1) => {
    const list = desk.shown(tabsRef.current);
    const i = list.findIndex((t) => t.key === activeTabRef.current);
    if (list.length > 1) setTabs(tabsRef.current, list[(i + d + list.length) % list.length]!.key);
  };
  const toggleBroadcast = (key = activeTabRef.current) => {
    const t = tabsRef.current.find((x) => x.key === key);
    if (!t) return;
    if (panes(t.layout).length < 2 && !t.broadcast) { mini.ui.toast("Split this tab first: broadcast types into every pane of a tab"); return; }
    setTabs(tabsRef.current.map((x) => (x.key === t.key ? { ...x, broadcast: !x.broadcast } : x)));
    mini.ui.toast(t.broadcast ? "Broadcast off" : `Typing goes to all ${panes(t.layout).length} panes of this tab`);
  };
  const exportSession = async (id = activeRef.current) => {
    const s = id ? live.current.get(id) : undefined;
    const v = sessionsRef.current.find((x) => x.id === id);
    if (!s || !id || !lookingRef.current) return;
    const epoch = pasteScope.current;
    const current = () => lookingRef.current && pasteScope.current === epoch && live.current.get(id) === s;
    const now = new Date();
    let text = s.fullText();
    // The host keeps scrollback too (for a session this view attached late, it has more than xterm replayed).
    if (!text.trim()) {
      try { text = (await mini.pty.snapshot(id)).text; }
      catch {
        if (current()) mini.ui.toastError("Could not read terminal output. Try exporting again.");
        return;
      }
    }
    if (!current()) return;
    const name = exportName(v?.title ?? "session", now);
    const body = exportText(v?.title ?? "session", s.cwd || v?.cwd || "", text, now);
    if (download(name, body)) mini.ui.toast(`Saved ${name}`);
    else {
      const copied = await copyToClipboard(body);
      if (current()) copied ? mini.ui.toast("Downloads are blocked here: copied the output instead") : mini.ui.toastError("Could not export the output");
    }
  };
  const commitRename = async (key: string, value: string, keyboard: boolean) => {
    if (renameDraft.current?.key !== key) return;
    const from = renameFrom.current.trim();
    setRenaming(null);
    const t = tabsRef.current.find((x) => x.key === key);
    if (!t) return;
    if (keyboard) { if (activeTabRef.current === key) activeLive()?.focus(); else focusTab(key); }
    const name = value.trim().slice(0, 80);
    if (name === from) return;
    const ids = panes(t.layout);
    if (ids.length === 1) {
      // One pane: the name belongs to the session, so the host keeps it (and the sidebar shows it) after Terminal closes.
      let own = "";
      if (!nameStopped(ids[0]!, name)) {
        if (ptyTaken()) { setHeld("rename"); return; }
        try { await mini.pty.rename(ids[0]!, name || null); }
        // The host let go of a shell that ended: its tab keeps the name.
        catch (e) { if ((e as { code?: unknown } | null)?.code !== "not_found") { mini.ui.toastError(explain(e)); return; } own = name; }
      }
      setTabs(tabsRef.current.map((x) => (x.key === t.key ? { ...x, name: own } : x)));
      void refresh();
    } else setTabs(tabsRef.current.map((x) => (x.key === t.key ? { ...x, name } : x)));
  };
  /** A key on a tab itself (not on its close button or its name field). */
  const onTabKey = (e: KeyboardEvent, t: Tab, i: number) => {
    if (e.target !== e.currentTarget || e.isComposing) return;
    const list = desk.shown(tabsRef.current);
    const at = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (e.altKey && e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { keepKeys.current = t.key; setTabs(moveShown(tabsRef.current, list, i, Math.max(0, i + (e.key === "ArrowLeft" ? -1 : 1)))); }
    else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) setTabMenu({ x: at.left, y: at.bottom + 4, key: t.key });
    else if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    else if (e.key === "Enter" || e.key === " ") { if (t.key === activeTabRef.current) activeLive()?.focus(); else setTabs(tabsRef.current, t.key); }
    else if (e.key === "F2") setRenaming({ key: t.key, value: ownName(t) });
    else if (e.key === "Delete") askCloseTab(t.key, () => void closeTabByKey(t.key, i));
    else {
      const to = tabStep(e.key, i, list.length);
      if (to === null) return;
      focusTab(list[to]?.key);
    }
    e.preventDefault();
  };
  /** Closing from the row keeps the keyboard in it: on the tab that took the place, or New tab once there is none. */
  const closeTabByKey = async (key: string, i: number) => {
    keepKeys.current = "";
    await closeTab(key);
    keepKeys.current = null;
    requestAnimationFrame(() => {
      const list = desk.shown(tabsRef.current);
      if (list.length) focusTab(list[Math.min(i, list.length - 1)]?.key);
      else tabStripRef.current?.parentElement?.querySelector<HTMLElement>(":scope > .ib")?.focus();
    });
  };
  // A prompt's own title ("ana@laptop: ~/work/site") is cut in a tab before the part that tells it apart, so the tab names the folder
  // as the row in Mini's sidebar does. The whole title is in the tooltip.
  /** "with “Server” ": the profile a new session here starts with, when it is not the default one. */
  const profileNameOf = (id: string) => { const p = places.current[id]?.profile, own = p && profiles.find((x) => x.id === p); return own ? `with the profile “${own.name}” ` : ""; };
  /** A tab whose shell stopped with Mini still says what it was: its own name, else the folder a new session opens in. */
  const nameOfEnded = (id: string) => { const p = places.current[id]; return endedName(p, p?.cwd ? basename(p.cwd) : "", runs.current[id]); };
  const tabTitle = (t: Tab) => t.name || sessionsRef.current.find((s) => s.id === t.focus)?.title || nameOfEnded(t.focus);
  /** The session a tab is named after: the pane with the keyboard, unless (Labs, at work) one of the others asks the person something. */
  const leadOf = (t: Tab) => { const ids = panes(t.layout), of = (id: string) => sessionsRef.current.find((s) => s.id === id); return (ids.length > 1 ? ids.map(of).find((v) => v?.work?.state === "waiting") : undefined) ?? of(t.focus); };
  const tabLabel = (t: Tab) => { const v = t.name ? undefined : leadOf(t); return v ? rowName(v) : t.name || nameOfEnded(t.focus); };

  /** What the name field starts with: a name that says what runs now is not one to keep, so only the person's own is there. */
  const ownName = (t: Tab) => (work.on ? t.name || (t.layout.kind === "pane" && sessionsRef.current.find((s) => s.id === t.focus)?.customName) || "" : tabLabel(t));

  /** The pane with the keyboard fills its tab, or every pane shows again. */
  const fillPane = (key = activeTabRef.current) =>
    setTabs(tabsRef.current.map((x) => (x.key === key && x.layout.kind === "split" ? { ...x, filled: !x.filled } : x)), key ?? undefined);

  function shortcut(sc: Shortcut) {
    const t = activeTabObj();
    switch (sc) {
      case "find": openFind(); break;
      case "findNext": stepFind(1); break;
      case "findPrev": stepFind(-1); break;
      case "clear": activeLive()?.clear(); break;
      case "zoomIn": zoom(1); break;
      case "zoomOut": zoom(-1); break;
      case "zoomReset": zoom(0); break;
      case "askAgent": askAgent(); break;
      case "chatView": if (activeRef.current) setChat(activeRef.current, !chatPanesRef.current.has(activeRef.current)); break;
      case "history": openHistory(); break;
      case "copy": void activeLive()?.copy(); break;
      case "newTab": void newSession(); break;
      case "splitRight": void newSession({ split: "row" }); break;
      case "splitDown": void newSession({ split: "col" }); break;
      case "fillPane": fillPane(); break;
      case "reopenTab": void reopenClosed(); break;
      case "closePane": if (activeRef.current) askClosePane(activeRef.current); break;
      case "nextPane": case "prevPane": if (t) focusPane(cycle(t.layout, t.focus, sc === "nextPane" ? 1 : -1)); break;
      case "focusLeft": case "focusRight": case "focusUp": case "focusDown": {
        const dir = ({ focusLeft: "left", focusRight: "right", focusUp: "up", focusDown: "down" } as const)[sc];
        const n = t ? neighbor(t.layout, t.focus, dir) : null;
        if (n) focusPane(n);
        break;
      }
      case "nextTab": stepTab(1); break;
      case "prevTab": stepTab(-1); break;
      case "prevPrompt": case "nextPrompt": {
        const s = activeLive();
        if (s && !s.integrated) mini.ui.toast(promptJumpHint(settingsRef.current.shellIntegration));
        else s?.jumpPrompt(sc === "nextPrompt" ? 1 : -1);
        break;
      }
      case "broadcast": toggleBroadcast(); break;
      case "export": void exportSession(); break;
      case "snippets": openSnippets(); break;
      case "leave": focusTab(activeTabRef.current); break;
      case "commands": commandLabs.current?.toggleCommands(); break;
      case "scripts": scripts.current?.show(); break;
      case "runAgain": void runAgain(); break;
      case "sayIt": sayIt.current?.toggle(); break;
      case "overview": atWork.current.toggle(); break;
      default:
        if (sc.startsWith("tab")) { const k = desk.shown(tabsRef.current)[Number(sc.slice(3)) - 1]; if (k) setTabs(tabsRef.current, k.key); }
        break;
    }
  }

  // ---- split dividers (rAF-throttled direct DOM positioning during drag; commit tabs once on pointerup)
  const startDrag = (d: Divider) => (e: PointerEvent) => {
    const el = screen.current;
    const t = activeTabObj();
    if (!el || !t) return;
    e.preventDefault();
    const box = el.getBoundingClientRect();
    const key = t.key;
    const focus = t.focus;
    const startLayout = t.layout;
    const was = panes(startLayout).join("\n");
    let latestLayout = startLayout;
    let raf = 0;
    const applyDom = () => {
      raf = 0;
      const now = activeTabObj();
      if (now?.key !== key || panes(now.layout).join("\n") !== was) return;
      const where = rects(latestLayout);
      for (const [id, r] of where) {
        live.current.get(id)?.place(r, id === focus, GAP);
        live.current.get(id)?.scheduleFit();
        const endedEl = el.querySelector<HTMLElement>(`[data-ended-pane="${id}"]`);
        if (endedEl) {
          endedEl.style.left = `calc(${r.x * 100}% + ${r.x > 0 ? GAP : 0}px)`;
          endedEl.style.top = `calc(${r.y * 100}% + ${r.y > 0 ? GAP : 0}px)`;
          endedEl.style.width = `calc(${r.w * 100}% - ${r.x > 0 ? GAP : 0}px)`;
          endedEl.style.height = `calc(${r.h * 100}% - ${r.y > 0 ? GAP : 0}px)`;
        }
      }
      for (const dv of dividers(latestLayout)) {
        const divEl = el.querySelector<HTMLElement>(`[data-divider-path="${dv.path}"]`);
        if (!divEl) continue;
        divEl.setAttribute("aria-valuenow", String(Math.round(dv.ratio * 100)));
        if (dv.dir === "row") {
          divEl.style.left = `calc(${dv.at * 100}% - 2px)`;
          divEl.style.top = `${dv.span.y * 100}%`;
          divEl.style.height = `${dv.span.h * 100}%`;
        } else {
          divEl.style.top = `calc(${dv.at * 100}% - 2px)`;
          divEl.style.left = `${dv.span.x * 100}%`;
          divEl.style.width = `${dv.span.w * 100}%`;
        }
      }
    };
    const move = (ev: PointerEvent) => {
      const g = d.dir === "row" ? (ev.clientX - box.left) / box.width : (ev.clientY - box.top) / box.height;
      const ratio = d.dir === "row" ? (g - d.span.x) / d.span.w : (g - d.span.y) / d.span.h;
      latestLayout = setRatio(startLayout, d.path, ratio);
      if (!raf) raf = requestAnimationFrame(applyDom);
    };
    const up = () => {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (latestLayout !== startLayout) {
        // A pane opened or closed meanwhile: that stays, and the drag moved a divider of a split that is no more.
        setTabs(tabsRef.current.map((x) => (x.key === key && panes(x.layout).join("\n") === was ? { ...x, layout: latestLayout } : x)));
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  // Kin (round ninety-three, src/kinStarted.ts): the row in another app each running session was started from, by session id.
  // Round ninety-six: kept in step with the Terminal's other views. `pendingStarted` holds the links this view noted that
  // storage does not say yet, `learnedStarted` how many session lists this view had asked when it learned each link, and
  // every write goes through `updateStarted`, one at a time, changing only the sessions it names.
  const [started, setStartedState] = useState<Readonly<Record<string, StartedBy>>>({});
  const startedRef = useRef(started);
  const startedRead = useRef(false);
  const [startedReady, setStartedReady] = useState(false);
  const pendingStarted = useRef(new Map<string, StartedBy>());
  const learnedStarted = useRef(new Map<string, number>());
  const startedWrites = useRef<Promise<unknown>>(Promise.resolve());
  /** Reads (and writes) are numbered as they are asked; one answered after a newer one was shown is not shown. */
  const startedAsks = useRef(0);
  const startedShown = useRef(0);
  const showStarted = useCallback((next: Readonly<Record<string, StartedBy>>) => {
    if (sameStarted(next, startedRef.current)) return;
    startedRef.current = next;
    setStartedState(next);
  }, []);
  /** What storage keeps, with the links this view noted that it does not say yet; each newly learned link is marked `asked`. */
  const adoptStarted = useCallback((kept: Readonly<Record<string, StartedBy>>, asked: number, ask: number) => {
    if (ask < startedShown.current) return;
    startedShown.current = ask;
    for (const sid of Object.keys(kept)) if (!learnedStarted.current.has(sid)) learnedStarted.current.set(sid, asked);
    let next = kept;
    for (const [sid, by] of pendingStarted.current) next = withStarted(next, sid, by);
    showStarted(next);
  }, [showStarted]);
  const writeStarted = useCallback((change: (kept: Readonly<Record<string, StartedBy>>) => Readonly<Record<string, StartedBy>>, done?: (ok: boolean) => void) => {
    const run = startedWrites.current.then(async () => {
      const asked = refreshAsked.current, ask = ++startedAsks.current;
      const kept = await updateStarted(mini.kv, change);
      done?.(kept !== undefined);
      if (kept) adoptStarted(kept, asked, ask);
    });
    startedWrites.current = run.catch(() => {});
  }, [adoptStarted]);
  const noteStarted = useCallback((sid: string, by: StartedBy) => {
    learnedStarted.current.set(sid, refreshAsked.current);
    pendingStarted.current.set(sid, by);
    showStarted(withStarted(startedRef.current, sid, by));
    writeStarted((kept) => withStarted(kept, sid, by), (ok) => { if (ok && pendingStarted.current.get(sid) === by) pendingStarted.current.delete(sid); });
  }, [showStarted, writeStarted]);
  /** Read the kept links again; `asked` is how many session lists this view had asked before the read was. */
  const readStartedNow = useCallback(async (asked: number) => {
    const ws = mini.context?.workspace, ask = ++startedAsks.current;
    try {
      const raw = typeof ws === "string" ? await mini.kv.get<unknown>(KIN_STARTED_KEY, ws) : await mini.kv.get<unknown>(KIN_STARTED_KEY);
      return { kept: readStarted(raw), asked, ask };
    } catch {
      return undefined;
    }
  }, []);
  const loadStarted = useCallback((read: { kept: Readonly<Record<string, StartedBy>>; asked: number; ask: number } | undefined) => {
    // A link noted while the kept ones were read wins over a kept one for the same session (adoptStarted).
    if (read) adoptStarted(read.kept, read.asked, read.ask);
    startedRead.current = true;
    // The first list may have come first: let it go over the links now.
    setStartedReady(true);
  }, [adoptStarted]);
  // Once the sessions are known (and the kept links read), a session that is gone takes its link with it: only one this view
  // learned before it asked for the list that leaves it out, and in storage only that session's link.
  useEffect(() => {
    if (sessions === null || !startedRead.current) return;
    // The list as of now, not as of this render: the newest list applied may have come in since (refreshApplied is a ref).
    const cur = startedRef.current;
    const next = keepStartedListed(cur, sessionsRef.current.filter((v) => !v.ended).map((v) => v.id), learnedStarted.current, refreshApplied.current);
    if (next === cur) return;
    const gone = Object.keys(cur).filter((sid) => !Object.hasOwn(next, sid));
    for (const sid of gone) { learnedStarted.current.delete(sid); pendingStarted.current.delete(sid); }
    showStarted(next);
    writeStarted((kept) => dropStarted(kept, gone));
  }, [sessions, started, startedReady, showStarted, writeStarted]);
  // Another Terminal view noted or let go of a link: read them all again, so the rows this view publishes say the same.
  useEffect(() => {
    let dead = false;
    let off: (() => void) | undefined;
    try {
      off = mini.on("storage.changed", (e) => {
        if (dead || !isStartedChange(e, mini.context?.workspace)) return;
        void readStartedNow(refreshAsked.current).then((read) => { if (read && !dead) adoptStarted(read.kept, read.asked, read.ask); });
      });
    } catch {
      // no events here: this view says what it read when it loaded, as before
    }
    return () => { dead = true; off?.(); };
  }, [adoptStarted, readStartedNow]);

  // Another Terminal on screen saved a snippet or a profile. An open profile list goes on from what it opened with; its save puts the two together.
  const rereads = useRef({ profiles: () => {}, patterns: () => {} });
  rereads.current.profiles = () => { if (!profilesOpen && profilesState === "ready") void mini.kv.get<unknown>(PROFILES_KEY).then((raw) => setProfiles(readProfiles(raw)), () => { /* as they were */ }); };
  rereads.current.patterns = () => { if (!agentsOpen && patternsState === "ready") void mini.kv.get<unknown>(AGENT_COMMANDS_KEY).then((raw) => { patternsRef.current = readPatterns(raw); setPatterns(patternsRef.current); }, () => { /* as they were */ }); };
  useEffect(() => {
    try {
      return mini.on("storage.changed", (e: unknown) => {
        const key = (e as { key?: unknown } | undefined)?.key;
        if (key === SNIPPETS_KEY) void snippetStore.read(); else if (key === PROFILES_KEY) rereads.current.profiles(); else if (key === LAYOUT_KEY) keptLayout.heard(); else if (key === AGENT_COMMANDS_KEY) rereads.current.patterns();
      });
    } catch { return undefined; }
  }, []);

  // ---- boot
  useEffect(() => {
    let dead = false, ready = false, initialized = false, initializing = false;
    const sessionParam = (params: unknown) =>
      params && typeof params === "object" && "sessionId" in params && typeof params.sessionId === "string"
        ? params.sessionId : undefined;
    let requestedSession = sessionParam(mini.view.params);
    // "Open in Terminal" from another app (openTerminal.ts).
    const asks = terminalAsks({ start: (o) => newSession({ ...o, asked: true }), live: (id) => live.current.get(id),
      session: (id) => { const v = sessionsRef.current.find((s) => s.id === id); return v && !v.ended && tabOf(tabsRef.current, id) ? { agent: !!v.agent } : null; },
      show: (id) => { if (chatPanesRef.current.has(id)) setChatRef.current(id, false); select(id); live.current.get(id)?.focus(); },
      waits: (id, ask) => same.wait(id, ask.command, ask.cwd, ask.reply, ask.session) });
    openAsks.current = asks;
    const update = async (prefetched?: Parameters<typeof refresh>[0]) => {
      if (!ready || dead) return;
      if (initialized) {
        const list = await refresh();
        if (!dead && requestedSession && list?.some((session) => session.id === requestedSession)) {
          select(requestedSession);
          requestedSession = undefined;
        }
        return;
      }
      if (initializing) return;
      initializing = true;
      try {
        const list = await refresh(prefetched);
        if (dead || !list) return;
        initialized = true;
        // The restored tabs, now that the list is known (arrange waited for it). Sessions survive a host restart only
        // when Keep terminals is on (docs/ARCHITECTURE.md): each pane whose session is gone says "Session ended" in place, so no separate notice is needed.
        arrange();
        const extra = plus.current.asked;
        plus.current = { ready: true, asked: false };
        if (await asks.settled()) return;
        if (extra && (list.length || endedRef.current.size || desk.here) && !opening.current.size && !ptyTaken()) { await newSession(); return; }
        if (requestedSession && list.some((session) => session.id === requestedSession)) {
          select(requestedSession);
          requestedSession = undefined;
          return;
        }
        // An ended pane offers its own "New session"; starting one here would open a tab in front of it. A project with no terminal says so.
        if (!desk.here && !list.length && !endedRef.current.size && !opening.current.size) {
          if (lookingRef.current && !ptyTaken()) await newSession();
          else initialized = false;
        }
      } finally { initializing = false; }
    };
    void (async () => {
      // Kin: which running sessions another app's screen started (ids only), so their rows keep saying so after a reload. Asked
      // before the first list, so that list may let go of a link whose session is gone.
      const startedNow = readStartedNow(refreshAsked.current);
      // Kick off PTY listing in parallel with critical KV reads (layout + profiles) and font loading.
      // Attach a no-op catch handler so a rejection before `refresh()` awaits it never fires unhandledrejection.
      const initialList = { asked: ++refreshAsked.current, list: mini.pty.list() as Promise<PtySession[]> };
      initialList.list.catch(() => {});
      // Defer non-critical snippets and history reads so they never block initial PTY attach.
      void snippetStore.read();
      void startedNow.then((read) => { if (!dead) loadStarted(read); });
      if (settingsRef.current.persistHistory) {
        void keptHistory.read().then(() => { if (!dead) past.linesRead(); });
      } else past.linesRead();
      const [saved, prof] = await Promise.all([
        kvAsk<{ tabs?: unknown; active?: unknown; fronts?: unknown; schemes?: Record<string, unknown>; places?: unknown; runs?: unknown }>(LAYOUT_KEY).catch(() => { layoutUnread.current = true; return undefined; }),
        mini.kv.get<unknown>(PROFILES_KEY).then((raw) => ({ ok: true as const, raw }), () => ({ ok: false as const })),
        // Fonts in parallel with KV & PTY list: xterm measures its cells when it opens, and a late font changes the grid under a running shell.
        fontsReady(fontStack(settingsRef.current.fontFamily, OS), settingsRef.current.fontSize),
      ]);
      if (dead) return;
      if (!layoutUnread.current) keptLayout.loaded(saved);
      if (saved) {
        tabsRef.current = readTabs(saved.tabs);
        activeTabRef.current = desk.load(tabsRef.current, typeof saved.active === "string" ? saved.active : null, saved.fronts);
        places.current = readPlaces(saved.places);
        runs.current = readRuns(saved.runs, settingsRef.current.persistHistory);
        for (const [id, v] of Object.entries(saved.schemes ?? {})) if (isThemeId(v)) schemes.current[id] = v;
        // Into the rendered state too: the first refresh only calls setTabs when reconciling changes something.
        setTabsState(tabsRef.current);
        setActiveTab(activeTabRef.current);
      }
      if (prof.ok) setProfiles(readProfiles(prof.raw));
      setProfilesState(prof.ok ? "ready" : "unavailable");
      void initialList.list.then((l) => { if (!dead) void tries.begin(!!saved || l.length > 0 || prof.ok && !!prof.raw); }, () => {});
      ready = true;
      await update(initialList);
    })();
    mini.actions.list({ apps: [AGENT_APP] }).then((l) => {
      if (dead) return;
      const listed = l.some((a) => a.appId === AGENT_APP);
      // This is the current action list, not an app installation or permission check.
      const checked = Array.isArray(l) && l.every((a) => typeof a?.appId === "string" && a.appId.length > 0 &&
        typeof a.id === "string" && a.id.length > 0);
      setAgentCatalogue({ listed, checked });
    }).catch(() => { if (!dead) setAgentCatalogue({ listed: null, checked: false }); });
    const offTheme = mini.on("theme", (t) => { live.current.forEach((s) => { s.setTheme(t === "dark"); }); themesRef.current?.refresh(); });
    // A theme pack arrives as tokens on the root's style (sdk `pack`), not as a theme change: follow it, then repaint.
    const followPack = () => { if (followPackGround(document.documentElement.style)) live.current.forEach((s) => { s.refreshTheme(); }); };
    followPack();
    // Mini's text size comes the same way, and the terminal's letters follow it.
    let scale = textScaleNow();
    const followText = () => { if (scale === textScaleNow()) return; scale = textScaleNow(); live.current.forEach((s) => { s.apply(settingsRef.current); }); };
    const packWatch = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => { followPack(); followText(); });
    packWatch?.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    // The host keeps its own copy of "keep terminals after quitting", since it decides at quit with this app maybe closed.
    // While the shells are taken the host's copy waits; it is sent again once access comes back.
    const syncKeep = (mode: TermSettings["keepShells"]) => { if (!ptyTaken()) void syncKeepShells(mini.pty, mode).then((r) => { if (!r.ok) mini.ui.toastError(r.error); }); };
    syncKeep(settingsRef.current.keepShells);
    const offSettings = mini.on("settings", () => {
      const next = readSettings(mini.settings);
      const prev = settingsRef.current;
      settingsRef.current = next;
      servers.current?.look();
      setReading(next.screenReader);
      themesRef.current?.refresh();
      live.current.forEach((s) => { s.apply(next); });
      commandLabs.current?.refresh();
      setups.current?.refresh();
      scripts.current?.refresh();
      repeat.current?.refresh();
      sayIt.current?.refresh();
      atWork.current.refresh();
      runTime.current?.refresh();
      noteSteps.current?.refresh();
      runCard.current?.refresh();
      sessionNote.current?.refresh();
      if (next.fontFamily !== prev.fontFamily) void fontsReady(fontStack(next.fontFamily, OS), next.fontSize).then(() => live.current.forEach((s) => { s.apply(next); }));
      if (prev.persistHistory && !next.persistHistory) { keptHistory.drop(); past.drop(); }
      insightsRef.current?.refresh(); // it too: gone from storage, or kept from now on
      if (prev.persistHistory !== next.persistHistory) saveLayout(); // with the last commands' own words, or without them
      if (!prev.persistHistory && next.persistHistory) { void keptHistory.save(); past.save(); }
      if (prev.keepShells !== next.keepShells) syncKeep(next.keepShells);
      // Recognition turned on or off: read the sessions again so agents appear or go at once.
      if (prev.agentDetect !== next.agentDetect) { agentEvents.current.clear(); void refresh(); }
    });
    // The host says at once when an agent changes state; the poll only catches up on what an older host never sends.
    const offAgent = mini.on("pty.agent", (e) => {
      if (!settingsRef.current.agentDetect) return;
      const id = String(e.id);
      // During boot the first list is still in flight. Buffer its newer events, but only that list can admit a session.
      if (restored.current && !sessionsRef.current.some((session) => session.id === id && !session.ended)) return;
      const agent = parseAgent(e.agent);
      agentEvents.current.set(id, { asked: refreshAsked.current, agent });
      const next = applyAgent(sessionsRef.current, id, agent);
      if (next === sessionsRef.current) return;
      sessionsRef.current = next;
      setSessions(next);
    });
    // With shell integration the shell says which command it finished (`pty.command`), even one completed with Tab, and
    // which it left out of its own history (`command: null`). Only this view's sessions go into this workspace's history.
    const offCommand = mini.on("pty.command", (e) => {
      const id = String(e.id);
      if (!live.current.has(id) && !sessionsRef.current.some((session) => session.id === id)) return;
      if (historyFeed.finished(id, e.command)) { past.finished(id, e); saveHistory(); insightsRef.current?.finished(id, e); }
      else insightsRef.current?.passed(id);
      everywhere.current?.heard(id, e.exitCode);
      atWork.current.finished(id, { command: e.command, exitCode: e.exitCode, cwd: e.cwd });
    });
    const offParams = mini.on("params", (params) => {
      teamShare.current?.openFrom(params);
      runTime.current?.take(params);
      noteSteps.current?.asked(params);
      requestedSession = sessionParam(params);
      if (!requestedSession) return;
      // Living seams: "Go to where it came from" names a session that may have been closed since; say so rather than wait.
      const back = seamSession(params);
      void update().then(() => {
        if (dead || !back || !initialized || requestedSession !== back) return;
        requestedSession = undefined;
        mini.ui.toast("The shell it came from has closed.");
      });
    });
    const offDpr = watchDpr(window, () => live.current.forEach((s) => { s.dprChanged(); }));
    // A view that is not on screen stops painting (and gives its GL context back); output keeps being parsed.
    let poll: ReturnType<typeof setInterval> | undefined;
    const startPoll = () => {
      // Out of sight, only sessions with an agent are worth asking about: one may need the person.
      poll ??= setInterval(() => { if (lookingRef.current) void update(); else if (sessionsRef.current.some((s) => s.agent)) void refresh(); }, 30_000);
    };
    const offVis = mini.onActive((v) => {
      if (lookingRef.current !== v) { pasteScope.current++; cancelPaste(); }
      lookingRef.current = v;
      atWork.current.seen(v);
      watchNow();
      if (v) { startPoll(); void update(); arrange(); }
      else {
        if (!sessionsRef.current.some((s) => s.agent)) { clearInterval(poll); poll = undefined; }
        live.current.forEach((s) => { s.hide(); });
        opening.current.forEach((s) => { s.hide(); });
      }
    });
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) if (e.target === rootRef.current) setWidth([480, 700].find((w) => e.contentRect.width < w) ?? 9999);
      live.current.forEach((s) => { if (s.shown) s.scheduleFit(); });
    });
    if (rootRef.current) ro.observe(rootRef.current);
    if (screen.current) ro.observe(screen.current);
    const offStart = mini.handle("terminal.start.v1", async (input: { cwd?: string; profile?: string; split?: "right" | "down"; name?: string; kinFrom?: unknown } | undefined, ctx) => {
      if (ptyTaken()) throw new Error("The Terminal can no longer run commands here. No session was started.");
      // Kin: the row of another app's own screen, or the chat of an agent run, that asked (the host stamps who), never from
      // the data alone.
      const by = starterOf(input?.kinFrom, ctx?.actor);
      const id = await newSession({ cwd: input?.cwd, profile: input?.profile, name: input?.name, asked: true, plain: !byPerson(ctx), ...(input?.split ? { split: input.split === "down" ? "col" : "row" } : {}) });
      if (!id) throw new Error(error ?? "Could not start a session");
      if (by) noteStarted(id, by);
      return { sessionId: id };
    });
    // Terminal or Chat from Mini's bar: the same switch as the one in the toolbar, for the named session or the one in front.
    const offView = mini.handle("terminal.view.v1", async (input: { view?: string; sessionId?: string } | undefined) => {
      const id = input?.sessionId ?? activeRef.current;
      if (!id || !live.current.has(id)) throw refusal("not_found", id ? `Session ${id} is not open in this view` : "No terminal session is open");
      const on = input?.view === "chat" || (input?.view !== "terminal" && !chatPanesRef.current.has(id));
      setChatRef.current(id, on);
      return { sessionId: id, view: on ? "chat" : "terminal" };
    });
    const offClear = mini.handle("terminal.clear.v1", async () => {
      const s = activeRef.current ? live.current.get(activeRef.current) : undefined;
      if (!s) throw refusal("conflict", "No terminal session is open");
      s.clear();
      return { cleared: true };
    });
    const offThemes = mini.handle("terminal.themes.open.v1", async () => { themesRef.current?.open(); return { open: true }; });
    const offOut = mini.handle("terminal.output.v1", async (input: { sessionId?: string; lines?: number } | undefined) => {
      const id = input?.sessionId ?? activeRef.current;
      const s = id ? live.current.get(id) : undefined;
      if (!id || !s) throw refusal("not_found", id ? `Session ${id} is not open in this view` : "No terminal session is open");
      return { sessionId: id, title: sessionsRef.current.find((x) => x.id === id)?.title ?? id, ...coverText(s.text(Math.min(2000, Math.max(1, input?.lines ?? 200)), true)) };
    });
    // The last command from Mini's bar. Only the person's own press: an agent has terminal.run.v1, which asks.
    const own = (ctx: Parameters<typeof byPerson>[0]) => {
      if (!byPerson(ctx)) throw refusal("forbidden", "Only the person using Mini can do this");
      if (!lookingRef.current) throw refusal("conflict", "Open Terminal first, so you can see the command");
    };
    const offAgain = mini.handle("terminal.last.run.v1", async (_input: unknown, ctx) => {
      own(ctx);
      const why = await last.again();
      if (why) throw refusal("conflict", why);
      return { ok: true };
    });
    const offAsk = mini.handle("terminal.last.ask.v1", async (_input: unknown, ctx) => {
      own(ctx);
      if (!last.ask()) throw refusal("conflict", "Run a command first, then you can ask about it");
      return { ok: true };
    });
    checks.current = checksLink({ same, session: (id) => live.current.get(id), title: (id) => sessionsRef.current.find((x) => x.id === id)?.title ?? "Terminal" });
    values.current = shownValuesLink(() => live.current);
    lastRuns.current = lastRunLink({
      sessions: () => live.current, agent: (id) => !!sessionsRef.current.find((x) => x.id === id)?.agent, asked: () => servers.current?.look(), dismiss: (id) => servers.current?.dismiss(id),
      show: (id) => { select(id); if (chatPanesRef.current.has(id)) setChatRef.current(id, false); mini.ui.openView({ view: "main", params: { sessionId: id } }); },
      remembers: () => settingsRef.current.labsAfterFail,
    });
    // "Show" on an alert about a command: back to its session, in this view or, when Terminal is not on screen, in the one the shell opens.
    const offShow = mini.handle("terminal.show.v1", async (input: { sessionId?: string } | undefined, ctx) => {
      const id = input?.sessionId ?? "";
      const open = sessionsRef.current.some((x) => x.id === id);
      if (open) (byPerson(ctx) ? select : focusPane)(id);
      if (!open && initialized) throw refusal("not_found", "That session has closed");
      if (byPerson(ctx)) mini.ui.openView({ view: "main", params: { sessionId: id } });
      return { sessionId: id };
    });
    // Copy as call (callType.ts): the shell's "Type in Terminal" types one `mini call` line at the prompt of the session with
    // the keyboard, never followed by Enter. Only the person's own press in Mini sends it, and an agent's call is refused.
    const offType = mini.handle(CALL_TYPE_COMMAND, async (input: { line?: unknown } | undefined, ctx) => {
      if (ctx?.task || (ctx?.actor && ctx.actor.kind !== "user")) return { typed: false, reason: "line" };
      const line = plainCallLine(input?.line);
      if (!line) return { typed: false, reason: "line" };
      const id = activeRef.current;
      const s = id ? live.current.get(id) : undefined;
      const view = id ? sessionsRef.current.find((x) => x.id === id) : undefined;
      const now: PaneNow = s && !s.ended ? s.callTypeNow(Boolean(view?.agent)) : { exists: Boolean(s), accepting: false, fullscreen: false, running: false, agent: false, secret: false, typed: false };
      const reason = typeRefusal(lookingRef.current, now);
      if (reason || !s) return { typed: false, reason: reason ?? "none" };
      if (!(await s.pasteText(line))) return { typed: false, reason: "closed" };
      if (id && live.current.get(id) === s) s.focus();
      return { typed: true };
    });
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const sc = shortcutFor(e, OS, false, settingsRef.current.labsCommandList, settingsRef.current.labsSayIt, settingsRef.current.labsScripts, settingsRef.current.labsAtWork);
      // All sessions lie over the terminal: a key for what is behind them waits.
      if (atWork.current.open && sc !== "overview") return;
      // In a field (a snippet, a chat message, a tab's name) this chord is not about the terminal; held down, it is not another press.
      if (sc === "runAgain" && (e.repeat || (e.target instanceof Element && e.target.closest("input, textarea, [contenteditable]")))) return;
      if (sc && sc !== "copy" && sc !== "paste") { e.preventDefault(); shortcut(sc); }
    };
    window.addEventListener("keydown", key);
    return () => {
      dead = true; asks.close(); lastRuns.current?.close(); values.current?.close(); checks.current?.close(); checks.current = null; offTheme(); packWatch?.disconnect(); offSettings(); offAgent(); offCommand(); offParams(); offDpr(); saveFont.flush(); leaving.current = true; saveLayout.flush(); saveHistory.flush(); offVis(); offStart(); offThemes(); offClear(); offView(); offOut(); offType(); offAgain(); offAsk(); offShow();
      clearInterval(poll); ro.disconnect(); window.removeEventListener("keydown", key);
      for (const session of new Set([...live.current.values(), ...opening.current])) session.dispose();
      live.current.clear();
      opening.current.clear();
    };
  }, []);

  // The person took the Terminal's shells back on Mini's map, or put them back (the shell says so only with What it can touch
  // on, to every window). The host ends no shell and keeps open sockets open (accessTaken.ts), so the Terminal stops on its
  // own: every pane closes its socket and sends nothing, and every screen with its scrollback stays. Put back, each pane
  // reconnects to its shell if the host still runs it; a new session starts only on the person's press. It never asks for access.
  useEffect(() => mini.on("access", (c: AccessWord) => {
    const prev = takenRef.current;
    const next = nextTaken(prev, c);
    setTaken(next);
    if (wentAway(prev, next, PTY_CAP)) {
      repeat.current?.stopAll();
      for (const s of live.current.values()) s.hold(true);
      return;
    }
    if (!cameBack(prev, c, PTY_CAP)) return;
    setHeld(null);
    for (const s of live.current.values()) s.hold(false);
    void syncKeepShells(mini.pty, settingsRef.current.keepShells).then((r) => { if (!r.ok) mini.ui.toastError(r.error); });
    void refresh().then(() => arrange());
  }), [arrange, refresh, setTaken]);
  const openLibrary = () => { void Promise.resolve().then(() => mini.ui.openView(libraryTarget())).catch(() => {}); };

  // Mini's sidebar lists the running sessions (shell.sidebar); clicking one shows it here, × ends it.
  const published = useRef("");
  // Every change to the sessions, or to which tab is in front, is a chance for an agent to need the person or to be seen.
  useEffect(() => { if (sessions !== null) watchNow(); }, [sessions, tabs, activeTab, watchNow]);

  useEffect(() => {
    if (sessions === null || !mini.sidebar) return;
    const entries = sidebarEntries(sessions, activeId, unseen, (id) => startedLinkOf(started, id), (id) => placeOf.get(id));
    const json = JSON.stringify(entries);
    if (json === published.current) return;
    published.current = json;
    mini.sidebar.set(entries).catch(() => { published.current = ""; });
  }, [sessions, tabs, activeId, unseen, started]);
  useEffect(() => {
    if (!mini.sidebar) return;
    const offs = [
      mini.sidebar.on("activate", ({ id }) => { if (sessionsRef.current.some((s) => s.id === id)) { select(id); return { shown: true }; } return { shown: false }; }),
      mini.sidebar.on("close", async ({ id }) => {
        if (!closeFor.current.running([id]).length || ptyTaken()) return { closed: await close(id) };
        select(id); // the question is asked where the command can be seen
        closeFor.current.ask(id);
        return { closed: false };
      }),
      // The plus on Terminal's row. A Terminal that opens for it with no shell starts one by itself: that is the one asked for.
      (mini.sidebar.on as (command: string, fn: () => unknown) => () => void)("create", async () => {
        if (!plus.current.ready) { plus.current.asked = true; return { ok: true }; }
        if (opening.current.size) return { ok: true };
        return { started: !!(await newSession()) };
      }),
    ];
    return () => offs.forEach((f) => { f(); });
  }, [select, close, newSession]);

  // The running clock ticks once a second, and only while the focused session runs a command.
  const ticking = !!activeId && !!cmdRuns[activeId] && cmdRuns[activeId].took === undefined && !sessions?.find((s) => s.id === activeId)?.ended;
  useEffect(() => {
    if (!ticking) return;
    setClock(Date.now());
    const t = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(t);
  }, [ticking, activeId]);

  const active = sessions?.find((s) => s.id === activeId);
  const tab = tabs.find((t) => t.key === activeTab);
  // The bar knows the pane: a dry run of one of Terminal's actions, drawn while the person arrows onto it in the command bar.
  const dryRun = useBarDryRun(() => ({
    sessions: sessions === null ? null : sessionsRef.current, tabs: tabsRef.current, activeTab: activeTabRef.current, activeId: activeRef.current, profiles: profilesRef.current, home: desk.here?.folder,
    linesOf: (id) => textLines((live.current.get(id)?.term as { buffer?: { active?: Parameters<typeof textLines>[0] } } | undefined)?.buffer?.active),
  }));
  // The bar knows the pane: the bar's form takes this pane's session for "Type into a terminal session" and "Read terminal output".
  useBarFill(() => ({ sessions: sessions === null ? null : sessionsRef.current, activeId: activeRef.current }));
  useEffect(() => { try { mini.ui?.setTitle?.(active?.title || "Terminal", "Terminal"); } catch { /* the title is a nicety */ } }, [active?.title]);
  useEffect(() => { if (activeId) requestAnimationFrame(() => live.current.forEach((s) => { if (s.shown) s.safeFit(); })); }, [compact, activeId]);

  const openSelectedCall = () => {
    setMenu(null);
    const o = selCall;
    if (!o) return;
    if (!openInBar(o)) { mini.ui.toastError("Mini could not open the bar. Copy the line and paste it there."); return; }
    const note = openedNote(o);
    if (note) mini.ui.toast(note);
  };
  const doCopy = async () => { setMenu(null); const t = selectionRef.current || (activeId ? live.current.get(activeId)?.term.getSelection() : "") || ""; if (t) (await copyToClipboard(t)) ? mini.ui.toast("Copied") : mini.ui.toastError("Could not copy"); };
  const doPaste = async () => {
    setMenu(null);
    const target = activeLive();
    if (!target) return;
    if (!target.ended && ptyTaken()) { setHeld("paste"); return; }
    const epoch = pasteScope.current;
    const samePane = () => pasteScope.current === epoch && target === activeLive();
    try { await target.pasteFromClipboard(); }
    catch { if (samePane()) mini.ui.toast(`Press ${OS === "mac" ? "⌘V" : OS === "win" ? "Ctrl+V" : "Ctrl+Shift+V"} to paste`); }
    if (samePane()) target.focus();
  };
  // ---- Labs: Drop files to paste paths. The pane dropped on takes the keyboard, then the quoted paths go in through the normal
  // paste path (bracketed paste, the multi-line question), never followed by Enter.
  const dropInto = async (d: Dropped, id: string) => {
    if (!lookingRef.current || endedRef.current.has(id)) return;
    focusPane(id);
    arrange();
    const s = live.current.get(id);
    if (!s) return;
    const plan = dropPlan(d, shellKind(sessionsRef.current.find((x) => x.id === id)?.shell, OS));
    if (!plan.text) { if (plan.note) mini.ui.toast(plan.note); return; }
    if (!s.ended && ptyTaken()) { setHeld("paste"); return; }
    if (!s.accepting) { mini.ui.toast(s.ended ? "This shell has ended: nothing was pasted" : "Not connected to this shell: nothing was pasted"); return; }
    const epoch = pasteScope.current;
    const pasted = await s.pasteText(plan.text);
    if (live.current.get(id) !== s) return;
    // A completed paste can report what happened without taking the keyboard back from a later pane visit.
    if (lookingRef.current && activeRef.current === id && pasteScope.current === epoch) s.focus();
    if (pasted && plan.note) mini.ui.toast(plan.note);
  };

  const finishPaste = (review: PasteAsk, approved: boolean) => {
    if (pendingPaste.current !== review) return;
    const current = review.valid();
    pendingPaste.current = null;
    setPasteAsk(null);
    if (current && approved && neverAsk) void mini.updateSettings({ pasteGuard: false }).catch(() => {});
    review.done(current && approved);
    if (current) activeLive()?.focus();
  };
  const sk = (sc: Shortcut) => shortcutLabel(sc, OS);

  // One banner at a time: while the shells are taken it says so, and the host's refusals behind it are not shown.
  const takenBanner = ptyTakenBanner(taken, (sessions ?? []).filter((s) => !s.ended).length, held);
  const noStart = busy || !!takenBanner;
  // Labs: a header on each pane of a split, inside the pane (atwork/parts.tsx).
  useLayoutEffect(() => {
    const ids = work.on && tab?.layout.kind === "split" ? panes(onScreen(tab)) : [];
    const heads = ids.flatMap((id) => { const l = live.current.get(id), view = sessions?.find((s) => s.id === id); const at = placeOf.get(id); return l && view && !ended.has(id) ? [{ id, el: l.el, view, nth: at?.name === view.title ? at.dup : 0, focused: tab?.focus === id, filled: !!tab && isFilled(tab) }] : []; });
    const moved = work.heads(heads, {
      noStart, keys: { split: sk("splitRight"), fill: sk("fillPane"), close: sk("closePane") },
      split: (id) => { focusPane(id); void newSession({ split: "row" }); }, fill: (id) => { focusPane(id); fillPane(); }, close: (id) => askClosePane(id),
    });
    if (moved) live.current.forEach((s) => { if (s.shown) s.scheduleFit(); });
  });

  const empty = sessions !== null && sessions.length === 0;
  // The button that starts a shell is off while it starts, which takes the keyboard from it: back on it when no shell came. And once
  // the last session is closed there is no terminal to go to: on to the way to a new one.
  const startedFrom = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const now = document.activeElement, was = startedFrom.current;
    if (busy) { startedFrom.current = now instanceof HTMLElement && now.closest(".overlay") ? now : was; return; }
    startedFrom.current = null;
    if (!document.hasFocus() || (now && now !== document.body)) return;
    if (was?.isConnected) was.focus(); else if (empty) screen.current?.querySelector<HTMLElement>(".overlay button:not([disabled])")?.focus();
  }, [busy, empty]);
  // Nothing runs in a shell that is over. `exit` is a command that never says it ended, and its clock would go on for good.
  const seen = activeId && !active?.ended ? cmdRuns[activeId] : undefined, from = active?.cmdFrom, to = active?.cmdTo;
  const run = useMemo(() => seen && withTimes(seen, { ...(from ? { cmdFrom: from } : {}), ...(to ? { cmdTo: to } : {}) }), [seen, from, to]);
  // A command that ends says so, for the session in front only, and never for one that had ended before it came to the front.
  const [cmdSaid, setCmdSaid] = useState("");
  const running = useRef<{ id: string; since: number } | null>(null);
  useEffect(() => {
    const was = running.current;
    running.current = activeId && run && run.took === undefined ? { id: activeId, since: run.since } : null;
    if (running.current) setCmdSaid("");
    else if (was && run && was.id === activeId && was.since === run.since) setCmdSaid(commandSaid(run));
  }, [activeId, run]);
  const pill = run ? cmdPill(run, Math.max(clock, run.since)) : null;
  // Labs, What to do after a command fails: its line says "Failed" at the foot of the pane, so the bar does not say it again.
  const saidInLine = pill?.kind === "danger" && !!activeId && !chatPanes.has(activeId) && !!live.current.get(activeId)?.failureInLine;
  const showTerminal = (id: string) => { if (chatPanesRef.current.has(id)) setChat(id, false); };
  const broadcasting = () => !!(activeRef.current && tabOf(tabsRef.current, activeRef.current)?.broadcast);
  const team = useTeamShare({
    session: activeLive, activeId, over: compact, shellIntegration: () => settingsRef.current.shellIntegration, broadcasting, showTerminal, opening: () => { commandLabs.current?.hide(); noteSteps.current?.hide(); },
  });
  teamShare.current = team;
  const serving = useServers({
    activeId, live: (id) => live.current.get(id), agent: (id) => !!sessionsRef.current.find((s) => s.id === id)?.agent, short: compact, open: (url) => openLink(url, true), select,
    wants: () => settingsRef.current.labsAfterFail || !!lastRuns.current?.asks, tell: (id, said) => lastRuns.current?.server(id, said),
  });
  servers.current = serving;
  const lists = useCommandLabs({
    activeId, session: activeLive, settings: () => settingsRef.current, over: compact, snippets, openSnippet: (draft) => { snipForm.current++; openSnippets(draft); }, openFile: openFileLink, openLink,
    showTerminal, broadcasting, share: team.canShare ? team.shareEntry : undefined, opening: () => { team.hide(); noteSteps.current?.hide(); }, offered: serving.offers,
    saveNote: settingsRef.current.labsSessionNote ? (ns) => sessionNote.current?.these(ns) : undefined,
  });
  commandLabs.current = lists;
  const setupsLab = useSetups({
    settings: () => settingsRef.current, tabs: () => desk.shown(tabsRef.current), sessions: () => sessionsRef.current, places: () => places.current, live: (id) => live.current.get(id),
    start: (setup) => newSession({ cwd: setup.cwd, name: setup.name, setup }), focus: () => activeLive()?.focus(),
  });
  setups.current = setupsLab;
  const scriptsLab = useScripts({
    settings: () => settingsRef.current, os: OS, activeId, others: !!histOpen || !!snipOpen || find.open,
    view: (id) => sessionsRef.current.find((s) => s.id === id), folder: folderOf, live: (id) => live.current.get(id), all: () => live.current.values(),
    start: (o) => newSession(o), held: () => { if (ptyTaken()) setHeld("run"); return ptyTaken(); }, library: openLibrary,
    showTerminal: (id) => { if (chatPanesRef.current.has(id)) setChat(id, false); }, alone: () => { setHistOpen(null); setSnipOpen(null); if (findRef.current.open) closeFind(); },
  });
  scripts.current = scriptsLab;
  const inProjects = useEverywhere({
    desk, os: OS, settings: () => settingsRef.current, activeId, sessions: sessions ?? NO_SESSIONS, others: find.open || !!histOpen || !!snipOpen || scriptsLab.open,
    live: (id) => live.current.get(id), tab: (id) => tabOf(tabsRef.current, id), show: (id) => { if (chatPanesRef.current.has(id)) setChat(id, false); select(id); live.current.get(id)?.focus(); }, typed: (line, id) => noteTyped(line, id, !!live.current.get(id)?.integrated),
    start: (o) => newSession({ ...o, setup: { behind: true, place: (all, id, active) => { keepKeys.current = ""; return { tabs: [...all, { key: newTabKey(), name: "", layout: pane(id), focus: id }], active }; } } }),
    close: async (id) => {
      const key = tabOf(tabsRef.current, id)?.key ?? "";
      closingTabs.current.add(key);
      keepKeys.current = "";
      try { await close(id); } finally { closingTabs.current.delete(key); keepKeys.current = null; }
    },
    held: () => { if (ptyTaken()) setHeld("run"); return ptyTaken(); }, focus: () => activeLive()?.focus(),
    alone: () => { setHistOpen(null); setSnipOpen(null); if (findRef.current.open) closeFind(); scripts.current?.leave(); },
  });
  everywhere.current = inProjects;
  const repeats = useRepeat({
    settings: () => settingsRef.current, os: OS, activeId, sessions: sessions ?? NO_SESSIONS, live: (id) => live.current.get(id), last, looking: () => lookingRef.current, taken: ptyTaken,
  });
  repeat.current = repeats;
  const changes = useAgentChanges({ sessions: sessions ?? NO_SESSIONS, activeId });
  agentChanges.current = changes;
  const say = useSayIt({
    os: OS, settings: () => settingsRef.current, activeId, run, short: compact, aside: find.open || !!histOpen || !!snipOpen || scriptsLab.open || inProjects.open, history: () => history.list(), snippets, focusPane,
    session: (id) => live.current.get(id), view: (id) => sessionsRef.current.find((s) => s.id === id), rect: (id) => (tab && !chatPanes.has(id) ? rects(tab.layout).get(id) : undefined),
    showTerminal: (id) => { if (chatPanesRef.current.has(id)) setChat(id, false); },
    closeOthers: () => { if (findRef.current.open) closeFind(); setHistOpen(null); setSnipOpen(null); scripts.current?.leave(); everywhere.current?.leave(); },
  });
  sayIt.current = say;
  const projectTabs = useDesk({
    desk, tabs, sessions: sessions ?? NO_SESSIONS, label: (t) => [tabLabel(t), numbers.get(t.key) || ""].join(" ").trim(), loaded: () => restored.current || tabsRef.current.length > 0, pick: select, strip: tabStripRef, side: sideListRef,
    front: activeTab, folder: folderOf, past, said: saidSessions, running: runningIds,
    turn: () => {
      const to = desk.turn(tabsRef.current, activeTabRef.current);
      if (to !== activeTabRef.current && !deskTakesKeys()) keepKeys.current = "";
      setTabs(tabsRef.current, to);
    },
    move: (key, project) => {
      const was = tabsRef.current, next = was.map((t) => (t.key === key ? { ...t, project } : t));
      setTabs(next, key === activeTabRef.current && !desk.shown(next).some((t) => t.key === key) ? desk.after(was, next, key) : undefined);
    },
  });
  const timing = useRunTime({
    settings: () => settingsRef.current, activeId, live: (id) => live.current.get(id), view: (id) => sessionsRef.current.find((s) => s.id === id), folder: folderOf,
    open: (ask) => openAsks.current?.add(ask), focus: () => activeLive()?.focus(),
  });
  runTime.current = timing;
  const steps = useNoteSteps({
    settings: () => settingsRef.current, activeId, over: compact, live: (id) => live.current.get(id), folder: folderOf, broadcasting, showTerminal,
    view: (id) => { const v = sessionsRef.current.find((s) => s.id === id); return v && { agent: !!v.agent, fg: !!v.fg }; }, start: (cwd) => newSession(cwd ? { cwd } : {}),
    held: () => { if (ptyTaken()) setHeld("run"); return ptyTaken(); }, ask: agent === false ? undefined : (id) => { last.ask(id); }, opening: () => { team.hide(); commandLabs.current?.hide(); },
  });
  noteSteps.current = steps;
  const showLast = () => showStart(activeLive());
  const noteLab = useSessionNote({ settings: () => settingsRef.current, session: activeLive });
  sessionNote.current = noteLab;
  const about = useRunCard({
    settings: () => settingsRef.current, activeId, run, now: clock, session: (id) => live.current.get(id), again: (id) => { void runAgain(id); }, ask: (id) => { last.ask(id); },
    showStart: () => { if (activeId) showTerminal(activeId); showLast(); },
  });
  runCard.current = about;
  const timed = run && !run.readBack ? timing.pill(run, Math.max(clock, run.since), compact) : null, pillTip = pill && `${pill.tip}. ${timed ? `${timed.tip}. ` : ""}${about.on ? "See more about it" : "Show where it started"}`;
  // Broadcast is a warning, so its mark stays. On a phone's width the open tab needs the room of these, and they wait in More.
  const folded = !!tab?.broadcast && (width <= 480 || mini.view.slot === "dock");
  const actions = (
    <>
      {projectTabs.folder}
      {repeats.pill(pill, showLast) ?? serving.pill(pill, showLast) ?? (pill && !saidInLine && (
        <button type="button" class="cmdpill" title={`${pillTip}.`} aria-label={pillTip ?? undefined}
          {...(about.on ? { "aria-haspopup": "dialog" as const, "aria-expanded": about.open } : {})} onClick={(e) => { if (!about.press(e.currentTarget)) showLast(); }}>
          <Pill kind={pill.kind} dot={pill.kind === "progress"}>{timed?.face ?? (folded ? pill.text.split(" · ")[0] : pill.text)}</Pill>
        </button>
      ))}
      {serving.buttons}
      {say.button}
      {lists.button}
      {!folded && team.button}
      {steps.button}
      {tab?.broadcast && <span class="bcast" title="Typing goes to every pane of this tab">Broadcast</span>}
      {copyCall && selCall && <IconButton icon="term" label="Open in Mini's bar" title="Nothing runs until you confirm there" onClick={openSelectedCall} />}
      {/* Terminal or Chat: offered once a coding agent runs in this pane, and kept while Chat is showing. */}
      {activeId && (active?.agent || chatPanes.has(activeId)) && (
        <span class="viewswitch" role="group" aria-label="View" data-view-switch>
          {(["terminal", "chat"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={(v === "chat") === chatPanes.has(activeId)} title={`Show this session as ${v === "chat" ? "a chat" : "a terminal"} (${sk("chatView")})`} onClick={() => setChat(activeId, v === "chat")}>{v === "chat" ? "Chat" : "Terminal"}</button>
          ))}
        </span>
      )}
      {changes.button}
      {!folded && activeId && !chatPanes.has(activeId) && <IconButton icon="search" label={`Find in this session (${sk("find")})`} onClick={openFind} />}
      {/* ⋯ is the last control: splits, history, snippets, export and the settings dialogs live behind it. */}
      <IconButton icon="more" label="More" haspopup="menu" expanded={!!moreMenu}
        onClick={(e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMoreMenu({ x: Math.max(8, r.right - menuWidth()), y: r.bottom + 4 }); }} />
    </>
  );

  // Tabs with the same name get their place in the row after it ("shell 2"), so 19 restored shells are told apart.
  const labelSeen = new Map<string, number>();
  const labelTotal = new Map<string, number>();
  for (const t of tabs) labelTotal.set(tabLabel(t), (labelTotal.get(tabLabel(t)) ?? 0) + 1);
  const stopKey = shown.some((t) => t.key === tabStop) ? tabStop : activeTab;
  // The Sessions list says the same: a row carries its tab's number, and its place when the tab is split.
  const placeOf = new Map<string, { name: string; dup: number; pane?: number; front: boolean }>();
  /** A tab's number among those of its name, or 0. All tabs count, so it is the same in a project, outside it and in Mini's sidebar. */
  const numbers = new Map<string, number>();
  for (const t of tabs) {
    const name = tabLabel(t), nth = (labelSeen.get(name) ?? 0) + 1, dup = (labelTotal.get(name) ?? 0) > 1 ? nth : 0, ids = panes(t.layout);
    labelSeen.set(name, nth);
    numbers.set(t.key, dup);
    for (const [k, id] of ids.entries()) placeOf.set(id, { name, dup, front: t.key === activeTab && (!isFilled(t) || t.focus === id), ...(ids.length > 1 ? { pane: k + 1 } : {}) });
  }
  const tabBar = (
    <div ref={tabBarRef} class="tabs" data-mini-region="tab-bar" data-mini-region-label="Tab bar">
      {projectTabs.chip}
      <div ref={tabStripRef} class="tab-strip" role="tablist" aria-label="Terminal tabs" onScroll={edgeCue}
        onFocusOut={(e) => { if (!(e.relatedTarget instanceof Node) || !tabStripRef.current?.contains(e.relatedTarget)) setTabStop(null); }}
        onWheel={(e) => { const el = e.currentTarget as HTMLElement; if (!e.deltaX && e.deltaY && el.scrollWidth > el.clientWidth) { el.scrollLeft += e.deltaY; e.preventDefault(); } }}>
      {shown.map((t, i) => {
        const name = tabLabel(t), dup = numbers.get(t.key) ?? 0, mark = projectTabs.mark(t);
        const ids = panes(t.layout);
        const views = ids.map((id) => sessions?.find((s) => s.id === id));
        const state = views.some((v) => dotState(v) === "failed") ? "failed" : views.some((v) => dotState(v) === "busy") ? "busy" : views.every((v) => dotState(v) === "ended") ? "ended" : "idle";
        const bell = ids.some((id) => bells.has(id));
        const lead = t.name ? "" : shellPrefix(sessions?.find((s) => s.id === t.focus));
        const named = work.on ? leadOf(t) : undefined;
        const ta = tabAgent(ids.map((id, k) => ({ agent: named && named.id !== id ? null : views[k]?.agent, unseen: unseen.has(id) })));
        return (
          // The close button stands beside its tab and is drawn on it: a control inside a tab is one a screen reader never hears of.
          // biome-ignore lint/a11y/noStaticElementInteractions: only takes a drop, a middle click and a right click for the two inside, which have keys of their own
          <div key={t.key} class="tab-cell" role="presentation"
            data-drop={dropAt === i && dragTab.current !== null && dragTab.current !== i ? (i > dragTab.current ? "after" : "before") : undefined}
            onDragOver={(e) => { e.preventDefault(); if (dragTab.current !== null) setDropAt(i); }}
            onDrop={(e) => { e.preventDefault(); setDropAt(null); if (dragTab.current !== null) setTabs(moveShown(tabsRef.current, desk.shown(tabsRef.current), dragTab.current, i)); dragTab.current = null; }}
            onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); askCloseTab(t.key); } }}
            onContextMenu={(e) => { e.preventDefault(); setTabMenu({ x: e.clientX, y: e.clientY, key: t.key }); }}>
          <div role="tab" data-tab-key={t.key} tabIndex={t.key === stopKey ? 0 : -1} aria-selected={t.key === activeTab} aria-label={renaming?.key === t.key ? undefined : tabSaid({ name: dup > 0 ? `${name} ${dup}` : name, sessions: ids.length, state: work.on ? "idle" : state, agent: ta ? (ta.status === "idle" ? ta.agent.label : ta.text) : work.word(named), broadcast: !!t.broadcast, bell, repeats: repeats.repeats(ids), recording: recordingsRef.current?.on(ids), project: mark?.said })} class={`tab ${state}${bell ? " bell" : ""}${t.broadcast ? " bc" : ""}${ta ? ` agent-${ta.status}` : ""}`}
            draggable onDragStart={(e) => { dragTab.current = i; e.dataTransfer?.setData("application/x-mini-terminal-tab", t.key); if (e.dataTransfer) e.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => { dragTab.current = null; setDropAt(null); }}
            onClick={() => setTabs(tabsRef.current, t.key)}
            onFocus={(e) => { setTabStop(t.key); if (e.currentTarget.matches(":focus-visible")) e.currentTarget.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }}
            onDblClick={() => setRenaming({ key: t.key, value: ownName(t) })}
            onKeyDown={(e) => onTabKey(e, t, i)}
            title={`${tabTitle(t)}${ids.length > 1 ? ` · ${ids.length} panes` : ""}${ta ? ` · ${ta.tip}` : ""}${mark ? ` · ${mark.said}` : ""}`.replace(/^(.+) · (?=\1 )/, "")}>
            {mark?.tile}
            {ta
              ? <>
                  <span class="tagent" role="img" aria-label={ta.agent.label} title={ta.agent.label}>{ta.agent.mark}</span>
                  {ta.status !== "idle" && (
                    <span class={`tstat ${ta.status}`} role="img" aria-label={ta.text} title={ta.tip}>
                      {ta.status === "done" ? <Icon name="check" size={11} /> : ta.status === "failed" ? <Icon name="warn" size={11} /> : ta.status === "cancelled" ? <Icon name="stop" size={11} /> : null}
                    </span>
                  )}
                </>
              : work.mark(named) ?? <span class="dot" aria-hidden="true" />}
            {renaming?.key === t.key ? (
              <input class="tabname" autoFocus ref={takeFocus} onFocus={(e) => { e.currentTarget.select(); e.currentTarget.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }} value={renaming.value} aria-label="Tab name" placeholder={work.on ? name : undefined} onClick={(e) => e.stopPropagation()}
                onInput={(e) => { if (renameDraft.current?.key === t.key) setRenaming({ key: t.key, value: e.currentTarget.value }); }}
                onCompositionStart={(e) => { renameComposition.current = e.currentTarget; }}
                onCompositionEnd={() => { renameComposition.current = null; }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || renameComposition.current === e.currentTarget) return;
                  if (e.key !== "Enter" && e.key !== "Escape") return;
                  e.preventDefault();
                  if (e.repeat || renameDraft.current?.key !== t.key) return;
                  if (e.key === "Enter") void commitRename(t.key, e.currentTarget.value, true);
                  else { setRenaming(null); if (activeTabRef.current === t.key) activeLive()?.focus(); else focusTab(t.key); }
                }}
                onBlur={(e) => {
                  if (renameComposition.current === e.currentTarget) { renameComposition.current = null; return; }
                  void commitRename(t.key, e.currentTarget.value, false);
                }} />
            ) : <><span class="tlabel">{lead && <span class="tshell">{lead}</span>}{name.slice(lead.length)}</span>{dup > 0 && <span class="tdup">{dup}</span>}</>}
            {repeats.repeats(ids) && <RepeatMark />}
            {recordingsRef.current?.on(ids) && <TabRecording />}
            {ids.length > 1 && <span class="tcount" title={isFilled(t) ? `1 of ${ids.length} panes shows. ${sk("fillPane")} shows them all` : `${ids.length} sessions in this tab`}>{isFilled(t) ? `1/${ids.length}` : ids.length}</span>}
          </div>
          <button type="button" class="tclose" tabIndex={t.key === stopKey ? 0 : -1} aria-label={`Close ${tabLabel(t)}`} title="Close tab (or middle-click it, or press Delete on the tab)" onClick={(e) => { if (e.detail === 0) askCloseTab(t.key, () => void closeTabByKey(t.key, i)); else askCloseTab(t.key); }}><Icon name="x" size={11} /></button>
          </div>
        );
      })}
      </div>
      <IconButton icon="plus" label={`New tab (${sk("newTab")})`} onClick={() => void newSession()} disabled={noStart} />
      {!folded && profiles.length > 1 && <IconButton icon="down" label="New tab from a profile" onClick={(e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setNewMenu({ x: r.left, y: r.bottom + 4 }); }} disabled={busy} />}
      {projectTabs.elsewhere}
      {inProjects.word}
      {busy && !empty && <Spinner />}
      {(compact || lists.open) && work.button(sk("overview"))}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the + beside it is the button for it */}
      <span class="tab-room" onDblClick={() => { if (!noStart) void newSession(); }} />
      <span class="acts" data-mini-region="tab-bar/actions" data-mini-region-label="Tab bar actions">{actions}</span>
    </div>
  );

  // The Sessions list is one Tab stop too: the arrows, Home and End move along it, Enter opens the row.
  const rowAt = [rowStop, activeId].find((id) => sideRows.some((s) => s.id === id)) ?? sideRows[0]?.id;
  const onRowKey = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
    const rows = [...(sideListRef.current?.querySelectorAll<HTMLElement>(".srow") ?? [])].filter((r) => !r.closest("[data-exit]"));
    const to = listStep(e.key, rows.indexOf(e.target as HTMLElement), rows.length);
    if (to === null) return;
    e.preventDefault();
    rows[to]?.focus();
  };

  const menuTab = tabMenu ? shown.find((t) => t.key === tabMenu.key) : undefined;
  const broadcastable = !!tab && (panes(tab.layout).length > 1 || tab.broadcast);
  // One primary New session among the ended cards: the focused pane's if it ended, else the first ended pane.
  const leadEnded = tab ? (ended.has(tab.focus) ? tab.focus : panes(tab.layout).find((id) => ended.has(id))) : undefined;

  // Send to… is there only while a menu is open over something to send.
  const themes = useThemes({
    settings: () => settingsRef.current, repaint: () => live.current.forEach((s) => { s.refreshTheme(); }), focus: () => activeLive()?.focus(),
    // Its own words, in names of colours: a value that looks like a secret is covered here as it is in every other picture.
    yourLines: () => {
      const s = activeLive();
      if (!s) return null;
      const p = pictureOf(s.term, NAMED), lines = maskedText(p.lines.join("\n")).split("\n");
      return yourSample({ ...p, lines, inks: lines.map((l, i) => (l === p.lines[i] ? p.inks?.[i] ?? [] : [])) });
    },
    save: (file, text) => {
      if (download(file, text)) { mini.ui.toast(`Saved ${file}`); return; }
      void copyToClipboard(text).then((ok) => (ok ? mini.ui.toast("Downloads are blocked here: copied the theme instead") : mini.ui.toastError("Could not save the theme")));
    },
  });
  themesRef.current = themes;
  const insights = useInsights({
    settings: () => settingsRef.current, snippets, focus: () => activeLive()?.focus(), saveSnippet: (command) => { snipForm.current++; openSnippets(command); },
    copy: (command) => copyToClipboard(command).then((ok) => (ok ? mini.ui.toast("Copied the command") : mini.ui.toastError("Could not copy"))),
    target: () => {
      const pane = activeRef.current, s = activeLive();
      if (!pane || !s || endedRef.current.has(pane)) return null;
      return {
        name: atWork.current.titleOf(pane) ?? sessionsRef.current.find((x) => x.id === pane)?.title ?? "Terminal", busy: () => { const r = cmdRunsRef.current[pane]; return !!r && r.took === undefined; },
        put: (command) => { const same = activeRef.current === pane && live.current.get(pane) === s && !endedRef.current.has(pane); if (same) s.insert(command); return same; },
      };
    },
  });
  insightsRef.current = insights;
  const highlights = useHighlights({
    live: () => live.current, focus: () => activeLive()?.focus(), profiles,
    looking: (id) => { const t = tabsRef.current.find((x) => x.key === activeTabRef.current); return lookingRef.current && ((!!t && panes(t.layout).includes(id)) || !!everywhere.current?.watches(id)); },
    titleOf: (id) => atWork.current.titleOf(id) ?? sessionsRef.current.find((x) => x.id === id)?.title ?? "Terminal",
    yourLines: () => { const s = activeLive(), text = s?.text?.(12); return text?.trim() ? maskedText(text).split("\n") : null; },
    theme: () => activeLive()?.colours ?? xtermTheme(shownTheme(undefined, mini.theme === "dark"), mini.theme === "dark"),
    save: (file, text) => {
      if (download(file, text)) { mini.ui.toast(`Saved ${file}`); return; }
      void copyToClipboard(text).then((ok) => (ok ? mini.ui.toast("Downloads are blocked here: copied the highlights instead") : mini.ui.toastError("Could not save the highlights")));
    },
  });
  highlightsRef.current = highlights;
  const recordings = useRecordings({
    settings: () => settingsRef.current, os: OS, dark: () => mini.theme === "dark", live: (id) => live.current.get(id), active: () => activeRef.current, focus: () => activeLive()?.focus(),
    titleOf: (id) => atWork.current.titleOf(id) ?? sessionsRef.current.find((x) => x.id === id)?.title ?? "Terminal",
    save: (file, text) => { if (download(file, text)) mini.ui.toast(`Saved ${file}`); else mini.ui.toastError("Downloads are blocked here, so the recording could not be saved"); },
  });
  recordingsRef.current = recordings;
  const pictures = usePictures({ list: (id) => live.current.get(id)?.pictures?.list() ?? [], focus: () => activeLive()?.focus() });
  picturesRef.current = pictures;
  const hasPictures = !!moreMenu && !!activeLive()?.pictures?.list().length;
  const hasSelection = !!(moreMenu || menu) && !!activeLive()?.term.getSelection().trim();
  const hasLastOutput = !!activeId && cmdRuns[activeId]?.took !== undefined;
  // Only for a command whose text is known: one with a secret in it is not kept.
  const hasLastCommand = !!(moreMenu || menu) && hasLastOutput && !!activeLive()?.last.entry?.command;
  return (
    <div ref={rootRef} class={`term mini-root${work.on ? " atwork" : ""}`} style={{ gap: 0 }}>
      <main class="main">
        <h1 class="sr-only">Terminal</h1>
        {/* The screen is a picture to a screen reader until this is on. The first Tab stop, drawn only while the keyboard is on it. */}
        <button type="button" class="btn sm sr-only term-read" aria-pressed={reading} onClick={() => void mini.updateSettings({ screenReader: !reading }).catch(() => {})}>Let a screen reader read the terminal output</button>
        <div class="sr-only" role="status">{serving.said || cmdSaid}</div>
        {tabBar}
        {takenBanner
          ? (
            <Banner class="access-taken" layout="bleed" tone="warn" role="status" icon="lock" title={`${takenBanner.title}.`}
              attrs={{ "data-access-taken": "shells" }} action={<Button size="sm" onClick={openLibrary}>Open in Library</Button>}>
              {takenBanner.body}{takenBanner.held && <><br />{takenBanner.held}</>}
            </Banner>
          )
          : error && <div class="banner" data-mini-region="banner" data-mini-region-label="Error banner"><ErrorNote error={error} /></div>}
        {themes.bar}
        {/* The screen itself stays "off" for the layout editor (xterm places its panes); this frame names it for pointing. */}
        <div class="screen-area" data-mini-region="screen" data-mini-region-label="Terminal screen">
          <div class={`screen${tab?.broadcast ? " broadcasting" : ""}`} data-mini-region="off" ref={screen} onClick={(e) => !(e.target as HTMLElement).closest?.("[data-chat-view]") && activeId && !find.open && !histOpen && !snipOpen && !scriptsLab.open && live.current.get(activeId)?.focus()}>
            {tab && dividers(onScreen(tab)).map((d) => (
              <div key={d.path} data-divider-path={d.path} class={`divider ${d.dir}`} role="separator" aria-orientation={d.dir === "row" ? "vertical" : "horizontal"} aria-valuenow={Math.round(d.ratio * 100)}
                tabIndex={0} aria-label={d.dir === "row" ? "Resize the panes side by side" : "Resize the panes above and below"} title="Drag, or use the arrow keys. Enter evens the panes out."
                onKeyDown={(e) => {
                  const ratio = e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ? null : dividerKey(e.key, d.dir, d.ratio);
                  if (ratio === null) return;
                  e.preventDefault();
                  keepKeys.current = "";
                  setTabs(tabsRef.current.map((x) => (x.key === tab.key ? { ...x, layout: setRatio(x.layout, d.path, ratio) } : x)));
                }}
                style={d.dir === "row"
                  ? { left: `calc(${d.at * 100}% - 2px)`, top: `${d.span.y * 100}%`, height: `${d.span.h * 100}%` }
                  : { top: `calc(${d.at * 100}% - 2px)`, left: `${d.span.x * 100}%`, width: `${d.span.w * 100}%` }}
                onPointerDown={startDrag(d)} onDblClick={() => setTabs(tabsRef.current.map((x) => (x.key === tab.key ? { ...x, layout: equalize(x.layout) } : x)))} />
            ))}
            {/* The panes are appended to the screen by hand; this keeps the dividers before them, since Tab stops at a terminal. */}
            <span hidden />
            {find.open && activeId && <FindBar state={find} focusTick={findTick} onChange={changeFind} onStep={stepFind} onClose={closeFind} />}
            {histOpen && activeId && <HistoryPicker search={searchHistory} ended={!!active?.ended} onPick={(command) => pickHistory(histOpen, command)} onClose={closeHistory}
              past={past.view(activeId)} onOpen={(command, ran) => void openPast(histOpen, command, ran)} onEverywhere={inProjects.on ? (command) => inProjects.show(command) : undefined} onForget={(command) => { if (history.remove(command)) saveHistory(); insights.forget(command); }} cover={activeLive()?.covering ? maskedText : undefined} />}
            {snipOpen && activeId && <SnippetPicker key={snipForm.current} snippets={snippets} ended={!!active?.ended} history={history.list()} draft={snipOpen.draft} cover={activeLive()?.covering ? maskedText : undefined} onPick={(text, run) => pickSnippet(snipOpen, text, run)} onSave={(next) => snippetStore.save(next)}
              team={team.snippets && { ...team.snippets, onPick: (text) => pickTeamSnippet(snipOpen, text) }} onClose={() => { setSnipOpen(null); activeLive()?.focus(); }} />}
            {scriptsLab.picker}
            {inProjects.panel}
            {activeId && tab && lists.filter(rects(onScreen(tab)).get(activeId))}
            {say.panel}
            {tries.strip && activeId && tab && panes(tab.layout).length === 1 && !ended.has(activeId) && !active?.agent && !chatPanes.has(activeId) && !find.open && !histOpen && !snipOpen && !scriptsLab.open && tries.strip}
            {activeId && tab && active?.ended && !ended.has(activeId) && !chatPanes.has(activeId) && <EndedHere at={rects(onScreen(tab)).get(activeId)} disabled={noStart} one={panes(tab.layout).length === 1} onStart={() => void restart(activeId)} onClose={() => void close(activeId)} />}
            {sessions === null && !error && <div class="overlay"><Spinner size={16} /></div>}
            {dryRun && <BarDryRunView run={dryRun} gap={GAP} />}
            {sessions !== null && tab && [...rects(onScreen(tab))].filter(([id]) => ended.has(id)).map(([id, r]) => (
              // Placed like a live pane (live.ts `place`); the card sits on the terminal surface where the shell was.
              <section key={`ended-${id}`} class="overlay" aria-label="Session ended" data-ended-pane={id}
                style={{ zIndex: 1, inset: "auto", left: `calc(${r.x * 100}% + ${r.x > 0 ? GAP : 0}px)`, top: `calc(${r.y * 100}% + ${r.y > 0 ? GAP : 0}px)`, width: `calc(${r.w * 100}% - ${r.x > 0 ? GAP : 0}px)`, height: `calc(${r.h * 100}% - ${r.y > 0 ? GAP : 0}px)` }}>
                <EmptyPanel icon="term" level={2} title="Session ended"
                  body={<>{places.current[id]
                    ? <>This shell stopped when Mini quit or while Terminal was closed. A new session {profileNameOf(id)}opens in <span class="endcwd">{places.current[id].cwd}</span></>
                    : "This shell stopped when Mini quit or while Terminal was closed. Nothing was restarted."}
                    {runs.current[id] && <EndedRun run={runs.current[id]} />}</>}
                  actions={<>
                    <Button kind={id === leadEnded ? "primary" : undefined} icon="plus" disabled={noStart} onClick={() => void startAgain(id)}>New session</Button>
                    {runs.current[id]?.command && <Button disabled={noStart} title="Opens a new session here with that command at the prompt. It runs only when you press Enter" onClick={() => void startAgain(id, runs.current[id]?.command)}>Put it back at the prompt</Button>}
                    {id === leadEnded && endedHere.length > 1 && <Button disabled={noStart} onClick={() => void startEnded(endedHere)}>{`Start all ${endedHere.length}`}</Button>}
                    <Button disabled={busy} onClick={() => void close(id)}>Close pane</Button>
                  </>} />
              </section>
            ))}
            {sessions !== null && tab && [...rects(onScreen(tab))].filter(([id]) => chatPanes.has(id) && !ended.has(id)).map(([id, r]) => {
              const view = sessions.find((s) => s.id === id);
              return (
                <ChatView key={`chat-${id}`} agent={view?.agent ?? null} ended={!!view?.ended} busy={!!cmdRuns[id] && cmdRuns[id].took === undefined} onTerminal={() => setChat(id, false)} onFile={(f) => openFileLink({ start: 0, end: 0, path: f.path, ...(f.line ? { line: f.line } : {}), ...(f.column ? { col: f.column } : {}) }, view?.cwd || "")}
                  source={{ read: () => live.current.get(id)?.text(2000) ?? "", type: (data) => live.current.get(id)?.type(data), transcript: view?.agent?.id === "claude" ? () => readTranscript(id) : undefined }}
                  style={{ left: `calc(${r.x * 100}% + ${r.x > 0 ? GAP : 0}px)`, top: `calc(${r.y * 100}% + ${r.y > 0 ? GAP : 0}px)`, width: `calc(${r.w * 100}% - ${r.x > 0 ? GAP : 0}px)`, height: `calc(${r.h * 100}% - ${r.y > 0 ? GAP : 0}px)` }} />
              );
            })}
            {empty && busy && !error && <div class="overlay starting" role="status"><Spinner size={16} />Starting a terminal…</div>}
            {!(empty && busy && !error) && (empty || (sessions !== null && !activeId && !busy)) && !(tab && panes(tab.layout).some((id) => ended.has(id))) && (
              <div class="overlay" style={{ zIndex: 2 }}>
                <EmptyPanel icon="term" level={2} title={error ? "Terminal can't start" : projectTabs.none?.title ?? "No terminal sessions"}
                  body={error ? "No shell was started. The reason is above." : projectTabs.none ? projectTabs.none.body : "Start one in your workspace folder. It keeps running when you leave Terminal."}
                  actions={<>
                    <Button kind="primary" icon={error ? "refresh" : "plus"} disabled={noStart} onClick={() => void newSession()}>{error ? "Try again" : "New session"}</Button>
                    {!error && closedName() && <Button icon="refresh" disabled={noStart} onClick={() => void reopenClosed()}>Reopen closed tab</Button>}
                  </>} />
              </div>
            )}
          </div>
        </div>
      </main>

      {lists.panel}
      {team.panel}
      {steps.panel}
      {/* One column at a time: an open list stands where the sessions are, which the tabs still reach. With one session, in its
          tab, there is nothing to list: the terminal has the room. */}
      {!compact && !lists.open && !team.open && !steps.open && ((sessions?.length ?? 0) > 1 || !!sessions?.some((s) => !placeOf.has(s.id))) && (
        <aside class="side" aria-label="Sessions" data-mini-region="sessions" data-mini-region-label="Sessions">
          <div class="head" data-mini-region="sessions/header" data-mini-region-label="Sessions header"><span>Sessions</span>{!!sideRows.length && <span class="count"><RollingTally value={sideRows.length} /></span>}{work.on && <span class="wall">{work.button(sk("overview"))}</span>}</div>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys go between the rows inside it */}
          <div class="list" ref={sideListRef} onKeyDown={onRowKey} onFocusOut={(e) => { if (!(e.relatedTarget instanceof Node) || !sideListRef.current?.contains(e.relatedTarget)) setRowStop(null); }} data-mini-region="sessions/list" data-mini-region-label="Session list">
            {work.list(placeOf, activeId, { at: rowStop, set: setRowStop }) ?? sideRows.map((s) => {
              const at = placeOf.get(s.id);
              const sub = subline(s, !!at?.front, at?.pane, undefined, serving.at(s.id));
              return (
                <button type="button" key={s.id} class={`srow ${rowState(s)}${s.ended && s.exitCode ? " err" : ""}`} title={`${rowTip(s)} · ${sub}`} aria-current={s.id === activeId} tabIndex={s.id === rowAt ? 0 : -1} onFocus={() => setRowStop(s.id)} onClick={() => select(s.id)}>
                  <span class="dot" aria-hidden="true" />
                  <span class="t"><b><span class="sname">{rowName(s)}</span>{!!at?.dup && at.name === rowName(s) && <span class="tdup"> {at.dup}</span>}</b><span>{sub}</span></span>
                </button>
              );
            })}
            {sessions !== null && !sideRows.length && <div style={{ padding: "var(--sp-3) var(--sp-2)", fontSize: "var(--fs-sm)" }} class="muted">Sessions you start appear here.</div>}
          </div>
        </aside>
      )}

      {closeAsk && (
        <Dialog title={closeAsk.names.length > 1 ? `Stop ${closeAsk.names.length} commands and close this ${closeAsk.what}?` : `Stop ${closeAsk.names[0] ? `“${closeAsk.names[0]}”` : "the command"} and close this ${closeAsk.what}?`}
          sub={closeAsk.names.length > 1 ? "They are still running, and stop when it closes." : "It is still running, and stops when this closes."} width={400} onClose={() => { setCloseAsk(null); activeLive()?.focus(); }}
          footer={<><Button onClick={() => { setCloseAsk(null); activeLive()?.focus(); }}>Keep it open</Button><Button kind="danger" onClick={() => { const { go } = closeAsk; setCloseAsk(null); go(); }}>Stop and close</Button></>} />
      )}
      {pasteAsk && (
        <Dialog
          title={`Paste ${lineCount(pasteAsk.text)} lines?`}
          sub="This shell runs each line as soon as it arrives. Check it first."
          width={520}
          onClose={() => finishPaste(pasteAsk, false)}
          footer={(
            <>
              <Checkbox checked={neverAsk} onChange={setNeverAsk} label="Don't ask again" />
              <span style={{ flex: 1 }} />
              <Button onClick={() => finishPaste(pasteAsk, false)}>Cancel</Button>
              <Button kind="primary" onClick={() => finishPaste(pasteAsk, true)}>Paste</Button>
            </>
          )}
        >
          <PastePreview text={pasteAsk.text} />
        </Dialog>
      )}

      {keysOpen && <KeysDialog os={OS} settings={settingsRef.current} onClose={() => { setKeysOpen(false); activeLive()?.focus(); }} />}
      {profilesOpen && (profilesState === "ready"
        ? <ProfileDialog profiles={profiles} os={OS} dark={mini.theme === "dark"} onSave={saveProfiles} onClose={() => setProfilesOpen(false)} />
        : <Dialog title="Terminal profiles" width={420} onClose={() => setProfilesOpen(false)}
            footer={<><Button onClick={() => setProfilesOpen(false)}>Close</Button>
              {profilesState === "unavailable" && <Button kind="primary" onClick={() => void retryProfiles()}>Retry profiles</Button>}</>}>
            <p role="status">{profilesState === "loading" ? "Loading saved Terminal profiles…" : "Mini couldn’t read your saved Terminal profiles. Nothing was changed."}</p>
          </Dialog>)}
      {agentsOpen && (patternsState === "ready"
        ? <AgentCommandsDialog patterns={patterns} onSave={savePatterns} onClose={() => setAgentsOpen(false)} />
        : <Dialog title="Agent commands" width={420} onClose={() => setAgentsOpen(false)}
            footer={<><Button onClick={() => setAgentsOpen(false)}>Close</Button>
              {patternsState === "unavailable" && <Button kind="primary" onClick={() => setPatternsRead((n) => n + 1)}>Retry</Button>}</>}>
            <p role="status">{patternsState === "loading" ? "Loading saved agent commands…" : "Mini couldn’t read your saved agent commands. Nothing was changed."}</p>
          </Dialog>)}

      {themes.ui}
      {insights.ui}
      {highlights.ui}
      {recordings.ui}
      {pictures.ui}
      {setupsLab.dialog}
      {work.overview(placeOf, activeId)}
      {timing.dialog}
      {noteLab.dialog}
      {team.dialog}

      {newMenu && (
        <ProfileMenu x={newMenu.x} y={newMenu.y} profiles={profiles} onClose={() => setNewMenu(null)}
          open={(profile, split) => { setNewMenu(null); void newSession({ profile, split }); }}
          editorFolder={<EditorFolderRow cwd={folderOf(activeId ?? "")} disabled={noStart} open={(cwd) => { setNewMenu(null); void newSession({ cwd }); }} />}
          manage={() => { setNewMenu(null); setProfilesOpen(true); }} />
      )}

      {moreMenu && (
        <Popover x={moreMenu.x} y={moreMenu.y} width={menuWidth()} onClose={() => setMoreMenu(null)} label="More">
          {/* About ten rows at a time: past that the rarest, which the right-click menu, a key or New tab's menu also have, wait behind More…. */}
          <FoldedRows>
          {folded && activeId && !chatPanes.has(activeId) && <MenuItem icon="search" onClick={() => { setMoreMenu(null); openFind(); }} shortcut={sk("find")}>Find in this session</MenuItem>}
          {folded && team.row(() => setMoreMenu(null))}
          {folded && profiles.length > 1 && <MenuItem icon="plus" disabled={busy} onClick={() => { setNewMenu({ x: moreMenu.x, y: moreMenu.y }); setMoreMenu(null); }}>New tab from a profile</MenuItem>}
          {activeId && <>
            <MenuItem icon="split" disabled={noStart} onClick={() => { setMoreMenu(null); void newSession({ split: "row" }); }} shortcut={sk("splitRight")}>Split right</MenuItem>
            <Rare n={7}><MenuItem icon="dock" disabled={noStart} onClick={() => { setMoreMenu(null); void newSession({ split: "col" }); }} shortcut={sk("splitDown")}>Split down</MenuItem></Rare>
            <Rare n={9}><MenuItem icon={chatPanes.has(activeId) ? "term" : "chat"} onClick={() => { setMoreMenu(null); setChat(activeId, !chatPanes.has(activeId)); }} shortcut={sk("chatView")}>{chatPanes.has(activeId) ? "Show as terminal" : "Show as chat"}</MenuItem></Rare>
            <MenuItem icon="history" onClick={() => { setMoreMenu(null); openHistory(); }} shortcut="Ctrl+Alt+R">Command history…</MenuItem>
            <Rare n={18}><MenuItem icon="chart" onClick={() => { setMoreMenu(null); insights.open(); }}>Command insights…</MenuItem></Rare>
            <Rare n={20}>{recordings.rowStart(() => setMoreMenu(null))}</Rare>
            <Rare n={19}>{hasPictures && <MenuItem icon="image" onClick={() => { setMoreMenu(null); pictures.open(activeId); }}>Pictures in this session…</MenuItem>}</Rare>
            <Rare n={5}><MenuItem icon="zap" onClick={() => { setMoreMenu(null); openSnippets(); }} shortcut={sk("snippets")}>Snippets…</MenuItem></Rare>
            {scriptsLab.row(() => setMoreMenu(null))}
            {steps.row(() => setMoreMenu(null))}
            <Rare n={4}>{say.on && <MenuItem icon="agent" onClick={() => { setMoreMenu(null); say.toggle(); }} shortcut={sk("sayIt")}>Say what you want done…</MenuItem>}</Rare>
            <Rare n={6}>{lists.list && <MenuItem icon="list" onClick={() => { setMoreMenu(null); lists.toggleCommands(); }} shortcut={sk("commands")}>Commands in this session</MenuItem>}</Rare>
            <Rare n={10}>{cmdRuns[activeId]?.took !== undefined && <MenuItem icon="copy" onClick={() => { setMoreMenu(null); void copyLastOutput(); }}>Copy last command's output</MenuItem>}</Rare>
            <Rare n={13}>{hasLastCommand && <MenuItem icon="code" onClick={() => { setMoreMenu(null); void copyLastBoth(); }}>Copy last command and output</MenuItem>}</Rare>
            {cmdRuns[activeId]?.took !== undefined && <MenuItem icon="refresh" onClick={() => { setMoreMenu(null); void runAgain(); }} shortcut={sk("runAgain")}>Run the last command again</MenuItem>}
            {about.row(() => setMoreMenu(null))}
            {timing.rows(() => setMoreMenu(null))}
            {repeats.row(() => setMoreMenu(null))}
            {changes.row(() => setMoreMenu(null))}
            <Rare n={8}>{lists.canFilter && <MenuItem icon="filter" onClick={() => { setMoreMenu(null); lists.filterLast(); }}>Filter the last output…</MenuItem>}</Rare>
            <Rare n={12}><MenuItem icon="download" onClick={() => { setMoreMenu(null); void exportSession(); }} shortcut={sk("export")}>Export output…</MenuItem></Rare>
            <Rare n={9}>{(hasSelection || hasLastOutput) && <MenuItem icon="send" onClick={() => { setMoreMenu(null); void sendOutput(); }} sub={hasSelection ? "Only the output you selected" : "What the last command printed"}>{SEND_TO}</MenuItem>}</Rare>
            <Rare n={3}>{noteLab.row(() => setMoreMenu(null))}</Rare>
            {lists.cover && <CoverItem session={activeLive()} onDone={() => setMoreMenu(null)} />}
          </>}
          <Rare n={tab?.broadcast ? 0 : 3}>{broadcastable && tab && <MenuItem icon="speaker" onClick={() => { setMoreMenu(null); toggleBroadcast(tab.key); }} shortcut={sk("broadcast")}>{tab.broadcast ? "Stop broadcasting input" : "Broadcast input to all panes"}</MenuItem>}</Rare>
          <Rare n={4}>{inProjects.row(() => setMoreMenu(null))}</Rare>
          <Rare n={3}>{setupsLab.rows(() => setMoreMenu(null), noStart)}</Rare>
          {closedName() && <MenuItem icon="undo" disabled={noStart} onClick={() => { setMoreMenu(null); void reopenClosed(); }} shortcut={sk("reopenTab")} sub={closedName()}>Reopen closed tab</MenuItem>}
          {endedHere.length > 1 && <>
            <MenuItem icon="play" disabled={noStart} onClick={() => { setMoreMenu(null); void startEnded(endedHere); }}>{`Start all ${endedHere.length} stopped shells`}</MenuItem>
            <MenuItem icon="x" disabled={busy} onClick={() => { setMoreMenu(null); void closeEnded(); }}>{`Close all ${endedHere.length} stopped shells`}</MenuItem>
          </>}
          {(activeId || broadcastable || inProjects.on || closedName() || endedHere.length > 1) && <MenuSep />}
          <Rare n={profilesState === "unavailable" ? 0 : 15}><MenuItem icon="gear" onClick={() => { setMoreMenu(null); setProfilesOpen(true); }}
            sub={profilesState === "loading" ? "Loading saved Terminal profiles…" : profilesState === "unavailable" ? "Couldn’t load saved profiles. Open to retry." : undefined}>Terminal profiles…</MenuItem></Rare>
          <Rare n={19}>{recordings.rowOpen(() => setMoreMenu(null))}</Rare>
          <Rare n={17}><MenuItem icon="sunmoon" onClick={() => { setMoreMenu(null); themes.open(); }}>Themes…</MenuItem></Rare>
          <Rare n={21}><MenuItem icon="edit" onClick={() => { setMoreMenu(null); highlights.open(); }}>Highlights…</MenuItem></Rare>
          <Rare n={14}><MenuItem icon="agent" onClick={() => { setMoreMenu(null); setAgentsOpen(true); }}>Agent commands…</MenuItem></Rare>
          <Rare n={16}><MenuItem icon="keyboard" onClick={() => { setMoreMenu(null); setKeysOpen(true); }}>Keyboard shortcuts</MenuItem></Rare>
          </FoldedRows>
        </Popover>
      )}

      {projectTabs.menu}
      {about.card}

      {tabMenu && menuTab && (
        <Popover x={tabMenu.x} y={tabMenu.y} width={menuWidth()} onClose={() => setTabMenu(null)} label="Tab menu">
          <MenuItem icon="edit" onClick={() => { setTabMenu(null); setRenaming({ key: menuTab.key, value: ownName(menuTab) }); }} shortcut="F2">Rename…</MenuItem>
          {folderOf(menuTab.focus) && <>
            <MenuItem icon="plus" disabled={noStart} onClick={() => { setTabMenu(null); setTabs(tabsRef.current, menuTab.key); void newSession({ beside: menuTab.focus }); }} sub={basename(folderOf(menuTab.focus))}>New tab in this folder</MenuItem>
            <EditorFolderRow cwd={folderOf(menuTab.focus)} disabled={noStart} open={(cwd) => { setTabMenu(null); setTabs(tabsRef.current, menuTab.key); void newSession({ cwd }); }} />
            <MenuItem icon="copy" onClick={() => { setTabMenu(null); void copyFolder(menuTab.focus); }}>Copy the folder's path</MenuItem>
            <MenuSep />
          </>}
          <MenuItem icon="split" onClick={() => { setTabMenu(null); setTabs(tabsRef.current, menuTab.key); void newSession({ split: "row" }); }} shortcut={sk("splitRight")}>Split right</MenuItem>
          <MenuItem icon="dock" onClick={() => { setTabMenu(null); setTabs(tabsRef.current, menuTab.key); void newSession({ split: "col" }); }} shortcut={sk("splitDown")}>Split down</MenuItem>
          {panes(menuTab.layout).length > 1 && <MenuItem icon={isFilled(menuTab) ? "columns" : "lay1"} onClick={() => { setTabMenu(null); fillPane(menuTab.key); }} shortcut={sk("fillPane")}>{isFilled(menuTab) ? "Show every pane" : "Fill the tab with one pane"}</MenuItem>}
          {panes(menuTab.layout).length > 1 && !isFilled(menuTab) && <MenuItem icon="grid" onClick={() => { setTabMenu(null); setTabs(tabsRef.current.map((x) => (x.key === menuTab.key ? { ...x, layout: equalize(x.layout) } : x))); }}>Even out panes</MenuItem>}
          {(panes(menuTab.layout).length > 1 || menuTab.broadcast) && <MenuItem icon="speaker" onClick={() => { setTabMenu(null); toggleBroadcast(menuTab.key); }} shortcut={sk("broadcast")}>{menuTab.broadcast ? "Stop broadcasting input" : "Broadcast input to all panes"}</MenuItem>}
          <MenuItem icon="download" onClick={() => { setTabMenu(null); void exportSession(menuTab.focus); }} shortcut={sk("export")}>Export output…</MenuItem>
          {projectTabs.row(menuTab, tabMenu, () => setTabMenu(null))}
          <MenuSep />
          <MenuItem icon="x" onClick={() => { setTabMenu(null); askCloseTab(menuTab.key); }}>{panes(menuTab.layout).length > 1 ? `Close tab (${panes(menuTab.layout).length} sessions)` : "Close tab"}</MenuItem>
          {shown.length > 1 && <MenuItem icon="layers" onClick={() => { setTabMenu(null); void closeOthers(menuTab.key); }}>Close other tabs</MenuItem>}
          {closedName() && <MenuItem icon="undo" disabled={noStart} onClick={() => { setTabMenu(null); void reopenClosed(); }} shortcut={sk("reopenTab")} sub={closedName()}>Reopen closed tab</MenuItem>}
        </Popover>
      )}

      {menu && (() => {
        const tellNow = activeId ? same.tell(activeId) : null, toFind = findable(selectionRef.current);
        const sendOff = (send: { intent: string; data: Record<string, unknown> }) => { setMenu(null); void mini.intents.send(send).then((r) => { if (!r.ok && r.status === "error" && r.error) mini.ui.toastError(r.error.message); }).catch((e) => mini.ui.toastError(explain(e))); };
        return (
        <TerminalMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} selected={!!selectionRef.current.trim()}
          agentNote={agentCatalogueChecked === false ? "Couldn’t check the action list" :
            agentCatalogueChecked && agent === false ? "Agent actions aren’t listed here" : undefined} sk={sk}
          copy={doCopy} paste={doPaste} openCall={copyCall && selCall ? openSelectedCall : undefined}
          find={() => { setMenu(null); openFind(); }}
          ask={() => { setMenu(null); askAgent(); }}
          places={menu.places && { label: menu.places.label, sub: menu.places.sub, open: () => sendOff((menu.places as SelectedPlaces).send) }}
          findFiles={toFind && !menu.places ? () => sendOff(findSend(toFind)) : undefined}
          tell={tellNow ? { words: TELL_WORDS[tellNow.kind], askNew: () => { setMenu(null); last.askNew(); } } : undefined}
          saveSnippet={() => { setMenu(null); openSnippets(selectionRef.current.trim()); }}
          share={!team.canShare ? undefined : selectionRef.current.trim() ? () => { setMenu(null); team.shareText(selectionRef.current); }
            : activeLive()?.last.entry ? () => { setMenu(null); team.shareLast(); } : undefined}
          runbook={team.canShare && activeLive()?.last.entry ? () => { setMenu(null); team.bookOfCommands(); } : undefined}
          copyOutput={activeId && cmdRuns[activeId]?.took !== undefined ? () => { setMenu(null); void copyLastOutput(); } : undefined}
          copyBoth={hasLastCommand ? () => { setMenu(null); void copyLastBoth(); } : undefined}
          runAgain={activeId && cmdRuns[activeId]?.took !== undefined ? () => { setMenu(null); void runAgain(); } : undefined}
          repeat={repeats.row(() => setMenu(null))}
          clear={() => { setMenu(null); activeLive()?.clear(); activeLive()?.focus(); }}
          history={() => { setMenu(null); openHistory(); }}
          snippets={() => { setMenu(null); openSnippets(); }}
          splitRight={() => { setMenu(null); void newSession({ split: "row" }); }}
          splitDown={() => { setMenu(null); void newSession({ split: "col" }); }}
          exportOutput={() => { setMenu(null); void exportSession(); }}
          send={hasSelection || hasLastOutput ? () => { setMenu(null); void sendOutput(); } : undefined}
          leave={() => { setMenu(null); requestAnimationFrame(() => focusTab(activeTabRef.current)); }}
          fill={tab && tab.layout.kind === "split" ? { on: isFilled(tab), toggle: () => { setMenu(null); fillPane(); } } : undefined}
          closePane={activeId ? () => { setMenu(null); askClosePane(activeId); } : undefined} />
      ); })()}
    </div>
  );
}

/** Wide enough for the longest row ("Run the last command again") beside its shortcut, and never wider than the view. */
const menuWidth = () => Math.min(352, Math.max(0, window.innerWidth - 16));

/** `autofocus` works once per page, so a field that comes and goes takes the keyboard itself. One function, so only a new field does. */
const takeFocus = (el: HTMLInputElement | null) => { el?.focus({ preventScroll: true }); };

/** What is about to be pasted, a numbered line each. */
function PastePreview({ text }: { text: string }) {
  const { lines, more } = pastePreview(text);
  return (
    <pre class="pastepre">
      {lines.map((l, i) => <span key={i} class="pl">{l}</span>)}
      {more > 0 && <span class="pmore">and {more.toLocaleString("en-US")} more {more === 1 ? "line" : "lines"}</span>}
    </pre>
  );
}

/** After More…, the keyboard lands on the first row it showed, never on the page (the More… row itself is gone). */
function useLandAfterMore(more: boolean) {
  const mark = useRef<HTMLSpanElement>(null);
  const landed = useRef(false);
  useLayoutEffect(() => {
    if (!more || landed.current) return;
    landed.current = true;
    for (let e = mark.current?.nextElementSibling; e; e = e.nextElementSibling) {
      if (e instanceof HTMLElement && e.getAttribute("role") === "menuitem" && !e.hasAttribute("disabled")) { e.focus({ preventScroll: true }); return; }
    }
  }, [more]);
  return mark;
}

/** Profiles shown before More…; the rest and the Split right rows wait behind it. */
const PROFILES_AT_REST = 7;

/** New tab from a profile. It mounts on every open, so More… starts folded each time. */
function ProfileMenu({ x, y, profiles, onClose, open, editorFolder, manage }: {
  x: number; y: number; profiles: readonly Profile[]; onClose: () => void; open: (profile: string, split?: "row") => void; editorFolder?: ComponentChildren; manage: () => void;
}) {
  const [more, setMore] = useState(false);
  const mark = useLandAfterMore(more);
  const splittable = profiles.filter((p) => p.id !== DEFAULT_PROFILE.id);
  return (
    <Popover x={x} y={y} width={260} onClose={onClose} label="New tab from a profile">
      {profiles.slice(0, PROFILES_AT_REST).map((p) => <MenuItem key={p.id} icon="term" onClick={() => open(p.id)}>{p.name}</MenuItem>)}
      {!more ? profiles.length > 1 && <MenuItem icon="more" onClick={() => setMore(true)}>More…</MenuItem> : <>
        <span ref={mark} hidden />
        {profiles.slice(PROFILES_AT_REST).map((p) => <MenuItem key={p.id} icon="term" onClick={() => open(p.id)}>{p.name}</MenuItem>)}
        {splittable.length > 0 && <MenuSep />}
        {splittable.map((p) => <MenuItem key={`s-${p.id}`} icon="split" onClick={() => open(p.id, "row")}>Split right: {p.name}</MenuItem>)}
      </>}
      <MenuSep />
      {editorFolder}
      <MenuItem icon="gear" onClick={manage}>Terminal profiles…</MenuItem>
    </Popover>
  );
}

/** The right-click menu over a pane: the everyday rows first, the rest behind More… (which starts folded on every open). */
function TerminalMenu(p: {
  x: number; y: number; onClose: () => void; selected: boolean; agentNote?: string; sk: (sc: Shortcut) => string;
  copy: () => void; paste: () => void; find: () => void; ask: () => void; saveSnippet: () => void; openCall?: () => void;
  /** The selection names lines in files: open them in the Editor. */
  places?: { label: string; sub?: string; open: () => void } | null;
  /** The selection is a word or a short line: look for it in the workspace's files, in the Editor. */
  findFiles?: () => void;
  /** Copy what the last finished command printed; offered in Copy's place when nothing is selected. */
  copyOutput?: () => void;
  /** The same with the command itself; the plain one is the everyday row, so this waits behind More… */
  copyBoth?: () => void;
  /** Run that command again; beside it, "Ask the Agent" is about it. */
  runAgain?: () => void;
  /** A chat waits for that command: the row above goes there, and this one starts another. */
  tell?: { words: string; askNew: () => void };
  /** Labs: the row that has it run again after each save, or stops that. */
  repeat?: ComponentChildren;
  /** Share the selection with the workspace, or the last command when nothing is selected; absent where there is nothing to share or no team. */
  share?: () => void;
  /** Make a runbook for the team from what ran here; absent like `share`. */
  runbook?: () => void;
  clear: () => void; history: () => void; snippets: () => void; splitRight: () => void; splitDown: () => void; exportOutput: () => void;
  /** Out of the terminal to the row of tabs: Tab is the shell's, so the row shows the key that leaves. */
  leave: () => void;
  /** The selection, or the last command's output, to an app the person picks. */
  send?: () => void;
  /** Offered where the tab is split: this pane alone, or every pane again. */
  fill?: { on: boolean; toggle: () => void };
  closePane?: () => void;
}) {
  const [more, setMore] = useState(false);
  const mark = useLandAfterMore(more);
  const { sk } = p;
  const send = p.send && <MenuItem icon="send" onClick={p.send}>{SEND_TO}</MenuItem>;
  /** With a row about the files, and one to share or send, saving a snippet waits behind More… */
  const snippetLater = !!p.places || (!!p.findFiles && (!!p.share || !!p.send));
  return (
    <Popover x={p.x} y={p.y} width={menuWidth()} onClose={p.onClose} label="Terminal menu">
      {p.selected && <MenuItem icon="copy" onClick={p.copy} shortcut={OS === "mac" ? "⌘C" : OS === "win" ? "Ctrl+C" : "Ctrl+Shift+C"}>Copy</MenuItem>}
      {p.selected && p.places && <MenuItem icon="code" onClick={p.places.open} sub={p.places.sub}>{p.places.label}</MenuItem>}
      {!p.selected && p.copyOutput && <MenuItem icon="copy" onClick={p.copyOutput}>Copy last command's output</MenuItem>}
      {!p.selected && p.runAgain && <>
        <MenuItem icon="refresh" onClick={p.runAgain} shortcut={sk("runAgain")}>Run the last command again</MenuItem>
        {p.repeat}
        <MenuItem icon="agent" agent onClick={p.ask} shortcut={sk("askAgent")} sub={p.agentNote}>{p.tell?.words ?? "Ask the Agent about it"}</MenuItem>
        {p.tell && <MenuItem icon="chat" onClick={p.tell.askNew}>Ask in a new chat</MenuItem>}
        {send}
      </>}
      {!p.selected && p.share && <MenuItem icon="share" onClick={p.share}>Share the last command…</MenuItem>}
      <MenuItem icon="doc" onClick={p.paste} shortcut={OS === "mac" ? "⌘V" : OS === "win" ? "Ctrl+V" : "Ctrl+Shift+V"}>Paste</MenuItem>
      <MenuItem icon="search" onClick={p.find} shortcut={`${MOD}F`}>Find…</MenuItem>
      {p.findFiles && <MenuItem icon="filter" onClick={p.findFiles}>Find in files</MenuItem>}
      {p.selected && <>
        <MenuItem icon="agent" agent onClick={p.ask} shortcut={sk("askAgent")} sub={p.agentNote}>Ask the Agent</MenuItem>
        {!snippetLater && <MenuItem icon="plus" onClick={p.saveSnippet}>Save selection as snippet…</MenuItem>}
        {send}
        {p.share && <MenuItem icon="share" onClick={p.share}>Share selection…</MenuItem>}
      </>}
      {!p.selected && !p.runAgain && send}
      {p.openCall && <MenuItem icon="term" onClick={p.openCall} sub="Nothing runs until you confirm there">Open in Mini's bar</MenuItem>}
      {!more ? <MenuItem icon="more" onClick={() => setMore(true)}>More…</MenuItem> : <>
        <span ref={mark} hidden />
        {!p.selected && p.copyBoth && <MenuItem icon="code" onClick={p.copyBoth}>Copy last command and output</MenuItem>}
        {p.selected && snippetLater && <MenuItem icon="plus" onClick={p.saveSnippet}>Save selection as snippet…</MenuItem>}
        <MenuItem icon="x" onClick={p.clear} shortcut={`${MOD}K`}>Clear output</MenuItem>
        <MenuItem icon="history" onClick={p.history} shortcut="Ctrl+Alt+R">Command history…</MenuItem>
        <MenuItem icon="zap" onClick={p.snippets} shortcut={sk("snippets")}>Snippets…</MenuItem>
        {p.runbook && <MenuItem icon="list" onClick={p.runbook}>Make a runbook from commands…</MenuItem>}
        <MenuItem icon="split" onClick={p.splitRight} shortcut={sk("splitRight")}>Split right</MenuItem>
        <MenuItem icon="dock" onClick={p.splitDown} shortcut={sk("splitDown")}>Split down</MenuItem>
        <MenuItem icon="download" onClick={p.exportOutput} shortcut={sk("export")}>Export output…</MenuItem>
      </>}
      <MenuItem icon="up" onClick={p.leave} shortcut={sk("leave")}>Go to the tabs</MenuItem>
      {p.fill && <MenuItem icon={p.fill.on ? "columns" : "lay1"} onClick={p.fill.toggle} shortcut={sk("fillPane")}>{p.fill.on ? "Show every pane" : "Fill the tab with this pane"}</MenuItem>}
      {p.closePane && <><MenuSep /><MenuItem icon="x" onClick={p.closePane} shortcut={sk("closePane")}>Close this pane</MenuItem></>}
    </Popover>
  );
}
