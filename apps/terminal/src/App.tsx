import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { PtySession, mini } from "@mini/sdk";
import { Button, Checkbox, Dialog, ErrorNote, Icon, IconButton, MenuItem, Popover, Spinner, inShell } from "@mini/kit";
import { FIND_CLOSED, FindBar, type FindState } from "./FindBar";
import { CommandHistory } from "./history";
import { HistoryPicker } from "./HistoryPicker";
import { watchDpr } from "./dpr";
import { fontsReady } from "./fonts";
import { shortcutFor, type Shortcut } from "./keys";
import { LiveSession, copyToClipboard, debounce, type LiveHooks } from "./live";
import { lineCount, pastePreview } from "./paste";
import { PtyLink } from "./ptylink";
import { SessionView, endedAlert, explainIntent, orderSessions, sidebarEntries, subline } from "./sessions";
import { fontStack, osOf, readSettings, zoomFont, type TermSettings } from "./settings";

const AGENT_APP = "dev.mini.agent";
const OS = osOf(typeof navigator === "undefined" ? "" : navigator.platform, typeof navigator === "undefined" ? "" : navigator.userAgent);
const MOD = OS === "mac" ? "⌘" : "Ctrl+Shift+";

const sameSessions = (a: SessionView[], b: SessionView[]) =>
  a.length === b.length && a.every((x, i) => x.id === b[i]!.id && x.ended === b[i]!.ended && x.exitCode === b[i]!.exitCode && x.title === b[i]!.title && x.pid === b[i]!.pid && x.cwd === b[i]!.cwd);

function explain(e: unknown): string {
  const code = (e as { code?: string })?.code;
  const msg = (e as { message?: string })?.message ?? String(e);
  if (code === "capability_not_granted" || code === "capability_not_declared") return "Terminal is not allowed to run shells. Allow “Run shell sessions” for Terminal in Settings › Apps.";
  if (code === "unsupported_role") return "This Mini host cannot run terminals (it needs to run on your computer).";
  if (code === "network_error") return "Can't reach Mini right now. Is it still running?";
  return msg;
}

export function App() {
  const [sessions, setSessions] = useState<SessionView[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selection, setSelection] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [agent, setAgent] = useState<boolean | null>(null);
  const [width, setWidth] = useState(9999);
  const [find, setFind] = useState<FindState>(FIND_CLOSED);
  const [findTick, setFindTick] = useState(0);
  const [pasteAsk, setPasteAsk] = useState<{ text: string; done(ok: boolean): void } | null>(null);
  const [neverAsk, setNeverAsk] = useState(false);
  const [histOpen, setHistOpen] = useState(false);
  // One history for every session in this view, in memory only (see history.ts for why it is never stored).
  const history = useRef(new CommandHistory()).current;
  const searchHistory = useCallback((q: string) => history.search(q), [history]);
  const settingsRef = useRef<TermSettings>(readSettings(mini.settings));
  const findRef = useRef<FindState>(FIND_CLOSED);
  findRef.current = find;
  const screen = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const live = useRef(new Map<string, LiveSession>());
  const activeRef = useRef<string | null>(null);
  const lookingRef = useRef(true);
  const sessionsRef = useRef<SessionView[]>([]);
  const compact = width < 700 || mini.view.slot === "dock";
  sessionsRef.current = sessions ?? [];

  const hooks = useCallback((): LiveHooks => ({
    onSelection: (t) => setSelection(t),
    onContextMenu: (x, y) => setMenu({ x, y }),
    onAskAgent: () => askAgent(),
    onCopied: (ok) => mini.ui.toast(ok ? "Copied" : "Could not copy"),
    onExit: (code, id) => {
      void refresh();
      // Ended while Terminal was not on screen (AK18): the host may show an alert in the top bar, if the manifest's trigger allows it.
      const alert = endedAlert(sessionsRef.current.find((s) => s.id === id), code, Date.now(), lookingRef.current);
      if (alert) void mini.activities.trigger(alert.name, alert.data, alert.fallback).catch(() => {});
    },
    onFind: () => openFind(),
    onFindStep: (d) => stepFind(d),
    onZoom: (step) => zoom(step),
    onConfirmPaste: (text) => new Promise<boolean>((done) => { setNeverAsk(false); setPasteAsk({ text, done }); }),
    onLink: (uri) => { void mini.intents.send({ intent: "open.url", data: { url: uri } }).then((r) => { if (!r.ok && r.status === "error" && r.error) mini.ui.toast(r.error.message); }).catch(() => {}); },
    onFindResults: (index, count) => setFind((f) => (f.open ? { ...f, index, count } : f)),
    onHistory: () => openHistory(),
    onCommand: (line) => history.add(line),
  }), []);

  const newLive = useCallback((): LiveSession => new LiveSession(screen.current!, { dark: mini.theme === "dark", settings: settingsRef.current, os: OS, hooks: hooks() }), [hooks]);
  const link = (id: string) => new PtyLink(mini.wsUrl(`/api/v1/ws/pty/${encodeURIComponent(id)}`));

  const show = useCallback((id: string | null) => {
    activeRef.current = id; setActiveId(id); setSelection(""); setHistOpen(false);
    for (const [k, s] of live.current) if (k !== id) s.hide();
    if (id) live.current.get(id)?.show();
  }, []);

  /** Attach (or reattach) to a host session: the host replays its scrollback on connect. */
  const attach = useCallback((id: string) => {
    if (live.current.has(id) || !screen.current) return live.current.get(id);
    const s = newLive();
    s.bind(id, link(id));
    live.current.set(id, s);
    return s;
  }, [newLive]);

  const refresh = useCallback(async () => {
    try {
      const list = await mini.pty.list();
      const ordered = orderSessions(list as PtySession[]);
      // The 8 s poll usually finds nothing new: keep the same array so the view does not re-render for nothing.
      setSessions((cur) => (cur && sameSessions(cur, ordered) ? cur : ordered));
      const ids = new Set(ordered.map((s) => s.id));
      const activeRemoved = activeRef.current !== null && !ids.has(activeRef.current);
      for (const [id, s] of live.current) if (!ids.has(id)) { s.dispose(); live.current.delete(id); }
      if (activeRemoved) {
        const next = ordered.find((s) => !s.ended) ?? ordered[0];
        if (next) attach(next.id);
        show(next?.id ?? null);
      }
      for (const v of ordered) { const s = live.current.get(v.id); if (s && v.ended && !s.ended) { s.ended = true; } }
      setError(null);
      return ordered;
    } catch (e) { setError(explain(e)); setSessions((c) => c ?? []); return null; }
  }, [attach, show]);

  const newSession = useCallback(async (opts: { cwd?: string } = {}): Promise<string | null> => {
    if (!screen.current) return null;
    setBusy(true);
    const s = newLive();
    try {
      s.show();
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      s.safeFit();
      const created = await mini.pty.spawn({ cols: s.term.cols, rows: s.term.rows, ...(opts.cwd ? { cwd: opts.cwd } : {}) });
      s.bind(created.id, link(created.id));
      live.current.set(created.id, s);
      await refresh();
      show(created.id);
      return created.id;
    } catch (e) {
      s.dispose();
      setError(explain(e));
      return null;
    } finally { setBusy(false); }
  }, [newLive, refresh, show]);

  const select = useCallback((id: string) => { if (!live.current.has(id)) attach(id); show(id); }, [attach, show]);

  const close = useCallback(async (id: string) => {
    try { await mini.pty.kill(id); } catch (e) { setError(explain(e)); return false; }
    live.current.get(id)?.dispose(); live.current.delete(id);
    const rest = await refresh();
    if (activeRef.current === id) { const next = rest?.find((s) => s.id !== id)?.id ?? null; if (next) select(next); else show(null); }
    return true;
  }, [refresh, select, show]);

  const askAgent = useCallback(() => {
    const id = activeRef.current;
    const s = id ? live.current.get(id) : undefined;
    const text = s?.term.getSelection() ?? "";
    if (!text.trim()) { mini.ui.toast("Select some terminal output first"); return; }
    const title = sessionsRef.current.find((x) => x.id === id)?.title ?? "terminal";
    // Through intents: the shell picks the handler (the Agent, or another app that answers ask.agent).
    void mini.intents.send(explainIntent(text, title)).then((r) => { if (!r.ok && r.status === "error" && r.error) mini.ui.toast(r.error.message); }).catch((e) => mini.ui.toast(explain(e)));
  }, []);

  // ---- find in output (xterm search addon)
  const activeLive = () => (activeRef.current ? live.current.get(activeRef.current) : undefined);
  const runFind = (f: FindState, dir: 1 | -1 = 1, incremental = false) => {
    const s = activeLive();
    if (!s) return;
    if (!f.query) { s.clearFind(); setFind((x) => ({ ...x, index: -1, count: 0 })); return; }
    const hit = s.find(f.query, { caseSensitive: f.caseSensitive, regex: f.regex }, dir, incremental);
    if (!hit) setFind((x) => ({ ...x, index: -1, count: 0 }));
  };
  const openFind = () => {
    const sel = activeLive()?.term.getSelection() ?? "";
    setFind((f) => {
      const q = sel && !sel.includes("\n") && sel.length < 200 ? sel : f.query;
      const next = { ...f, open: true, query: q };
      if (q && q !== f.query) setTimeout(() => runFind(next, 1, true), 0);
      return next;
    });
    setFindTick((n) => n + 1);
    setHistOpen(false);
  };
  const stepFind = (dir: 1 | -1) => {
    if (!findRef.current.open) { openFind(); return; }
    runFind(findRef.current, dir);
  };
  const closeFind = () => { activeLive()?.clearFind(); setFind((f) => ({ ...f, open: false, index: -1, count: 0 })); activeLive()?.focus(); };
  const changeFind = (patch: Partial<FindState>) => {
    const next = { ...findRef.current, ...patch };
    setFind(next);
    runFind(next, 1, "query" in patch);
  };

  // ---- command history (Ctrl+Alt+R): insert a line typed earlier
  const openHistory = () => {
    if (!activeRef.current) return;
    if (findRef.current.open) { activeLive()?.clearFind(); setFind((f) => ({ ...f, open: false, index: -1, count: 0 })); }
    setHistOpen(true);
  };
  const closeHistory = () => { setHistOpen(false); activeLive()?.focus(); };
  const pickHistory = (command: string) => {
    setHistOpen(false);
    activeLive()?.insert(command);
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

  const shortcut = (sc: Shortcut) => {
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
      default: break;
    }
  };

  // ---- boot
  useEffect(() => {
    let dead = false, ready = false, initialized = false, initializing = false;
    const update = async () => {
      if (!ready || dead) return;
      if (initialized) { await refresh(); return; }
      if (initializing) return;
      initializing = true;
      try {
        const list = await refresh();
        if (dead || !list) return;
        initialized = true;
        if (activeRef.current) return;
        const want = (mini.view.params as { sessionId?: string } | undefined)?.sessionId;
        const first = list.find((s) => s.id === want) ?? list.find((s) => !s.ended) ?? list[0];
        if (first) select(first.id); else await newSession();
      } finally { initializing = false; }
    };
    void (async () => {
      // Fonts first: xterm measures its cells when it opens, and a late font changes the grid under a running shell.
      await fontsReady(fontStack(settingsRef.current.fontFamily, OS), settingsRef.current.fontSize);
      ready = true;
      await update();
    })();
    mini.actions.list().then((l) => setAgent(l.some((a: any) => a.appId === AGENT_APP))).catch(() => setAgent(null));
    const offTheme = mini.on("theme", (t) => live.current.forEach((s) => s.setTheme(t === "dark")));
    const offSettings = mini.on("settings", () => {
      const next = readSettings(mini.settings);
      const prev = settingsRef.current;
      settingsRef.current = next;
      live.current.forEach((s) => s.apply(next));
      if (next.fontFamily !== prev.fontFamily) void fontsReady(fontStack(next.fontFamily, OS), next.fontSize).then(() => live.current.forEach((s) => s.apply(next)));
    });
    const offDpr = watchDpr(window, () => live.current.forEach((s) => s.dprChanged()));
    // A view that is not on screen stops painting (and gives its GL context back); output keeps being parsed.
    const offVis = mini.on("visibility", (v) => { lookingRef.current = !!v; const s = live.current.get(activeRef.current ?? ""); if (v) { void update(); s?.show(); } else s?.hide(); });
    const poll = setInterval(() => { void update(); }, 8000);
    // Refit after the size settles (a drag fires this every frame); xterm keeps its canvas until then, so nothing stretches.
    const ro = new ResizeObserver((entries) => { for (const e of entries) if (e.target === rootRef.current) setWidth(e.contentRect.width); live.current.get(activeRef.current ?? "")?.scheduleFit(); });
    if (rootRef.current) ro.observe(rootRef.current);
    if (screen.current) ro.observe(screen.current);
    const offStart = mini.handle("terminal.start.v1", async (input: { cwd?: string } | undefined) => {
      const id = await newSession({ cwd: input?.cwd });
      if (!id) throw new Error(error ?? "Could not start a session");
      return { sessionId: id };
    });
    // Top-bar action "Clear" (AK17): clears the visible screen of the active session.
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
    // Shortcuts pressed outside the terminal (the terminal's own key handler already took the others and marked them handled).
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const sc = shortcutFor(e, OS, false);
      if (sc && sc !== "copy" && sc !== "paste") { e.preventDefault(); shortcut(sc); }
    };
    window.addEventListener("keydown", key);
    return () => { dead = true; offTheme(); offSettings(); offDpr(); saveFont.flush(); offVis(); offStart(); offClear(); offOut(); clearInterval(poll); ro.disconnect(); window.removeEventListener("keydown", key); live.current.forEach((s) => s.dispose()); live.current.clear(); };
  }, []);

  // Mini's sidebar lists the running sessions (shell.sidebar); clicking one shows it here, × ends it.
  const published = useRef("");
  useEffect(() => {
    if (sessions === null || !mini.sidebar) return;
    const entries = sidebarEntries(sessions, activeId);
    const json = JSON.stringify(entries);
    if (json === published.current) return;
    published.current = json;
    mini.sidebar.set(entries).catch(() => { published.current = ""; });
  }, [sessions, activeId]);
  useEffect(() => {
    if (!mini.sidebar) return;
    const offs = [
      mini.sidebar.on("activate", ({ id }) => { if (sessionsRef.current.some((s) => s.id === id)) { select(id); return { shown: true }; } return { shown: false }; }),
      mini.sidebar.on("close", async ({ id }) => ({ closed: await close(id) })),
    ];
    return () => offs.forEach((f) => f());
  }, [select, close]);

  const active = sessions?.find((s) => s.id === activeId);
  useEffect(() => { try { mini.ui?.setTitle?.(active?.title || "Terminal", "Terminal"); } catch { /* the title is a nicety */ } }, [active?.title]);
  useEffect(() => { if (activeId) requestAnimationFrame(() => live.current.get(activeId)?.safeFit()); }, [compact, activeId]);

  const doCopy = async () => { setMenu(null); const t = selection || (activeId ? live.current.get(activeId)?.term.getSelection() : "") || ""; if (t) mini.ui.toast((await copyToClipboard(t)) ? "Copied" : "Could not copy"); };
  const doPaste = async () => {
    setMenu(null);
    try { const t = await navigator.clipboard.readText(); if (t && activeId) await live.current.get(activeId)?.pasteText(t); }
    catch { mini.ui.toast(OS === "mac" ? "Press ⌘V to paste" : "Press Ctrl+Shift+V to paste"); }
    if (activeId) live.current.get(activeId)?.focus();
  };

  const empty = sessions !== null && sessions.length === 0;
  const actions = (
    <>
      <IconButton icon="agent" label="Ask the agent about the selection" onClick={askAgent} disabled={!selection.trim()} color={selection.trim() ? "var(--agent)" : undefined} />
      <IconButton icon="search" label="Find in this session" onClick={openFind} disabled={!activeId} />
      <IconButton icon="history" label="Command history (Ctrl+Alt+R)" onClick={() => (histOpen ? closeHistory() : openHistory())} disabled={!activeId} />
      <IconButton icon="plus" label="New terminal session" onClick={() => void newSession()} disabled={busy} />
      <IconButton icon="x" label="Close this session" onClick={() => activeId && void close(activeId)} disabled={!activeId} />
    </>
  );

  return (
    <div ref={rootRef} class="term mini-root" style={{ gap: 0 }}>
      <div class="main">
        {compact ? (
          <div class="tabs" role="tablist" aria-label="Terminal sessions">
            {(sessions ?? []).map((s) => (
              <button type="button" role="tab" key={s.id} class={`tab${s.ended ? " ended" : ""}`} aria-selected={s.id === activeId} onClick={() => select(s.id)}>
                <span class="dot" aria-hidden="true" />{s.title}
              </button>
            ))}
            <span style={{ flex: 1 }} />
            <span class="acts">{actions}</span>
          </div>
        ) : (
          <div class="phead">
            {/* Inside Mini the shell already shows the app's icon and name: only the session is named here. */}
            {!inShell() && <><Icon name="term" size={14} /><span class="crumb">Terminal</span></>}
            {active && <>{!inShell() && <span class="crumb">/</span>}<span class={`session${active.ended ? " ended" : ""}`}><span class="dot" aria-hidden="true" /><span class="name">{active.title}</span></span></>}
            {busy && <Spinner />}
            <span class="grow" />
            <span class="acts">{actions}</span>
          </div>
        )}
        {error && <div class="banner"><ErrorNote error={error} /></div>}
        <div class="screen" ref={screen} onClick={() => activeId && !find.open && !histOpen && live.current.get(activeId)?.focus()}>
          {find.open && activeId && <FindBar state={find} focusTick={findTick} onChange={changeFind} onStep={stepFind} onClose={closeFind} />}
          {histOpen && activeId && <HistoryPicker search={searchHistory} ended={!!active?.ended} onPick={pickHistory} onClose={closeHistory} />}
          {sessions === null && !error && <div class="overlay"><Spinner size={16} /></div>}
          {(empty || (sessions !== null && !activeId && !busy)) && (
            <div class="overlay" style={{ zIndex: 2 }}>
              <div class="studio-empty">
                <div class="se-icon" aria-hidden="true"><Icon name="term" size={20} /></div>
                <h2 class="se-title">{error ? "Terminal can't start" : "No terminal sessions"}</h2>
                {!error && <p class="se-sub">Start a shell in your workspace folder. It keeps running if you close this view.</p>}
                <div class="se-actions">
                  <button type="button" class="se-btn primary" onClick={() => void newSession()} disabled={busy}><Icon name="plus" size={14} />New session</button>
                </div>
                {!error && <p class="se-keys"><span class="kbd">{MOD}F</span> find <span class="kbd">{MOD}K</span> clear <span class="kbd">{OS === "mac" ? "⌘⇧A" : "Ctrl+Shift+A"}</span> ask the agent</p>}
              </div>
            </div>
          )}
        </div>
      </div>

      {!compact && (
        <aside class="side" aria-label="Sessions">
          <div class="head"><span>Sessions</span>{!!sessions?.length && <span class="count">{sessions.length}</span>}<span style={{ flex: 1 }} /><IconButton icon="plus" label="New terminal session" onClick={() => void newSession()} disabled={busy} /></div>
          <div class="list">
            {(sessions ?? []).map((s) => (
              <button type="button" key={s.id} class={`srow${s.ended ? " ended" : ""}`} aria-current={s.id === activeId} onClick={() => select(s.id)}>
                <span class="dot" aria-hidden="true" />
                <span class="t"><b>{s.title}</b><span>{subline(s, s.id === activeId)}</span></span>
                {s.ended && <span class="srow-state">Ended</span>}
              </button>
            ))}
            {empty && <div style={{ padding: "12px 8px", fontSize: "12.5px" }} class="muted">Sessions you start appear here.</div>}
          </div>
        </aside>
      )}

      {pasteAsk && (
        <Dialog
          title={`Paste ${lineCount(pasteAsk.text)} lines?`}
          sub="This shell runs each line as soon as it arrives. Check it first."
          width={520}
          onClose={() => { pasteAsk.done(false); setPasteAsk(null); }}
          footer={(
            <>
              <Checkbox checked={neverAsk} onChange={setNeverAsk} label="Don't ask again" />
              <span style={{ flex: 1 }} />
              <Button onClick={() => { pasteAsk.done(false); setPasteAsk(null); activeLive()?.focus(); }}>Cancel</Button>
              <Button kind="primary" onClick={() => { const p = pasteAsk; setPasteAsk(null); if (neverAsk) void mini.updateSettings({ pasteGuard: false }).catch(() => {}); p.done(true); activeLive()?.focus(); }}>Paste</Button>
            </>
          )}
        >
          <pre class="pastepre">{pastePreview(pasteAsk.text)}</pre>
        </Dialog>
      )}

      {menu && (
        <Popover x={menu.x} y={menu.y} width={Math.min(284, Math.max(0, window.innerWidth - 16))} onClose={() => setMenu(null)} label="Terminal menu">
          <MenuItem icon="copy" onClick={doCopy} shortcut={OS === "mac" ? "⌘C" : "Ctrl+Shift+C"}>{selection ? "Copy" : "Copy (nothing selected)"}</MenuItem>
          <MenuItem icon="doc" onClick={doPaste} shortcut={OS === "mac" ? "⌘V" : "Ctrl+Shift+V"}>Paste</MenuItem>
          <MenuItem icon="search" onClick={() => { setMenu(null); openFind(); }} shortcut={`${MOD}F`}>Find…</MenuItem>
          <MenuItem icon="history" onClick={() => { setMenu(null); openHistory(); }} shortcut="Ctrl+Alt+R">Command history…</MenuItem>
          <MenuItem icon="x" onClick={() => { setMenu(null); activeLive()?.clear(); activeLive()?.focus(); }} shortcut={`${MOD}K`}>Clear scrollback</MenuItem>
          <MenuItem icon="agent" agent onClick={() => { setMenu(null); askAgent(); }} shortcut={OS === "mac" ? "⌘⇧A" : "Ctrl+Shift+A"} sub={agent === false ? "not installed" : undefined}>Explain this error</MenuItem>
        </Popover>
      )}
    </div>
  );
}

