import type { ComponentType } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { type PtySession, mini } from "@mini/sdk";
import { Button, Checkbox, Dialog, EmptyPanel, ErrorNote, Icon, Kbd, IconButton, MenuItem, MenuSep, Popover, Spinner } from "@mini/kit";
import type { FindState } from "./FindBar";
import { CommandHistory, HISTORY_KEY } from "./history";
import { CALL_TYPE_COMMAND, plainCallLine, typeRefusal, type PaneNow } from "./callType";
import { callLineIn, openInBar, openedNote, useCopyCall, watchCopyCall, type OpenLine } from "./callOpen";
import { watchDpr } from "./dpr";
import { fontsReady } from "./fonts";
import { shortcutFor, shortcutLabel, type Shortcut } from "./keys";
import {
  MAX_PANES, closePane, cycle, dividers, equalize, keepPlaces, moveTab, neighbor, newTabKey, pane, panes, readPlaces, readTabs, reconcile, rects, replace, restoreTabs, setRatio, split, unsplit,
  tabOf, type Divider, type Place, type SplitDir, type Tab,
} from "./layout";
import { LiveSession, copyToClipboard, debounce, type LiveHooks } from "./live";
import { lineCount, pastePreview } from "./paste";
import { dropPlan, shellKind, type Dropped } from "./drop";
import { DEFAULT_PROFILE, exportName, exportText, readProfiles, readSnippets, snippetInput, spawnArgs, type Profile, type Snippet } from "./profiles";
import { PtyLink } from "./ptylink";
import { BarDryRunView, useBarDryRun } from "./BarDryRun";
import { useBarFill } from "./barFill";
import { textLines } from "./barPreview";
import { type SessionView, applyAgent, dotState, endedAlert, explainIntent, linkData, orderSessions, promptJumpHint, sameAgent, sidebarEntries, watched, withAgent } from "./sessions";
import { NO_WATCH, parseAgent, readPatterns, tabAgent, unseenIds, watchAgents, type AgentInfo, type AgentPattern } from "./agents";
import { barActions, canMessage, type BarAction } from "./agentBar";
import { NO_CHAT, chatInTurn, chatNote, chatReply, chatStep, handoffIntent, type ChatLog } from "./agentChat";
import { syncKeepShells } from "./keepShells";
import { fontStack, osOf, readSettings, zoomFont, type TermSettings } from "./settings";
import { resolvePath, type FileLink } from "./shellint";
import { SCHEME_IDS, followPackGround, type SchemeId } from "./theme";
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
const AgentBar = lazyComponent(() => import("./AgentBar").then((m) => m.AgentBar));
const AgentChat = lazyComponent(() => import("./AgentChat").then((m) => m.AgentChat));
const AgentCommandsDialog = lazyComponent(() => import("./AgentCommandsDialog").then((m) => m.AgentCommandsDialog));

const AGENT_APP = "dev.mini.agent";
const OS = osOf(typeof navigator === "undefined" ? "" : navigator.platform, typeof navigator === "undefined" ? "" : navigator.userAgent);
const MOD = OS === "mac" ? "⌘" : "Ctrl+Shift+";
const LAYOUT_KEY = "layout/v1";
const PROFILES_KEY = "profiles/v1";
const AGENT_COMMANDS_KEY = "agent-commands/v1";
const SNIPPETS_KEY = "snippets/v1";
const GAP = 2;

const sameSessions = (a: SessionView[], b: SessionView[]) =>
  a.length === b.length && a.every((x, i) => {
    const y = b[i]!;
    return x.id === y.id && x.ended === y.ended && x.exitCode === y.exitCode && x.title === y.title && x.pid === y.pid && x.cwd === y.cwd && x.lastExit === y.lastExit && x.running === y.running && x.fg === y.fg && sameAgent(x, y);
  });

function explain(e: unknown): string {
  const code = (e as { code?: string })?.code;
  const msg = (e as { message?: string })?.message ?? String(e);
  if (code === "capability_not_granted" || code === "capability_not_declared") return "Terminal is not allowed to run shells. Allow “Run shell sessions” for Terminal in Settings › Apps.";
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
// Storage is a convenience here: without it (no grant, an old host) Terminal still works, it just does not remember.
const kvSet = async (key: string, v: unknown) => { try { await mini.kv.set(key, v); } catch { /* not remembered */ } };
const kvDelete = async (key: string) => { try { await mini.kv.delete(key); } catch { /* nothing kept */ } };

export function App() {
  const [sessions, setSessions] = useState<SessionView[] | null>(null);
  const [tabs, setTabsState] = useState<Tab[]>([]);
  const [activeTab, setActiveTab] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Keep raw selection text in a ref so dragging a selection never re-renders App on every character;
  // only flip `hasSelection` when empty <-> non-empty changes.
  const selectionRef = useRef("");
  const [hasSelection, setHasSelection] = useState(false);
  // Copy as call (callOpen.ts): a selection that is one `mini call` line can be opened in Mini's bar, shown and not run.
  const [selCall, setSelCall] = useState<OpenLine | null>(null);
  const copyCall = useCopyCall();
  const updateSelection = useCallback((text: string) => {
    selectionRef.current = text;
    const nonEmpty = text.trim().length > 0;
    setHasSelection((prev) => (prev === nonEmpty ? prev : nonEmpty));
    const call = nonEmpty ? callLineIn(text) : null;
    setSelCall((prev) => (prev?.line === call?.line ? prev : call));
  }, []);
  useEffect(() => watchCopyCall(mini), []);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; key: string } | null>(null);
  const [newMenu, setNewMenu] = useState<{ x: number; y: number } | null>(null);
  type TabRename = { key: string; value: string };
  const [renaming, renderRename] = useState<TabRename | null>(null);
  const renameDraft = useRef<TabRename | null>(null);
  const renameComposition = useRef<HTMLInputElement | null>(null);
  const setRenaming = (draft: TabRename | null) => {
    if (draft?.key !== renameDraft.current?.key) renameComposition.current = null;
    renameDraft.current = draft;
    renderRename(draft);
  };
  const [bells, setBells] = useState<Set<string>>(new Set());
  const [agent, setAgent] = useState<boolean | null>(null);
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
  const [profiles, setProfiles] = useState<Profile[]>([DEFAULT_PROFILE]);
  const [profilesState, setProfilesState] = useState<"loading" | "ready" | "unavailable">("loading");
  const retryingProfiles = useRef(false);
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const dragTab = useRef<number | null>(null);
  const history = useRef(new CommandHistory()).current;
  const searchHistory = useCallback((q: string) => history.search(q), [history]);
  const settingsRef = useRef<TermSettings>(readSettings(mini.settings));
  const findRef = useRef<FindState>(FIND_CLOSED);
  findRef.current = find;
  const findSeq = useRef(0);
  const screen = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const tabStripRef = useRef<HTMLDivElement>(null);
  /** Marks which edges of the tab strip hide more tabs, so the strip can fade there (CSS) and show that it scrolls. */
  const edgeCue = useCallback(() => {
    const el = tabStripRef.current;
    if (!el) return;
    el.toggleAttribute("data-more-start", el.scrollLeft > 1);
    el.toggleAttribute("data-more-end", el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);
  const live = useRef(new Map<string, LiveSession>());
  const opening = useRef(new Set<LiveSession>());
  const activeRef = useRef<string | null>(null);
  const pasteScope = useRef(0);
  const tabsRef = useRef<Tab[]>([]);
  const activeTabRef = useRef<string | null>(null);
  const schemes = useRef<Record<string, SchemeId>>({});
  const profilesRef = useRef<Profile[]>([DEFAULT_PROFILE]);
  profilesRef.current = profiles;
  const lookingRef = useRef(mini.visible !== false);
  const sessionsRef = useRef<SessionView[]>([]);
  const compact = width < 700 || mini.view.slot === "dock";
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
  const saveLayout = useRef(debounce(() => {
    const keep = new Set(tabsRef.current.flatMap((t) => panes(t.layout)));
    const sch = Object.fromEntries(Object.entries(schemes.current).filter(([id]) => keep.has(id)));
    const where = Object.fromEntries(Object.entries(places.current).filter(([id]) => keep.has(id)));
    void kvSet(LAYOUT_KEY, { tabs: tabsRef.current, active: activeTabRef.current, schemes: sch, places: where });
  }, 300, 1200)).current;
  const saveHistory = useRef(debounce(() => { if (settingsRef.current.persistHistory) void kvSet(HISTORY_KEY, history.toJSON()); }, 1000, 5000)).current;

  const setTabs = useCallback((next: Tab[], active?: string | null) => {
    tabsRef.current = next;
    if (active !== undefined) activeTabRef.current = active;
    if (!next.some((t) => t.key === activeTabRef.current)) activeTabRef.current = next[0]?.key ?? null;
    setTabsState(next);
    setActiveTab(activeTabRef.current);
    saveLayout();
  }, []);

  const metaRefresh = useRef(debounce(() => { void refresh(); }, 250, 1000)).current;
  /** Typing and output are when the foreground program changes (vim opens, a build ends): look 250 ms after, at most every 2 s. */
  const activityRefresh = useRef(debounce(() => { void refresh(); }, 250, 2000)).current;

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
    const ids = unseenIds(r.watch);
    setUnseen((cur) => (cur.size === ids.length && ids.every((id) => cur.has(id)) ? cur : new Set(ids)));
  }, []);
  const [patterns, setPatterns] = useState<AgentPattern[]>([]);
  const patternsRef = useRef(patterns);
  const [patternsState, setPatternsState] = useState<"loading" | "ready" | "unavailable">("loading");
  const [patternsRead, setPatternsRead] = useState(0);
  const [agentsOpen, setAgentsOpen] = useState(false);
  // The agent bar (agentBar.ts): one row under the terminal while a coding agent runs in the focused pane.
  const [agentBarOn, setAgentBarOn] = useState(() => settingsRef.current.agentBar);
  const [barFocus, setBarFocus] = useState(0);
  const [barDraft, setBarDraft] = useState({ text: "", tick: 0 });
  // The chat view (agentChat.ts): each session's agent as a conversation, and which sessions show it instead of the terminal.
  const chatLogs = useRef(new Map<string, ChatLog>());
  const [, setChatTick] = useState(0);
  const [chatOn, setChatOn] = useState<ReadonlySet<string>>(() => new Set());
  const setChatLog = (id: string, log: ChatLog) => { chatLogs.current.set(id, log); setChatTick((n) => n + 1); };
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
    const list = readPatterns(next);
    try {
      await mini.kv.set(AGENT_COMMANDS_KEY, list);
    } catch (error) {
      // A lost reply is not evidence the settings were lost. Verify the exact list without writing again.
      const saved = await mini.kv.get<unknown>(AGENT_COMMANDS_KEY).catch(() => undefined);
      if (!Array.isArray(saved) || saved.length !== list.length ||
          !list.every((entry, i) => saved[i]?.pattern === entry.pattern && saved[i]?.agent === entry.agent)) throw error;
    }
    patternsRef.current = list;
    setPatterns(list);
    // Sessions that are already open learn the new list too; an older host that cannot take it is left alone.
    for (const s of sessionsRef.current) if (!s.ended) void mini.pty.update(s.id, { agentPatterns: list }).catch(() => {});
  };

  const hooks = useCallback((): LiveHooks => ({
    onSelection: (t) => updateSelection(t),
    onContextMenu: (x, y) => setMenu({ x, y }),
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
    onLink: (uri) => { void mini.intents.send({ intent: "open.url", data: linkData(uri, activeRef.current, sessionsRef.current) }).then((r) => { if (!r.ok && r.status === "error" && r.error) mini.ui.toastError(r.error.message); }).catch(() => {}); },
    onFindResults: (index, count, id) => setFind((f) => (f.open && f.query && findRef.current.open && activeRef.current === id ? { ...f, index, count } : f)),
    onHistory: () => openHistory(),
    onCommand: (line) => { history.add(line); saveHistory(); },
    copilotHistory: () => history.list(),
    onShortcut: (sc) => shortcut(sc),
    onFocus: (id) => focusPane(id),
    onInput: (data, id) => {
      const t = tabOf(tabsRef.current, id);
      if (!t?.broadcast) return;
      for (const p of panes(t.layout)) if (p !== id) live.current.get(p)?.type(data);
    },
    onActivity: () => activityRefresh(),
    onCwd: () => metaRefresh(),
    onTitle: () => metaRefresh(),
    onCommandDone: () => metaRefresh(),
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

  const newLive = useCallback((scheme?: SchemeId, cwd?: string): LiveSession =>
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
    const s = newLive(schemes.current[id], sessionsRef.current.find((x) => x.id === id)?.cwd);
    s.bind(id, link(id), recover(id));
    live.current.set(id, s);
    return s;
  }, [newLive]);

  /** Show the active tab's panes where its layout puts them; hide every other session. */
  const arrange = useCallback(() => {
    const t = tabsRef.current.find((x) => x.key === activeTabRef.current);
    const where = t ? rects(t.layout) : new Map();
    const focus = t?.focus ?? null;
    if (activeRef.current !== focus) {
      setHistOpen(null); setSnipOpen(null);
      pasteScope.current++;
      cancelPaste();
      findSeq.current++;
      if (findRef.current.open || findRef.current.query) {
        const prior = activeRef.current, hadFind = findRef.current.open;
        findRef.current = FIND_CLOSED;
        setFind(FIND_CLOSED);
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
      if (!s.shown) s.show(id === focus); else s.scheduleFit();
      if (id === focus) s.focus();
    }
    if (focus) setBells((b) => { if (!b.has(focus)) return b; const n = new Set(b); n.delete(focus); return n; });
    updateSelection("");
  }, [attach, updateSelection, setHistOpen, setSnipOpen]);
  useEffect(() => { arrange(); }, [tabs, activeTab, arrange]);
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
    return () => ro?.disconnect();
  }, [tabs, activeTab, edgeCue]);

  const refresh = useCallback(async (prefetched?: { asked: number; list: Promise<PtySession[]> }) => {
    // Refreshes overlap (events, the poll, actions), and their answers can arrive out of order: one asked before a session
    // went away must not be applied after one asked since, or it brings the gone session back as a tab and attaches to it.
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
      const agentsEnabled = settingsRef.current.agentDetect;
      const ordered = orderSessions((list as PtySession[]).filter((s) => !closedIds.current.has(s.id)), { agents: agentsEnabled })
        .map((session) => {
          const event = agentEvents.current.get(session.id);
          // An event that arrived during this request is newer than its snapshot, only for that session's agent.
          return agentsEnabled && event && event.asked >= asked ? withAgent(session, event.agent) : session;
        });
      const currentIds = new Set(ordered.filter((s) => !s.ended).map((s) => s.id));
      for (const [id, event] of agentEvents.current) {
        if (!currentIds.has(id) || event.asked < asked) agentEvents.current.delete(id);
      }
      setSessions((cur) => (cur && sameSessions(cur, ordered) ? cur : ordered));
      sessionsRef.current = ordered;
      const ids = ordered.map((s) => s.id);
      for (const [id, s] of live.current) if (!ids.includes(id)) { s.dispose(); live.current.delete(id); }
      let next: Tab[];
      if (!restored.current) {
        restored.current = true;
        const r = restoreTabs(tabsRef.current, ids);
        next = r.tabs;
        if (r.gone.length) setEnded(new Set(r.gone));
      } else next = reconcile(tabsRef.current, [...ids, ...endedRef.current]);
      if (JSON.stringify(next) !== JSON.stringify(tabsRef.current)) {
        const stillActive = next.some((t) => t.key === activeTabRef.current);
        const fallback = next.find((t) => panes(t.layout).some((p) => !ordered.find((s) => s.id === p)?.ended)) ?? next[0];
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
    } catch (e) { setError(explain(e)); setSessions((c) => c ?? []); return null; }
  }, [saveLayout, setEnded, setTabs]);

  /** `into`: an ended pane the new session takes the place of (same tab, same spot in its splits). */
  const newSession = useCallback(async (opts: { cwd?: string; profile?: string; split?: SplitDir; name?: string; into?: string } = {}): Promise<string | null> => {
    if (!screen.current) return null;
    const splitFrom = opts.split ? tabsRef.current.find(t => t.key === activeTabRef.current) : undefined;
    const prof = profilesRef.current.find((p) => p.id === opts.profile) ?? DEFAULT_PROFILE;
    setBusy(true);
    const s = newLive(prof.scheme || undefined, opts.cwd || prof.cwd || undefined);
    opening.current.add(s);
    try {
      // Fit immediately while visible. A parked frame may never run an animation callback.
      if (lookingRef.current) {
        s.show();
        s.safeFit();
      }
      const spawn = (cwd?: string) => mini.pty.spawn(spawnArgs(prof, { cwd, cols: s.term.cols, rows: s.term.rows, name: opts.name, shellIntegration: settingsRef.current.shellIntegration, agentPatterns: patternsRef.current }));
      // A remembered folder may be gone or no longer allowed, and the host then refuses it: open in the default
      // folder instead, so "New session" on an ended pane always gives a shell.
      const remembered = opts.into !== undefined && !!opts.cwd && opts.cwd === places.current[opts.into]?.cwd;
      const created = await spawn(opts.cwd).catch((e: unknown) => { if (remembered) return spawn(); throw e; });
      const id = String(created.id);
      if (!opening.current.has(s)) return id;
      s.bind(id, link(id), recover(id));
      live.current.set(id, s);
      if (prof.scheme) schemes.current[id] = prof.scheme;
      let next = closePane(tabsRef.current, id);
      let active = activeTabRef.current;
      const cur = next.find((t) => t.key === active);
      const splitTarget = splitFrom && next.find((t) => t.key === splitFrom.key && panes(t.layout).includes(splitFrom.focus));
      const followSplit = !cur || (cur.key === splitFrom?.key && cur.focus === splitFrom.focus);
      const into = opts.into;
      const home = into ? tabOf(next, into) : undefined;
      if (into && home) {
        next = next.map((t) => (t.key === home.key ? { ...t, layout: replace(t.layout, into, id), focus: id } : t));
        active = home.key;
        forgetEnded(into);
      } else if (opts.split && splitFrom && splitTarget && panes(splitTarget.layout).length < MAX_PANES) {
        next = next.map((t) => (t.key === splitTarget.key
          ? { ...t, layout: split(t.layout, splitFrom.focus, id, opts.split!), focus: followSplit ? id : t.focus }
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
      setTabs(next, active);
      await refresh();
      return id;
    } catch (e) {
      if (opening.current.has(s)) {
        s.dispose();
        setError(explain(e));
      }
      return null;
    } finally {
      if (opening.current.delete(s)) setBusy(opening.current.size > 0);
    }
  }, [forgetEnded, newLive, refresh, setTabs]);

  const focusPane = useCallback((id: string) => {
    const t = tabOf(tabsRef.current, id);
    if (!t) return;
    if (t.focus === id && activeTabRef.current === t.key) return;
    setTabs(tabsRef.current.map((x) => (x.key === t.key ? { ...x, focus: id } : x)), t.key);
  }, [setTabs]);
  const select = focusPane;

  const closing = useRef(new Map<string, Promise<boolean>>());
  const close = useCallback((id: string): Promise<boolean> => {
    const pending = closing.current.get(id);
    if (pending) return pending;
    if (closedIds.current.has(id)) return Promise.resolve(true);
    const completed = Promise.resolve().then(async () => {
      if (endedRef.current.has(id)) forgetEnded(id); // an ended pane has no host session to kill: only the pane goes
      else {
        try { await mini.pty.kill(id); } catch (e) { setError(explain(e)); return false; }
        closedIds.current.add(id);
      }
      live.current.get(id)?.dispose(); live.current.delete(id);
      delete schemes.current[id];
      const tabsBefore = tabsRef.current;
      const at = tabsBefore.findIndex((t) => panes(t.layout).includes(id));
      const next = closePane(tabsBefore, id);
      const gone = at >= 0 && !next.some((t) => t.key === tabsBefore[at]!.key);
      setTabs(next, gone && tabsBefore[at]!.key === activeTabRef.current ? (next[Math.min(at, next.length - 1)]?.key ?? null) : undefined);
      await refresh();
      return true;
    }).finally(() => { closing.current.delete(id); });
    closing.current.set(id, completed);
    return completed;
  }, [forgetEnded, refresh, setTabs]);

  /** Back to one pane without ending anything: the pane in focus stays, the others each get a tab of their own. */
  const unsplitTab = (key: string) => {
    const t = tabsRef.current.find((x) => x.key === key);
    if (!t || panes(t.layout).length < 2) return;
    const moved = panes(t.layout).length - 1;
    setTabs(unsplit(tabsRef.current, key), key);
    mini.ui.toast(moved === 1 ? "The other pane is now in its own tab" : `The other ${moved} panes are now in their own tabs`);
    requestAnimationFrame(() => live.current.get(t.focus)?.focus());
  };

  const closeTab = async (key: string) => {
    const t = tabsRef.current.find((x) => x.key === key);
    if (!t) return;
    for (const id of panes(t.layout)) await close(id);
  };

  const askAgent = useCallback(() => {
    const id = activeRef.current;
    const s = id ? live.current.get(id) : undefined;
    const text = s?.term.getSelection() ?? "";
    if (!text.trim()) { mini.ui.toast("Select some terminal output first"); return; }
    const view = sessionsRef.current.find((x) => x.id === id);
    void mini.intents.send(explainIntent(text, view?.title ?? "terminal", view?.cwd, view?.lastExit)).then((r) => { if (!r.ok && r.status === "error" && r.error) mini.ui.toastError(r.error.message); }).catch((e) => mini.ui.toastError(explain(e)));
  }, []);

  const openFileLink = (l: FileLink, cwd: string) => {
    const path = resolvePath(l.path, cwd);
    const page = l.line ? { line: l.line, ...(l.col ? { column: l.col } : {}) } : undefined;
    void mini.intents.send({ intent: "open.file", data: { path, ...(page ? { page } : {}) } })
      .then((r) => { if (!r.ok && r.status === "error" && r.error) mini.ui.toastError(r.error.message); })
      .catch((e) => mini.ui.toastError(explain(e)));
  };

  // ---- find in output (xterm search addon, lazy-loaded on Cmd+F)
  const activeLive = () => (activeRef.current ? live.current.get(activeRef.current) : undefined);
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
      if (q && q !== f.query) {
        const pane = activeRef.current, opening = findSeq.current;
        setTimeout(() => {
          if (pane === activeRef.current && opening === findSeq.current && findRef.current.open && findRef.current.query === q) runFind(next, 1, true);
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
    runFind(next, 1, "query" in patch);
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
    // A multi-line or running snippet goes in as typed input; a single line to edit first goes in like a paste.
    if (!run && !text.includes("\n")) s.insert(text); else { s.type(snippetInput(text, run)); s.focus(); }
  };
  const saveSnippets = (next: Snippet[]) => { setSnippets(next); void kvSet(SNIPPETS_KEY, next); };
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
  const saveProfiles = async (next: Profile[]) => {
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
    live.current.forEach((x) => x.apply(settingsRef.current));
    saveFont();
  };

  // ---- tabs and panes
  const activeTabObj = () => tabsRef.current.find((t) => t.key === activeTabRef.current);
  const stepTab = (d: 1 | -1) => {
    const list = tabsRef.current;
    const i = list.findIndex((t) => t.key === activeTabRef.current);
    if (list.length > 1) setTabs(list, list[(i + d + list.length) % list.length]!.key);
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
    setRenaming(null);
    const t = tabsRef.current.find((x) => x.key === key);
    if (!t) return;
    if (keyboard && activeTabRef.current === key) activeLive()?.focus();
    const name = value.trim().slice(0, 80);
    const ids = panes(t.layout);
    if (ids.length === 1) {
      // One pane: the name belongs to the session, so the host keeps it (and the sidebar shows it) after Terminal closes.
      try { await mini.pty.rename(ids[0]!, name || null); } catch (e) { mini.ui.toastError(explain(e)); }
      setTabs(tabsRef.current.map((x) => (x.key === t.key ? { ...x, name: "" } : x)));
      void refresh();
    } else setTabs(tabsRef.current.map((x) => (x.key === t.key ? { ...x, name } : x)));
  };
  const tabLabel = (t: Tab) => t.name || sessionsRef.current.find((s) => s.id === t.focus)?.title || "shell";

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
      case "history": openHistory(); break;
      case "copy": void activeLive()?.copy(); break;
      case "newTab": void newSession(); break;
      case "splitRight": void newSession({ split: "row" }); break;
      case "splitDown": void newSession({ split: "col" }); break;
      case "closePane": if (activeRef.current) void close(activeRef.current); break;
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
      case "agentBar": {
        const v = sessionsRef.current.find((x) => x.id === activeRef.current);
        if (!settingsRef.current.agentBar) mini.ui.toast("The agent bar is turned off in Terminal's settings");
        else if (!v?.agent || v.ended) mini.ui.toast("No coding agent is running in this terminal");
        else setBarFocus((n) => n + 1);
        break;
      }
      default:
        if (sc.startsWith("tab")) { const k = tabsRef.current[Number(sc.slice(3)) - 1]; if (k) setTabs(tabsRef.current, k.key); }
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
    let latestLayout = startLayout;
    let raf = 0;
    const applyDom = () => {
      raf = 0;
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
        setTabs(tabsRef.current.map((x) => (x.key === key ? { ...x, layout: latestLayout } : x)));
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  // ---- boot
  useEffect(() => {
    let dead = false, ready = false, initialized = false, initializing = false;
    const sessionParam = (params: unknown) =>
      params && typeof params === "object" && "sessionId" in params && typeof params.sessionId === "string"
        ? params.sessionId : undefined;
    let requestedSession = sessionParam(mini.view.params);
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
        if (requestedSession && list.some((session) => session.id === requestedSession)) {
          select(requestedSession);
          requestedSession = undefined;
          return;
        }
        // An ended pane offers its own "New session"; starting one here would open a tab in front of it.
        if (!list.length && !endedRef.current.size && !opening.current.size) {
          if (lookingRef.current) await newSession();
          else initialized = false;
        }
      } finally { initializing = false; }
    };
    void (async () => {
      // Kick off PTY listing in parallel with critical KV reads (layout + profiles) and font loading.
      // Attach a no-op catch handler so a rejection before `refresh()` awaits it never fires unhandledrejection.
      const initialList = { asked: ++refreshAsked.current, list: mini.pty.list() as Promise<PtySession[]> };
      initialList.list.catch(() => {});
      // Defer non-critical snippets and history reads so they never block initial PTY attach.
      void kvGet<unknown>(SNIPPETS_KEY).then((snip) => { if (!dead) setSnippets(readSnippets(snip)); });
      if (settingsRef.current.persistHistory) {
        void kvGet<unknown>(HISTORY_KEY).then((hist) => { if (!dead) history.restore(hist); });
      }
      const [saved, prof] = await Promise.all([
        kvGet<{ tabs?: unknown; active?: unknown; schemes?: Record<string, unknown>; places?: unknown }>(LAYOUT_KEY),
        mini.kv.get<unknown>(PROFILES_KEY).then((raw) => ({ ok: true as const, raw }), () => ({ ok: false as const })),
        // Fonts in parallel with KV & PTY list: xterm measures its cells when it opens, and a late font changes the grid under a running shell.
        fontsReady(fontStack(settingsRef.current.fontFamily, OS), settingsRef.current.fontSize),
      ]);
      if (dead) return;
      if (saved) {
        tabsRef.current = readTabs(saved.tabs);
        activeTabRef.current = typeof saved.active === "string" ? saved.active : null;
        places.current = readPlaces(saved.places);
        for (const [id, v] of Object.entries(saved.schemes ?? {})) if ((SCHEME_IDS as readonly unknown[]).includes(v)) schemes.current[id] = v as SchemeId;
        // Into the rendered state too: the first refresh only calls setTabs when reconciling changes something.
        setTabsState(tabsRef.current);
        setActiveTab(activeTabRef.current);
      }
      if (prof.ok) setProfiles(readProfiles(prof.raw));
      setProfilesState(prof.ok ? "ready" : "unavailable");
      ready = true;
      await update(initialList);
    })();
    mini.actions.list().then((l) => setAgent(l.some((a: any) => a.appId === AGENT_APP))).catch(() => setAgent(null));
    const offTheme = mini.on("theme", (t) => live.current.forEach((s) => s.setTheme(t === "dark")));
    // A theme pack arrives as tokens on the root's style (sdk `pack`), not as a theme change: follow it, then repaint.
    const followPack = () => { if (followPackGround(document.documentElement.style)) live.current.forEach((s) => s.refreshTheme()); };
    followPack();
    const packWatch = typeof MutationObserver === "undefined" ? null : new MutationObserver(followPack);
    packWatch?.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    // The host keeps its own copy of "keep terminals after quitting", since it decides at quit with this app maybe closed.
    const syncKeep = (mode: TermSettings["keepShells"]) => void syncKeepShells(mini.pty, mode).then((r) => { if (!r.ok) mini.ui.toastError(r.error); });
    syncKeep(settingsRef.current.keepShells);
    const offSettings = mini.on("settings", () => {
      const next = readSettings(mini.settings);
      const prev = settingsRef.current;
      settingsRef.current = next;
      live.current.forEach((s) => s.apply(next));
      if (next.fontFamily !== prev.fontFamily) void fontsReady(fontStack(next.fontFamily, OS), next.fontSize).then(() => live.current.forEach((s) => s.apply(next)));
      if (prev.persistHistory && !next.persistHistory) void kvDelete(HISTORY_KEY);
      if (!prev.persistHistory && next.persistHistory) void kvSet(HISTORY_KEY, history.toJSON());
      if (prev.keepShells !== next.keepShells) syncKeep(next.keepShells);
      // Recognition turned on or off: read the sessions again so agents appear or go at once.
      if (prev.agentDetect !== next.agentDetect) { agentEvents.current.clear(); void refresh(); }
      setAgentBarOn(next.agentBar);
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
    const offParams = mini.on("params", (params) => {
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
    const offDpr = watchDpr(window, () => live.current.forEach((s) => s.dprChanged()));
    // A view that is not on screen stops painting (and gives its GL context back); output keeps being parsed.
    let poll: ReturnType<typeof setInterval> | undefined;
    const startPoll = () => {
      // Out of sight, only sessions with an agent are worth asking about: one may need the person.
      poll ??= setInterval(() => { if (lookingRef.current) void update(); else if (sessionsRef.current.some((s) => s.agent)) void refresh(); }, 30_000);
    };
    const offVis = mini.onActive((v) => {
      if (lookingRef.current !== v) { pasteScope.current++; cancelPaste(); }
      lookingRef.current = v;
      watchNow();
      if (v) { startPoll(); void update(); arrange(); }
      else {
        if (!sessionsRef.current.some((s) => s.agent)) { clearInterval(poll); poll = undefined; }
        live.current.forEach((s) => s.hide());
        opening.current.forEach((s) => s.hide());
      }
    });
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) if (e.target === rootRef.current) setWidth(e.contentRect.width);
      live.current.forEach((s) => { if (s.shown) s.scheduleFit(); });
    });
    if (rootRef.current) ro.observe(rootRef.current);
    if (screen.current) ro.observe(screen.current);
    const offStart = mini.handle("terminal.start.v1", async (input: { cwd?: string; profile?: string; split?: "right" | "down"; name?: string } | undefined) => {
      const id = await newSession({ cwd: input?.cwd, profile: input?.profile, name: input?.name, ...(input?.split ? { split: input.split === "down" ? "col" : "row" } : {}) });
      if (!id) throw new Error(error ?? "Could not start a session");
      return { sessionId: id };
    });
    const offClear = mini.handle("terminal.clear.v1", async () => {
      const s = activeRef.current ? live.current.get(activeRef.current) : undefined;
      if (!s) throw new Error("No terminal session is open");
      s.clear();
      return { cleared: true };
    });
    const offOut = mini.handle("terminal.output.v1", async (input: { sessionId?: string; lines?: number } | undefined) => {
      const id = input?.sessionId ?? activeRef.current;
      const s = id ? live.current.get(id) : undefined;
      if (!id || !s) throw new Error(id ? `Session ${id} is not open in this view` : "No terminal session is open");
      return { sessionId: id, title: sessionsRef.current.find((x) => x.id === id)?.title ?? id, text: s.text(Math.min(2000, Math.max(1, input?.lines ?? 200))) };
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
      const sc = shortcutFor(e, OS, false);
      if (sc && sc !== "copy" && sc !== "paste") { e.preventDefault(); shortcut(sc); }
    };
    window.addEventListener("keydown", key);
    return () => {
      dead = true; offTheme(); packWatch?.disconnect(); offSettings(); offAgent(); offParams(); offDpr(); saveFont.flush(); saveLayout.flush(); saveHistory.flush(); offVis(); offStart(); offClear(); offOut(); offType();
      clearInterval(poll); ro.disconnect(); window.removeEventListener("keydown", key);
      for (const session of new Set([...live.current.values(), ...opening.current])) session.dispose();
      live.current.clear();
      opening.current.clear();
    };
  }, []);

  // Mini's sidebar lists the running sessions (shell.sidebar); clicking one shows it here, × ends it.
  const published = useRef("");
  // Every change to the sessions, or to which tab is in front, is a chance for an agent to need the person or to be seen.
  useEffect(() => { if (sessions !== null) watchNow(); }, [sessions, tabs, activeTab, watchNow]);

  // The chat view follows each session's agent: a turn that begins marks the terminal there, and one that ends reads
  // what was printed since, a moment later so the agent's last repaint is in.
  useEffect(() => {
    if (sessions === null) return;
    const ids = new Set(sessions.map((s) => s.id));
    for (const id of [...chatLogs.current.keys()]) if (!ids.has(id)) chatLogs.current.delete(id);
    setChatOn((cur) => ([...cur].every((id) => ids.has(id)) ? cur : new Set([...cur].filter((id) => ids.has(id)))));
    for (const s of sessions) {
      const prev = chatLogs.current.get(s.id) ?? NO_CHAT;
      const r = chatStep(prev, s.ended ? null : s.agent ?? null);
      if (r.log === prev) continue;
      const id = s.id;
      // A message from the bar marked its own start (sendToAgent); any other turn starts where the terminal is now.
      if (r.started && prev.pending === null) live.current.get(id)?.markTurn();
      setChatLog(id, r.log);
      const key = r.ended;
      if (key !== null) setTimeout(() => {
        const cur = chatLogs.current.get(id);
        const text = live.current.get(id)?.turnText();
        if (!cur || !text) return;
        const next = chatReply(cur, key, text);
        if (next !== cur) setChatLog(id, next);
      }, 250);
    }
  }, [sessions]);

  useEffect(() => {
    if (sessions === null || !mini.sidebar) return;
    const entries = sidebarEntries(sessions, activeId, unseen);
    const json = JSON.stringify(entries);
    if (json === published.current) return;
    published.current = json;
    mini.sidebar.set(entries).catch(() => { published.current = ""; });
  }, [sessions, activeId, unseen]);
  useEffect(() => {
    if (!mini.sidebar) return;
    const offs = [
      mini.sidebar.on("activate", ({ id }) => { if (sessionsRef.current.some((s) => s.id === id)) { select(id); return { shown: true }; } return { shown: false }; }),
      mini.sidebar.on("close", async ({ id }) => ({ closed: await close(id) })),
    ];
    return () => offs.forEach((f) => f());
  }, [select, close]);

  const active = sessions?.find((s) => s.id === activeId);
  const tab = tabs.find((t) => t.key === activeTab);
  const viewChat = (id: string, chat: boolean) => {
    if (chatOn.has(id) === chat) return;
    const next = new Set(chatOn);
    if (chat) { next.add(id); setBarFocus((n) => n + 1); } else { next.delete(id); activeLive()?.focus(); }
    setChatOn(next);
  };
  const handoff = (id: string) => {
    const v = sessionsRef.current.find((x) => x.id === id);
    const log = chatLogs.current.get(id);
    if (!v?.agent || !log) return;
    void mini.intents.send(handoffIntent(log, v.agent.label, v.cwd)).then((r) => { if (!r.ok && r.status === "error" && r.error) mini.ui.toastError(r.error.message); }).catch((e) => mini.ui.toastError(explain(e)));
  };
  const barAgent = agentBarOn && active && !active.ended && !ended.has(active.id) ? active.agent : undefined;
  const chatRect = barAgent && active && tab && chatOn.has(active.id) ? rects(tab.layout).get(active.id) : undefined;
  // The bar knows the pane: a dry run of one of Terminal's actions, drawn while the person arrows onto it in the command bar.
  const dryRun = useBarDryRun(() => ({
    sessions: sessions === null ? null : sessionsRef.current, tabs: tabsRef.current, activeTab: activeTabRef.current, activeId: activeRef.current, profiles: profilesRef.current,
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
    const epoch = pasteScope.current;
    const samePane = () => pasteScope.current === epoch && target === activeLive();
    try { await target.pasteFromClipboard(); }
    catch { if (samePane()) mini.ui.toast(OS === "mac" ? "Press ⌘V to paste" : "Press Ctrl+Shift+V to paste"); }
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
    if (!s.accepting) { mini.ui.toast(s.ended ? "This shell has ended: nothing was pasted" : "Not connected to this shell: nothing was pasted"); return; }
    const pasted = await s.pasteText(plan.text);
    if (live.current.get(id) !== s) return;
    s.focus();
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

  // ---- the agent bar: both go to the session the bar was drawn for, and only while it is still the one in front.
  const barSession = (id: string) => (activeRef.current === id && lookingRef.current ? live.current.get(id) : undefined);
  const sendToAgent = (id: string, text: string): boolean => {
    const s = barSession(id);
    // The turn this message starts is marked from here, before the agent prints anything about it.
    const log = chatLogs.current.get(id) ?? NO_CHAT;
    if (s?.accepting && !chatInTurn(log)) s.markTurn();
    if (s?.sendMessage(text)) { setChatLog(id, chatNote(log, text)); return true; }
    mini.ui.toast(!s || s.ended ? "This terminal has ended: nothing was sent" : "Not connected to this terminal: nothing was sent");
    return false;
  };
  const agentAction = (id: string, action: BarAction) => {
    const s = barSession(id);
    if (!s?.accepting) { mini.ui.toast("Not connected to this terminal: nothing was sent"); return; }
    s.type(action.keys);
    activityRefresh();
    if (action.id !== "stop" && !chatOn.has(id)) s.focus();
  };

  const empty = sessions !== null && sessions.length === 0;
  const actions = (
    <>
      {tab?.broadcast && <span class="bcast" title="Typing goes to every pane of this tab">Broadcast</span>}
      <IconButton icon="agent" label="Ask the agent about the selection" onClick={askAgent} disabled={!hasSelection} color={hasSelection ? "var(--agent)" : undefined} />
      {copyCall && selCall && <IconButton icon="term" label="Open the selected mini call line in Mini's bar. Nothing runs until you confirm there." onClick={openSelectedCall} />}
      <IconButton icon="search" label={`Find in this session (${sk("find")})`} onClick={openFind} disabled={!activeId} />
      <IconButton icon="history" label="Command history (Ctrl+Alt+R)" onClick={() => (histOpen ? closeHistory() : openHistory())} disabled={!activeId} />
      <IconButton icon="zap" label={`Snippets (${sk("snippets")})`} onClick={() => (snipOpen ? setSnipOpen(null) : openSnippets())} disabled={!activeId} />
      <IconButton icon="columns" label={`Split right (${sk("splitRight")})`} onClick={() => void newSession({ split: "row" })} disabled={busy || !activeId} />
      {tab && panes(tab.layout).length > 1 && <IconButton icon="window" label="Unsplit: keep this pane here and move the others to their own tabs" onClick={() => unsplitTab(tab.key)} />}
    </>
  );

  // Tabs with the same name get their place in the row after it ("shell 2"), so 19 restored shells are told apart.
  const labelSeen = new Map<string, number>();
  const labelTotal = new Map<string, number>();
  for (const t of tabs) labelTotal.set(tabLabel(t), (labelTotal.get(tabLabel(t)) ?? 0) + 1);
  const tabBar = (
    <div class="tabs" data-mini-region="tab-bar" data-mini-region-label="Tab bar">
      <div ref={tabStripRef} class="tab-strip" role="tablist" aria-label="Terminal tabs" onScroll={edgeCue}
        onWheel={(e) => { const el = e.currentTarget as HTMLElement; if (!e.deltaX && e.deltaY && el.scrollWidth > el.clientWidth) { el.scrollLeft += e.deltaY; e.preventDefault(); } }}>
      {tabs.map((t, i) => {
        const name = tabLabel(t);
        const nth = (labelSeen.get(name) ?? 0) + 1;
        labelSeen.set(name, nth);
        const dup = (labelTotal.get(name) ?? 0) > 1 ? nth : 0;
        const ids = panes(t.layout);
        const views = ids.map((id) => sessions?.find((s) => s.id === id));
        const state = views.some((v) => dotState(v) === "failed") ? "failed" : views.some((v) => dotState(v) === "busy") ? "busy" : views.every((v) => dotState(v) === "ended") ? "ended" : "idle";
        const bell = ids.some((id) => bells.has(id));
        const ta = tabAgent(ids.map((id, k) => ({ agent: views[k]?.agent, unseen: unseen.has(id) })));
        return (
          <div key={t.key} role="tab" tabIndex={0} aria-selected={t.key === activeTab} class={`tab ${state}${bell ? " bell" : ""}${t.broadcast ? " bc" : ""}${ta ? ` agent-${ta.status}` : ""}`}
            draggable onDragStart={() => { dragTab.current = i; }} onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); if (dragTab.current !== null) setTabs(moveTab(tabsRef.current, dragTab.current, i)); dragTab.current = null; }}
            onClick={() => setTabs(tabsRef.current, t.key)}
            onDblClick={() => setRenaming({ key: t.key, value: tabLabel(t) })}
            onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); void closeTab(t.key); } }}
            onContextMenu={(e) => { e.preventDefault(); setTabMenu({ x: e.clientX, y: e.clientY, key: t.key }); }}
            onKeyDown={(e) => {
              if (e.key === "Enter") setTabs(tabsRef.current, t.key);
              if (e.key === "F2") setRenaming({ key: t.key, value: tabLabel(t) });
              if (e.altKey && e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); setTabs(moveTab(tabsRef.current, i, i + (e.key === "ArrowLeft" ? -1 : 1))); }
            }}
            title={`${tabLabel(t)}${ids.length > 1 ? ` · ${ids.length} panes` : ""}${ta ? ` · ${ta.tip}` : ""}`}>
            {ta
              ? <>
                  <span class="tagent" role="img" aria-label={ta.agent.label} title={ta.agent.label}>{ta.agent.mark}</span>
                  {ta.status !== "idle" && (
                    <span class={`tstat ${ta.status}`} role="img" aria-label={ta.text} title={ta.tip}>
                      {ta.status === "done" ? <Icon name="check" size={11} /> : ta.status === "failed" ? <Icon name="warn" size={11} /> : ta.status === "cancelled" ? <Icon name="stop" size={11} /> : null}
                    </span>
                  )}
                </>
              : <span class="dot" aria-hidden="true" />}
            {renaming?.key === t.key ? (
              <input class="tabname" autoFocus value={renaming.value} aria-label="Tab name" onClick={(e) => e.stopPropagation()}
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
                  else { setRenaming(null); if (activeTabRef.current === t.key) activeLive()?.focus(); }
                }}
                onBlur={(e) => {
                  if (renameComposition.current === e.currentTarget) { renameComposition.current = null; return; }
                  void commitRename(t.key, e.currentTarget.value, false);
                }} />
            ) : <span class="tlabel">{name}{dup > 0 && <span class="tdup"> {dup}</span>}</span>}
            {ids.length > 1 && <span class="tcount">{ids.length}</span>}
            <button type="button" class="tclose" aria-label={`Close ${tabLabel(t)}`} onClick={(e) => { e.stopPropagation(); void closeTab(t.key); }}><Icon name="x" size={11} /></button>
          </div>
        );
      })}
      </div>
      <IconButton icon="plus" label={`New tab (${sk("newTab")})`} onClick={() => void newSession()} disabled={busy} />
      <IconButton icon="down" label="New tab from a profile" onClick={(e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setNewMenu({ x: r.left, y: r.bottom + 4 }); }} disabled={busy} />
      {busy && <Spinner />}
      <span style={{ flex: 1 }} />
      <span class="acts" data-mini-region="tab-bar/actions" data-mini-region-label="Tab bar actions">{actions}</span>
    </div>
  );

  const menuTab = tabMenu ? tabs.find((t) => t.key === tabMenu.key) : undefined;

  return (
    <div ref={rootRef} class="term mini-root" style={{ gap: 0 }}>
      <div class="main">
        {tabBar}
        {error && <div class="banner" data-mini-region="banner" data-mini-region-label="Error banner"><ErrorNote error={error} /></div>}
        {/* The screen itself stays "off" for the layout editor (xterm places its panes); this frame names it for pointing. */}
        <div class="screen-area" data-mini-region="screen" data-mini-region-label="Terminal screen">
          <div class={`screen${tab?.broadcast ? " broadcasting" : ""}`} data-mini-region="off" ref={screen} onClick={(e) => activeId && !find.open && !histOpen && !snipOpen && !(e.target as Element | null)?.closest?.(".agentchat") && live.current.get(activeId)?.focus()}>
            {tab && dividers(tab.layout).map((d) => (
              <div key={d.path} data-divider-path={d.path} class={`divider ${d.dir}`} role="separator" aria-orientation={d.dir === "row" ? "vertical" : "horizontal"} aria-valuenow={Math.round(d.ratio * 100)}
                style={d.dir === "row"
                  ? { left: `calc(${d.at * 100}% - 2px)`, top: `${d.span.y * 100}%`, height: `${d.span.h * 100}%` }
                  : { top: `calc(${d.at * 100}% - 2px)`, left: `${d.span.x * 100}%`, width: `${d.span.w * 100}%` }}
                onPointerDown={startDrag(d)} onDblClick={() => setTabs(tabsRef.current.map((x) => (x.key === tab.key ? { ...x, layout: equalize(x.layout) } : x)))} />
            ))}
            {find.open && activeId && <FindBar state={find} focusTick={findTick} onChange={changeFind} onStep={stepFind} onClose={closeFind} />}
            {histOpen && activeId && <HistoryPicker search={searchHistory} ended={!!active?.ended} onPick={(command) => pickHistory(histOpen, command)} onClose={closeHistory} />}
            {snipOpen && activeId && <SnippetPicker snippets={snippets} ended={!!active?.ended} draft={snipOpen.draft} onPick={(text, run) => pickSnippet(snipOpen, text, run)} onSave={saveSnippets} onClose={() => { setSnipOpen(null); activeLive()?.focus(); }} />}
            {sessions === null && !error && <div class="overlay"><Spinner size={16} /></div>}
            {dryRun && <BarDryRunView run={dryRun} gap={GAP} />}
            {barAgent && active && chatRect && (
              // Placed like the pane it covers (live.ts `place`); the terminal keeps running underneath.
              <AgentChat key={`chat-${active.id}`} agent={barAgent} log={chatLogs.current.get(active.id) ?? NO_CHAT}
                style={{ left: `calc(${chatRect.x * 100}% + ${chatRect.x > 0 ? GAP : 0}px)`, top: `calc(${chatRect.y * 100}% + ${chatRect.y > 0 ? GAP : 0}px)`, width: `calc(${chatRect.w * 100}% - ${chatRect.x > 0 ? GAP : 0}px)`, height: `calc(${chatRect.h * 100}% - ${chatRect.y > 0 ? GAP : 0}px)` }}
                canStop={barActions(barAgent).some((x) => x.id === "stop" && x.keys === "\x1b")}
                onLink={(url) => { void mini.intents.send({ intent: "open.url", data: linkData(url, active.id, sessionsRef.current) }).then((r) => { if (!r.ok && r.status === "error" && r.error) mini.ui.toastError(r.error.message); }).catch(() => {}); }}
                onCopy={(text) => { void copyToClipboard(text).then((ok) => (ok ? mini.ui.toast("Copied") : mini.ui.toastError("Could not copy"))); }}
                onRetry={canMessage(barAgent) ? (text) => { sendToAgent(active.id, text); } : undefined}
                onEdit={(text) => setBarDraft((d) => ({ text, tick: d.tick + 1 }))}
                onHandoff={agent === false ? undefined : () => handoff(active.id)} onTerminal={() => viewChat(active.id, false)} />
            )}
            {sessions !== null && tab && [...rects(tab.layout)].filter(([id]) => ended.has(id)).map(([id, r]) => (
              // Placed like a live pane (live.ts `place`); the card sits on the terminal surface where the shell was.
              <section key={`ended-${id}`} class="overlay" aria-label="Session ended" data-ended-pane={id}
                style={{ zIndex: 1, inset: "auto", left: `calc(${r.x * 100}% + ${r.x > 0 ? GAP : 0}px)`, top: `calc(${r.y * 100}% + ${r.y > 0 ? GAP : 0}px)`, width: `calc(${r.w * 100}% - ${r.x > 0 ? GAP : 0}px)`, height: `calc(${r.h * 100}% - ${r.y > 0 ? GAP : 0}px)` }}>
                <EmptyPanel icon="term" level={2} title="Session ended"
                  body={places.current[id]
                    ? `This shell stopped when Mini quit or while Terminal was closed. A new session opens in ${places.current[id].cwd}.`
                    : "This shell stopped when Mini quit or while Terminal was closed. Nothing was restarted."}
                  actions={<>
                    <Button kind="primary" icon="plus" disabled={busy} onClick={() => void newSession({ into: id, cwd: places.current[id]?.cwd, name: places.current[id]?.name })}>New session</Button>
                    <Button disabled={busy} onClick={() => void close(id)}>Close pane</Button>
                  </>} />
              </section>
            ))}
            {(empty || (sessions !== null && !activeId && !busy)) && !(tab && panes(tab.layout).some((id) => ended.has(id))) && (
              <div class="overlay" style={{ zIndex: 2 }}>
                <EmptyPanel icon="term" level={2} title={error ? "Terminal can't start" : "No terminal sessions"}
                  body={error ? undefined : "Start a shell in your workspace folder. It keeps running if you close this view."}
                  actions={<Button kind="primary" icon="plus" disabled={busy} onClick={() => void newSession()}>New session</Button>}>
                  {!error && <><Kbd>{sk("newTab")}</Kbd> tab <Kbd>{sk("splitRight")}</Kbd> split <Kbd>{MOD}F</Kbd> find <Kbd>{sk("snippets")}</Kbd> snippets <Kbd>{sk("askAgent")}</Kbd> ask the agent</>}
                </EmptyPanel>
              </div>
            )}
          </div>
          {barAgent && active && (
            <AgentBar key={active.id} agent={barAgent} focusTick={barFocus} shortcut={sk("agentBar")}
              chat={!!chatRect} draft={barDraft} onView={(chat) => viewChat(active.id, chat)}
              onSend={(text) => sendToAgent(active.id, text)} onAction={(action) => agentAction(active.id, action)} onLeave={() => { if (!chatRect) activeLive()?.focus(); }} />
          )}
        </div>
      </div>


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
          <pre class="pastepre">{pastePreview(pasteAsk.text)}</pre>
        </Dialog>
      )}

      {profilesOpen && (profilesState === "ready"
        ? <ProfileDialog profiles={profiles} os={OS} onSave={saveProfiles} onClose={() => setProfilesOpen(false)} />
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

      {newMenu && (
        <Popover x={newMenu.x} y={newMenu.y} width={260} onClose={() => setNewMenu(null)} label="New tab from a profile">
          {profiles.map((p) => <MenuItem key={p.id} icon="term" onClick={() => { setNewMenu(null); void newSession({ profile: p.id }); }}>{p.name}</MenuItem>)}
          {profiles.length > 1 && <MenuSep />}
          {profiles.map((p) => p.id !== DEFAULT_PROFILE.id && <MenuItem key={`s-${p.id}`} icon="columns" onClick={() => { setNewMenu(null); void newSession({ profile: p.id, split: "row" }); }}>Split right: {p.name}</MenuItem>)}
          <MenuSep />
          <MenuItem icon="gear" onClick={() => { setNewMenu(null); setProfilesOpen(true); }}>Manage profiles…</MenuItem>
          <MenuItem icon="zap" onClick={() => { setNewMenu(null); setAgentsOpen(true); }}>Agent commands…</MenuItem>
        </Popover>
      )}

      {tabMenu && menuTab && (
        <Popover x={tabMenu.x} y={tabMenu.y} width={260} onClose={() => setTabMenu(null)} label="Tab menu">
          <MenuItem icon="edit" onClick={() => { setTabMenu(null); setRenaming({ key: menuTab.key, value: tabLabel(menuTab) }); }} shortcut="F2">Rename…</MenuItem>
          <MenuItem icon="columns" onClick={() => { setTabMenu(null); setTabs(tabsRef.current, menuTab.key); void newSession({ split: "row" }); }} shortcut={sk("splitRight")}>Split right</MenuItem>
          <MenuItem icon="split" onClick={() => { setTabMenu(null); setTabs(tabsRef.current, menuTab.key); void newSession({ split: "col" }); }} shortcut={sk("splitDown")}>Split down</MenuItem>
          {panes(menuTab.layout).length > 1 && <MenuItem icon="window" onClick={() => { setTabMenu(null); unsplitTab(menuTab.key); }} sub="panes move to their own tabs">Unsplit</MenuItem>}
          {panes(menuTab.layout).length > 1 && <MenuItem icon="grid" onClick={() => { setTabMenu(null); setTabs(tabsRef.current.map((x) => (x.key === menuTab.key ? { ...x, layout: equalize(x.layout) } : x))); }}>Even out panes</MenuItem>}
          <MenuItem icon="speaker" onClick={() => { setTabMenu(null); toggleBroadcast(menuTab.key); }} shortcut={sk("broadcast")}>{menuTab.broadcast ? "Stop broadcasting input" : "Broadcast input to all panes"}</MenuItem>
          <MenuItem icon="download" onClick={() => { setTabMenu(null); void exportSession(menuTab.focus); }} shortcut={sk("export")}>Export output…</MenuItem>
          <MenuSep />
          <MenuItem icon="x" onClick={() => { setTabMenu(null); void closeTab(menuTab.key); }}>{panes(menuTab.layout).length > 1 ? `Close tab (${panes(menuTab.layout).length} sessions)` : "Close tab"}</MenuItem>
        </Popover>
      )}

      {menu && (
        <Popover x={menu.x} y={menu.y} width={Math.min(300, Math.max(0, window.innerWidth - 16))} onClose={() => setMenu(null)} label="Terminal menu">
          <MenuItem icon="copy" onClick={doCopy} shortcut={OS === "mac" ? "⌘C" : "Ctrl+Shift+C"}>{selectionRef.current ? "Copy" : "Copy (nothing selected)"}</MenuItem>
          <MenuItem icon="doc" onClick={doPaste} shortcut={OS === "mac" ? "⌘V" : "Ctrl+Shift+V"}>Paste</MenuItem>
          <MenuItem icon="search" onClick={() => { setMenu(null); openFind(); }} shortcut={`${MOD}F`}>Find…</MenuItem>
          <MenuItem icon="history" onClick={() => { setMenu(null); openHistory(); }} shortcut="Ctrl+Alt+R">Command history…</MenuItem>
          <MenuItem icon="zap" onClick={() => { setMenu(null); openSnippets(); }} shortcut={sk("snippets")}>Snippets…</MenuItem>
          {selectionRef.current.trim() && <MenuItem icon="plus" onClick={() => { setMenu(null); openSnippets(selectionRef.current.trim()); }}>Save selection as snippet…</MenuItem>}
          {copyCall && selCall && <MenuItem icon="term" onClick={openSelectedCall} sub="Nothing runs until you confirm there">Open in Mini's bar</MenuItem>}
          <MenuSep />
          <MenuItem icon="columns" onClick={() => { setMenu(null); void newSession({ split: "row" }); }} shortcut={sk("splitRight")}>Split right</MenuItem>
          <MenuItem icon="split" onClick={() => { setMenu(null); void newSession({ split: "col" }); }} shortcut={sk("splitDown")}>Split down</MenuItem>
          {tab && panes(tab.layout).length > 1 && <MenuItem icon="window" onClick={() => { setMenu(null); unsplitTab(tab.key); }} sub="other panes move to their own tabs">Unsplit</MenuItem>}
          <MenuItem icon="download" onClick={() => { setMenu(null); void exportSession(); }} shortcut={sk("export")}>Export output…</MenuItem>
          <MenuItem icon="x" onClick={() => { setMenu(null); activeLive()?.clear(); activeLive()?.focus(); }} shortcut={`${MOD}K`}>Clear scrollback</MenuItem>
          <MenuItem icon="agent" agent onClick={() => { setMenu(null); askAgent(); }} shortcut={sk("askAgent")} sub={agent === false ? "not installed" : undefined}>Explain this error</MenuItem>
          {activeId && <><MenuSep /><MenuItem icon="x" onClick={() => { setMenu(null); void close(activeId); }} shortcut={sk("closePane")}>Close this pane</MenuItem></>}
        </Popover>
      )}
    </div>
  );
}
