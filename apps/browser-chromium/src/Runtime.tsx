import "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini, type EngineActionRequest } from "@mini/sdk";
import { Button, Disclosure, ErrorNote, IconButton, MenuItem, MenuSep, Popover, Spinner, inShell } from "@mini/kit";
import { formatBytes, problemOf, statusLine, statusShort, statusTone, phaseLabel, downloadActive, rate, timeLeft, type Status } from "./status";
import "./runtime.css";

interface Running { store: string; pid: number | null; pages: number; product: string; stats?: { processes: number; memoryBytes: number } | null }
interface Engine extends Status {
  id: string; label: string; version?: string; diskBytes?: number; channel?: string; running?: Running[];
}
async function load(): Promise<Engine | null> {
  const res = await mini.hostFetch("/api/v1/engines");
  if (!res.ok) {
    const host = await res.json().then((b: { error?: { message?: unknown } } | null) => b?.error?.message, () => undefined);
    throw new Error(typeof host === "string" && host.trim() ? `Could not load Chromium: ${host.trim()}` : `Could not load Chromium. Mini answered ${res.status}.`);
  }
  const body = await res.json() as { engines: (Engine & { current?: boolean })[]; current?: string };
  const e = body.engines.find((e) => e.id === mini.app.id);
  return e ? { ...e, selected: e.selected || e.current === true || body.current === e.id } : null;
}

export function App() {
  const [engine, setEngine] = useState<Engine | null>();
  const [error, setError] = useState<string>();
  const [loadError, setLoadError] = useState<string>();
  // A refused or failed download stays on screen (with "Try again") until the user retries or the engine's state really changes.
  const [failure, setFailure] = useState<string>();
  const hostSignature = useRef<string>();
  const [busy, setBusy] = useState<EngineActionRequest["action"]>();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [ready, setReady] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [allNotes, setAllNotes] = useState(false);
  // When this page first saw the download that runs, and how much of it had come by then.
  const startedAt = useRef<{ at: number; received: number }>();
  const [copied, setCopied] = useState<"yes" | "no">();
  // A start check that passed says so for a few seconds; otherwise nothing on screen would change.
  const [checked, setChecked] = useState(false);
  // Offline, a download can only fail: the button waits and says why.
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);
  // What the last render showed: the More menu closes once it has no rows (a download started from Settings, the remove
  // confirm opened), and the banner list folds again once fewer than two remain. Read after every render, below.
  const shown = useRef({ rows: 0, notes: 0 });
  shown.current = { rows: 0, notes: 0 };
  const alive = useRef(false);
  const revision = useRef(0);
  // The engine was read once. Until then nothing is on screen, so a download's progress must not put that first answer aside.
  const known = useRef(false);
  const actionRevision = useRef(0);
  const refresh = async () => {
    const version = ++revision.current;
    try {
      const next = await load();
      if (alive.current && version === revision.current) {
        known.current = next !== null;
        setEngine(next); setLoadError(undefined);
        // What the host reports changed (downloaded, selected, phase): an earlier failure no longer describes it.
        const signature = `${next?.downloaded}|${next?.selected}|${next?.available}|${next?.download?.phase ?? ""}`;
        if (hostSignature.current !== undefined && hostSignature.current !== signature) { setError(undefined); setFailure(undefined); }
        hostSignature.current = signature;
      }
    }
    catch (e) { if (alive.current && version === revision.current) setLoadError(e instanceof Error ? e.message : String(e)); }
  };
  useEffect(() => {
    alive.current = true;
    const off: (() => void)[] = [];
    void mini.ready().then(() => {
      if (!alive.current) return;
      off.push(mini.on("engine.progress", (ev) => {
        if (ev.id !== mini.app.id && ev.engineId !== mini.app.id) return;
        if (typeof ev.phase !== "string") return;
        if (known.current) revision.current++;
        const phase = ev.phase;
        if (!["ready", "error", "cancelled"].includes(phase)) { setFailure(undefined); setError(undefined); }
        setEngine((e) => e ? { ...e, download: { phase, received: typeof ev.received === "number" ? ev.received : 0, total: typeof ev.total === "number" ? ev.total : 0, error: typeof ev.error === "string" ? ev.error : undefined } } : e);
        if (["ready", "error", "cancelled"].includes(phase)) void refresh();
      }), mini.on("engine.changed", () => { void refresh(); }));
      setReady(true);
      void refresh();
      // Coming back on screen (the shell shows the frame and the window is not hidden) re-reads the engine.
      let shown = mini.visible;
      off.push(mini.onActive((active) => { if (active && !shown) void refresh(); shown = active; }));
    }, (e) => { if (alive.current) setError(String(e?.message ?? e)); });
    return () => { alive.current = false; revision.current++; off.forEach((f) => { f(); }); };
  }, []);
  const hasRunning = (engine?.running?.length ?? 0) > 0;
  // While an engine runs, every 5 s on screen only; coming back already re-reads (above), so no catch-up run.
  useEffect(() => (ready && hasRunning ? mini.activeInterval(() => { void refresh(); }, 5000, { resume: "never" }) : undefined), [ready, hasRunning]);
  const defaultSuffix = engine?.selected ? " · Used for new tabs" : "";
  // A download leads the window title with its percent, so it can be followed from the tab strip.
  const dl = engine?.download;
  const percent = dl && downloadActive(dl) && dl.total ? `${Math.round(Math.max(0, Math.min(1, dl.received / dl.total)) * 100)}% · ` : "";
  const titleString = engine ? `${percent}${statusShort(engine)}${defaultSuffix}`.slice(0, 200) : null;
  useEffect(() => { if (titleString !== null) mini.ui.setTitle("Chromium", titleString); }, [titleString]);
  useEffect(() => { if (!shown.current.rows) setMenu(null); if (shown.current.notes < 2) setAllNotes(false); });
  // Escape answers the remove question with Keep, as a dialog would.
  useEffect(() => {
    if (!confirmRemove) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) { e.preventDefault(); setConfirmRemove(false); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmRemove, busy]);

  const run = async (action: EngineActionRequest["action"]) => {
    const version = ++actionRevision.current;
    setBusy(action); setError(undefined); setFailure(undefined);
    const downloading = action === "download" || action === "repair";
    const before = engine?.download;
    if (downloading) setEngine((e) => e ? { ...e, download: { phase: "downloading", received: 0, total: e.downloadBytes ?? 0 } } : e);
    const result = await mini.ui.engineAction({ action, engineId: mini.app.id });
    if (!alive.current || version !== actionRevision.current) return;
    setBusy(undefined);
    if (!result.ok) {
      const message = result.error ?? "The engine action failed.";
      if (downloading) { setFailure(message); setEngine((e) => e ? { ...e, download: before ?? null } : e); } else setError(message);
    } else {
      setConfirmRemove(false);
      if (action === "cancel") setEngine((e) => e ? { ...e, download: null } : e);
      if (action === "check") { setChecked(true); setTimeout(() => { if (alive.current) setChecked(false); }, 4000); }
    }
    await refresh();
  };
  // The pack may manage only its own engine. Built-in switching stays in the shell's confirmation UI.
  const builtIn = () => mini.ui.openView({ app: "core", view: "settings", params: { section: "engine", sub: "engine", switchEngine: "system" } });
  const hosted = inShell();
  if (engine === undefined) return <main class="runtime">{!hosted && <h1>Chromium</h1>}{(error || loadError) ? <><ErrorNote error={error || loadError} /><Button onClick={refresh}>Try again</Button></> : <Spinner />}</main>;
  if (!engine) return <main class="runtime">{!hosted && <h1>Chromium</h1>}<p>This engine is not installed.</p><div class="runtime-actions"><Button onClick={refresh}>Refresh</Button><Button kind="ghost" onClick={() => mini.ui.openView({ app: "core", view: "settings", params: { section: "engine", sub: "engine" } })}>Open engine settings</Button></div></main>;
  const d = engine.download;
  const active = downloadActive(d) || busy === "download" || busy === "repair";
  const fraction = d?.total ? Math.max(0, Math.min(1, d.received / d.total)) : undefined;
  // The speed and the time left are guessed from what came since: a page opened midway did not see the first part arrive.
  if (!active) startedAt.current = undefined;
  else if (startedAt.current === undefined || (d?.received ?? 0) < startedAt.current.received) startedAt.current = { at: Date.now(), received: d?.received ?? 0 };
  const since = active && d?.phase === "downloading" ? startedAt.current : undefined;
  const elapsed = since ? Date.now() - since.at : 0;
  const left = since && d ? [rate(d.received - since.received, elapsed), timeLeft(d.received - since.received, d.total - since.received, elapsed)].filter(Boolean).join(" · ") : undefined;
  const problem = problemOf(engine) ?? (d?.phase === "error" ? d.error || "The download did not finish." : failure);
  const running = engine.running ?? [];
  const tone = statusTone(engine);
  const disabled = !!busy;
  const { downloaded, available, selected } = engine;
  const heading = active ? phaseLabel(d?.phase ?? "downloading")
    : !available ? "Not available on this computer"
    : problem && downloaded ? "Chromium can't start"
    : problem ? "Couldn't download Chromium"
    : downloaded ? "Chromium is ready" : "Ready when you are";
  // One banner at a time: the start or download problem first, then the last action's error, then a failed re-read.
  const notes = [...new Set([problem, error, loadError].filter((n): n is string => !!n))];
  const showLine = !active && !problem;
  const healthy = available && !problem;
  const openBrowser = () => mini.ui.openView({ app: "dev.mini.browser", view: "main" });
  const useForNewTabs = { title: "Make Chromium the default engine for new tabs", onClick: () => void run("switch") };
  // The rare actions sit in one More menu; each row closes the menu, then acts.
  const row = (label: string, act: () => void, opts: { danger?: boolean; off?: boolean } = {}) =>
    <MenuItem key={label} danger={opts.danger} disabled={opts.off} onClick={() => { setMenu(null); act(); }}>{label}</MenuItem>;
  const rareRows = active || confirmRemove ? [] : !downloaded ? (problem && selected ? [row("Use Built-in", builtIn)] : []) : [
    ...(healthy ? [row("Check that it starts", () => void run("check"), { off: disabled })] : []),
    ...(problem ? [
      row("Download again", () => void run("repair"), { off: disabled || !available }),
      row("Use Built-in", builtIn),
      row("Open browser", openBrowser),
      ...(!selected ? [row("Use for new tabs", useForNewTabs.onClick, { off: disabled || !available })] : []),
    ] : []),
  ];
  // Remove is always the last row, set apart, and only while there is something downloaded to remove.
  const removeRow = !active && !confirmRemove && downloaded ? row("Remove Chromium…", () => setConfirmRemove(true), { danger: true, off: disabled }) : null;
  const menuRows = removeRow ? [...rareRows, ...(rareRows.length ? [<MenuSep key="sep" />] : []), removeRow] : rareRows;
  shown.current = { rows: menuRows.length, notes: notes.length };
  const actions = confirmRemove || active ? [] : !downloaded ? (available ? [
    <Button key="download" kind="primary" disabled={disabled || !online} title={online ? undefined : "You are offline. Connect to download Chromium."} onClick={() => void run("download")}>{problem ? "Try again" : "Download Chromium"}{engine.downloadBytes ? ` · ${formatBytes(engine.downloadBytes)}` : ""}</Button>,
  ] : [
    // Nothing to download or start here: the way on is the engine that does work.
    selected ? <Button key="builtin" kind="primary" onClick={builtIn}>Use Built-in</Button> : <Button key="open" kind="primary" onClick={openBrowser}>Open browser</Button>,
  ]) : problem ? [
    <Button key="check" kind="primary" disabled={disabled || !available} onClick={() => void run("check")}>Try again</Button>,
  ] : !available ? [
    <Button key="open" onClick={openBrowser}>Open browser</Button>,
  ] : !selected ? [
    <Button key="switch" kind="primary" disabled={disabled} title={useForNewTabs.title} onClick={useForNewTabs.onClick}>Use for new tabs</Button>,
    <Button key="open" onClick={openBrowser}>Open browser</Button>,
  ] : [
    <Button key="open" kind="primary" onClick={openBrowser}>Open browser</Button>,
  ];
  const showNote = !confirmRemove && !active && downloaded && healthy && !selected;
  const tabs = running.reduce((n, r) => n + r.pages, 0);
  // Project profiles (Prompt 33) run in browsers of their own: counted apart, never as the personal profile.
  const kind = (store: string) => (/agent/i.test(store) ? "Agent" : store.startsWith("project-") ? "Projects" : "Personal");
  const profiles = ["Personal", "Projects", "Agent"].map((label) => ({ label, rows: running.filter((r) => kind(r.store) === label) })).filter((p) => p.rows.length);
  const tabsOpen = (n: number) => `${n} ${n === 1 ? "tab" : "tabs"} open`;
  return <main class="runtime">
    {!hosted && <h1>Chromium</h1>}
    <section class="runtime-card" aria-label="Chromium">
      <div class="runtime-heading">
        <span class="runtime-dot" data-tone={tone.tone} title={tone.label} aria-hidden="true" />
        <h2>{heading}</h2>
        {menuRows.length > 0 && <IconButton icon="more" label="More" haspopup="menu" expanded={!!menu} onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setMenu(menu ? null : { x: Math.max(8, r.right - 220), y: r.bottom + 4 });
        }} />}
      </div>
      {menu && menuRows.length > 0 && <Popover x={menu.x} y={menu.y} width={220} label="Chromium actions" onClose={() => setMenu(null)}>{menuRows}</Popover>}
      {showLine && <p class="runtime-status" aria-live="polite">{statusLine(engine)}{defaultSuffix}</p>}
      {notes.length > 0 && <ErrorNote error={notes[0]} />}
      {notes.length > 1 && <>
        {allNotes && notes.slice(1).map((n) => <ErrorNote key={n} error={n} />)}
        <div class="runtime-actions"><Button kind="ghost" size="sm" expanded={allNotes} onClick={() => setAllNotes(!allNotes)}>{allNotes ? "Show less" : `${notes.length - 1} more`}</Button></div>
      </>}
      {active ? <>
        <progress class="runtime-progress" max={1} value={fraction} aria-label="Chromium download progress" />
        <div class="runtime-progress-copy"><span>{fraction !== undefined && d?.total ? `${Math.round(fraction * 100)}% · ${formatBytes(d.received)} / ${formatBytes(d.total)}` : formatBytes(d?.received)}</span>{left && <span>{left}</span>}</div>
        <div class="runtime-actions"><Button onClick={() => void run("cancel")} disabled={busy === "cancel"}>Cancel</Button></div>
      </> : confirmRemove ? <div role="alert" class="runtime-confirm">
        <p>Remove Chromium?{engine.diskBytes ? ` It frees ${formatBytes(engine.diskBytes)}.` : ""} Open Chromium tabs may stop. You can download it again.</p>
        <div class="runtime-actions"><Button kind="danger" disabled={disabled} onClick={() => void run("remove")}>Remove</Button><Button disabled={disabled} onClick={() => setConfirmRemove(false)}>Keep</Button></div>
      </div> : actions.length > 0 && <div class="runtime-actions">{actions}</div>}
      {!online && !downloaded && available && !active && <p class="runtime-note">You are offline. The download can start when you are back online.</p>}
      {checked && healthy && !active && <p class="runtime-note" role="status">Chromium started fine.</p>}
      {showNote && <p class="runtime-note">Tabs already open keep their current engine.</p>}
      <Disclosure class="runtime-details" title="Details" sub={tabs > 0 ? tabsOpen(tabs) : undefined}>
        {(engine.version || engine.channel || (engine.diskBytes ?? 0) > 0) && <dl class="runtime-facts">
          {engine.version && <><dt>Version</dt><dd>{engine.version}</dd></>}
          {engine.channel && <><dt>Channel</dt><dd>{engine.channel.charAt(0).toUpperCase() + engine.channel.slice(1)}</dd></>}
          {(engine.diskBytes ?? 0) > 0 && <><dt>Space used</dt><dd>{formatBytes(engine.diskBytes)}</dd></>}
        </dl>}
        {profiles.length ? profiles.map(({ label, rows }) => <div class="runtime-profile" key={label}>
          <strong>{label}</strong> · {tabsOpen(rows.reduce((n, r) => n + r.pages, 0))}
          {rows.every((r) => r.stats) && <span class="runtime-profile-meta"> · {((p) => `${p} ${p === 1 ? "process" : "processes"}`)(rows.reduce((n, r) => n + (r.stats?.processes ?? 0), 0))} · {formatBytes(rows.reduce((n, r) => n + (r.stats?.memoryBytes ?? 0), 0))} memory</span>}
        </div>) : <p>No Chromium tabs are open.</p>}
        <div class="runtime-actions"><Button kind="ghost" size="sm" onClick={() => {
          // What a bug report needs, as plain lines: the engine, its state and how much is running.
          const lines = [`Chromium ${engine.version ?? ""}`.trim(), engine.channel && `Channel: ${engine.channel}`, `Status: ${statusLine(engine)}`,
            (engine.diskBytes ?? 0) > 0 && `Space used: ${formatBytes(engine.diskBytes)}`, tabsOpen(tabs)].filter(Boolean).join("\n");
          navigator.clipboard.writeText(lines).then(() => setCopied("yes"), () => setCopied("no"));
          setTimeout(() => { if (alive.current) setCopied(undefined); }, 2000);
        }}>{copied === "yes" ? "Copied" : copied === "no" ? "Could not copy" : "Copy details"}</Button></div>
      </Disclosure>
    </section>
  </main>;
}
