import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { PtySession, mini } from "@mini/sdk";
import { Button, Empty, ErrorNote, Icon, IconButton, MenuItem, Pill, Popover, Spinner } from "@mini/kit";
import { LiveSession, copyToClipboard } from "./live";
import { SessionView, explainIntent, orderSessions, sidebarEntries, subline } from "./sessions";

const AGENT_APP = "dev.mini.agent";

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
  const screen = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const live = useRef(new Map<string, LiveSession>());
  const activeRef = useRef<string | null>(null);
  const sessionsRef = useRef<SessionView[]>([]);
  const compact = width < 700 || mini.view.slot === "dock";
  sessionsRef.current = sessions ?? [];

  const hooks = useCallback((): ConstructorParameters<typeof LiveSession>[2] => ({
    onSelection: (t) => setSelection(t),
    onContextMenu: (x, y) => setMenu({ x, y }),
    onAskAgent: () => askAgent(),
    onCopied: (ok) => mini.ui.toast(ok ? "Copied" : "Could not copy"),
    onExit: () => void refresh(),
  }), []);

  const show = useCallback((id: string | null) => {
    activeRef.current = id; setActiveId(id); setSelection("");
    for (const [k, s] of live.current) if (k !== id) s.hide();
    if (id) live.current.get(id)?.show();
  }, []);

  /** Attach (or reattach) to a host session: the host replays its scrollback on connect. */
  const attach = useCallback((id: string) => {
    if (live.current.has(id) || !screen.current) return live.current.get(id);
    const s = new LiveSession(screen.current, mini.theme === "dark", hooks());
    s.bind(id, mini.pty.connect(id));
    live.current.set(id, s);
    return s;
  }, [hooks]);

  const refresh = useCallback(async () => {
    try {
      const list = await mini.pty.list();
      const ordered = orderSessions(list as PtySession[]);
      setSessions(ordered);
      const ids = new Set(ordered.map((s) => s.id));
      for (const [id, s] of live.current) if (!ids.has(id)) { s.dispose(); live.current.delete(id); if (activeRef.current === id) show(ordered[0]?.id ?? null); }
      for (const v of ordered) { const s = live.current.get(v.id); if (s && v.ended && !s.ended) { s.ended = true; } }
      setError(null);
      return ordered;
    } catch (e) { setError(explain(e)); setSessions((c) => c ?? []); return [] as SessionView[]; }
  }, [show]);

  const newSession = useCallback(async (opts: { cwd?: string } = {}): Promise<string | null> => {
    if (!screen.current) return null;
    setBusy(true);
    const s = new LiveSession(screen.current, mini.theme === "dark", hooks());
    try {
      s.show();
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      s.safeFit();
      const created = await mini.pty.spawn({ cols: s.term.cols, rows: s.term.rows, ...(opts.cwd ? { cwd: opts.cwd } : {}) });
      s.bind(created.id, mini.pty.connect(created.id));
      live.current.set(created.id, s);
      await refresh();
      show(created.id);
      return created.id;
    } catch (e) {
      s.dispose();
      setError(explain(e));
      return null;
    } finally { setBusy(false); }
  }, [hooks, refresh, show]);

  const select = useCallback((id: string) => { if (!live.current.has(id)) attach(id); show(id); }, [attach, show]);

  const close = useCallback(async (id: string) => {
    try { await mini.pty.kill(id); } catch (e) { setError(explain(e)); return; }
    live.current.get(id)?.dispose(); live.current.delete(id);
    const rest = await refresh();
    if (activeRef.current === id) { const next = rest.find((s) => s.id !== id)?.id ?? null; if (next) select(next); else show(null); }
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

  // ---- boot
  useEffect(() => {
    let dead = false;
    void (async () => {
      const list = await refresh();
      if (dead) return;
      const want = (mini.view.params as { sessionId?: string } | undefined)?.sessionId;
      const first = list.find((s) => s.id === want) ?? list.find((s) => !s.ended) ?? list[0];
      if (first) select(first.id); else if (!error) await newSession();
    })();
    mini.actions.list().then((l) => setAgent(l.some((a: any) => a.appId === AGENT_APP))).catch(() => setAgent(null));
    const offTheme = mini.on("theme", (t) => live.current.forEach((s) => s.setTheme(t === "dark")));
    const offVis = mini.on("visibility", (v) => { if (v) { void refresh(); live.current.get(activeRef.current ?? "")?.show(); } });
    const poll = setInterval(() => { void refresh(); }, 8000);
    const ro = new ResizeObserver(([e]) => { setWidth(e!.contentRect.width); live.current.get(activeRef.current ?? "")?.safeFit(); });
    if (rootRef.current) ro.observe(rootRef.current);
    if (screen.current) ro.observe(screen.current);
    const offStart = mini.handle("terminal.start.v1", async (input: { cwd?: string } | undefined) => {
      const id = await newSession({ cwd: input?.cwd });
      if (!id) throw new Error(error ?? "Could not start a session");
      return { sessionId: id };
    });
    const offOut = mini.handle("terminal.output.v1", async (input: { sessionId?: string; lines?: number } | undefined) => {
      const id = input?.sessionId ?? activeRef.current;
      const s = id ? live.current.get(id) : undefined;
      if (!id || !s) throw new Error(id ? `Session ${id} is not open in this view` : "No terminal session is open");
      return { sessionId: id, title: sessionsRef.current.find((x) => x.id === id)?.title ?? id, text: s.text(Math.min(2000, Math.max(1, input?.lines ?? 200))) };
    });
    const key = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "a") { e.preventDefault(); askAgent(); } };
    window.addEventListener("keydown", key);
    return () => { dead = true; offTheme(); offVis(); offStart(); offOut(); clearInterval(poll); ro.disconnect(); window.removeEventListener("keydown", key); live.current.forEach((s) => s.dispose()); live.current.clear(); };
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
      mini.sidebar.on("close", async ({ id }) => { await close(id); return { closed: true }; }),
    ];
    return () => offs.forEach((f) => f());
  }, [select, close]);

  const active = sessions?.find((s) => s.id === activeId);
  useEffect(() => { mini.ui.setTitle("Terminal", active?.title); }, [active?.title]);
  useEffect(() => { if (activeId) requestAnimationFrame(() => live.current.get(activeId)?.safeFit()); }, [compact, activeId]);

  const doCopy = async () => { setMenu(null); const t = selection || (activeId ? live.current.get(activeId)?.term.getSelection() : "") || ""; if (t) mini.ui.toast((await copyToClipboard(t)) ? "Copied" : "Could not copy"); };
  const doPaste = async () => {
    setMenu(null);
    try { const t = await navigator.clipboard.readText(); if (t && activeId) live.current.get(activeId)?.term.paste(t); }
    catch { mini.ui.toast("Press ⌘V to paste"); }
    if (activeId) live.current.get(activeId)?.focus();
  };

  const empty = sessions !== null && sessions.length === 0;
  const actions = (
    <>
      <IconButton icon="agent" label="Ask the agent about the selection" onClick={askAgent} disabled={!selection.trim()} color={selection.trim() ? "var(--agent)" : undefined} />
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
                <span class="dot" />{s.title}
              </button>
            ))}
            <span style={{ flex: 1 }} />
            {actions}
          </div>
        ) : (
          <div class="phead">
            <Icon name="term" size={14} />
            <span class="crumb">Terminal</span>
            {active && <><span class="crumb">/</span><span class="name">{active.title}</span></>}
            {busy && <Spinner />}
            <span class="grow" />
            {actions}
          </div>
        )}
        {error && <div class="banner"><ErrorNote error={error} /></div>}
        <div class="screen" ref={screen} onClick={() => activeId && live.current.get(activeId)?.focus()}>
          {sessions === null && !error && <div class="overlay"><Spinner size={16} /></div>}
          {(empty || (sessions !== null && !activeId && !busy)) && (
            <div class="overlay" style={{ zIndex: 2 }}>
              <Empty icon="term" title={error ? "Terminal can't start" : "No terminal sessions"} sub={error ? undefined : "Start a shell in your workspace folder. It keeps running if you close this view."} action={<Button kind="primary" icon="plus" onClick={() => void newSession()} disabled={busy}>New session</Button>} />
            </div>
          )}
        </div>
      </div>

      {!compact && (
        <aside class="side" aria-label="Sessions">
          <div class="head"><Icon name="term" size={14} /><span style={{ flex: 1 }}>Sessions</span><IconButton icon="plus" label="New terminal session" onClick={() => void newSession()} disabled={busy} /></div>
          <div class="list">
            {(sessions ?? []).map((s) => (
              <button type="button" key={s.id} class="srow" aria-current={s.id === activeId} onClick={() => select(s.id)}>
                <span style={{ color: "var(--muted)", display: "flex" }}><Icon name="term" size={14} /></span>
                <span class="t"><b>{s.title}</b><span>{subline(s, s.id === activeId)}</span></span>
                <Pill kind={s.ended ? "neutral" : "ok"} dot={!s.ended}>{s.ended ? "Ended" : "Running"}</Pill>
              </button>
            ))}
            {empty && <div style={{ padding: 16 }} class="muted">Sessions you start appear here.</div>}
          </div>
        </aside>
      )}

      {menu && (
        <Popover x={Math.min(menu.x, window.innerWidth - 250)} y={Math.min(menu.y, window.innerHeight - 140)} width={284} onClose={() => setMenu(null)} label="Terminal menu">
          <MenuItem icon="copy" onClick={doCopy} shortcut="⌘C">{selection ? "Copy" : "Copy (nothing selected)"}</MenuItem>
          <MenuItem icon="doc" onClick={doPaste} shortcut="⌘V">Paste</MenuItem>
          <MenuItem icon="agent" agent onClick={() => { setMenu(null); askAgent(); }} shortcut="⌘⇧A" sub={agent === false ? "not installed" : undefined}>Explain this error</MenuItem>
        </Popover>
      )}
    </div>
  );
}

