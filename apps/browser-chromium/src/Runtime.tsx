import "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini, type EngineActionRequest } from "@mini/sdk";
import { Button, ErrorNote, Spinner, inShell } from "@mini/kit";
import { formatBytes, problemOf, statusLine, statusTone, phaseLabel, downloadActive, type Status } from "./status";
import "./runtime.css";

interface Running { store: string; pid: number | null; pages: number; product: string; stats?: { processes: number; memoryBytes: number } | null }
interface Engine extends Status {
  id: string; label: string; version?: string; diskBytes?: number; channel?: string; running?: Running[];
}
async function load(): Promise<Engine | null> {
  const res = await mini.hostFetch("/api/v1/engines");
  if (!res.ok) {
    const host = await res.json().then((b: { error?: { message?: unknown } } | null) => b?.error?.message, () => undefined);
    throw new Error(typeof host === "string" && host.trim() ? `Could not load the runtime: ${host.trim()}` : `Could not load the runtime. Mini answered ${res.status}.`);
  }
  const body = await res.json() as { engines: (Engine & { current?: boolean })[]; current?: string };
  const e = body.engines.find((e) => e.id === mini.app.id);
  return e ? { ...e, selected: e.selected || e.current === true || body.current === e.id } : null;
}

export function App() {
  const [engine, setEngine] = useState<Engine | null>();
  const [error, setError] = useState<string>();
  const [loadError, setLoadError] = useState<string>();
  // A refused or failed download stays on screen (with "Try Again") until the user retries or the engine's state really changes.
  const [failure, setFailure] = useState<string>();
  const hostSignature = useRef<string>();
  const [busy, setBusy] = useState<EngineActionRequest["action"]>();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [ready, setReady] = useState(false);
  const alive = useRef(false);
  const revision = useRef(0);
  const actionRevision = useRef(0);
  const refresh = async () => {
    const version = ++revision.current;
    try {
      const next = await load();
      if (alive.current && version === revision.current) {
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
        revision.current++;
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
  const titleString = engine ? (engine.selected ? `Active default · ${statusLine(engine)}` : statusLine(engine)).slice(0, 200) : null;
  useEffect(() => { if (titleString !== null) mini.ui.setTitle("Chromium", titleString); }, [titleString]);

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
    }
    await refresh();
  };
  // The pack may manage only its own engine. Built-in switching stays in the shell's confirmation UI.
  const builtIn = () => mini.ui.openView({ app: "core", view: "settings", params: { section: "engine", sub: "engine", switchEngine: "system" } });
  const hosted = inShell();
  if (engine === undefined) return <main class="runtime">{!hosted && <h1>Chromium Engine Runtime</h1>}{(error || loadError) ? <><ErrorNote error={error || loadError} /><Button onClick={refresh}>Try Again</Button></> : <Spinner />}</main>;
  if (!engine) return <main class="runtime">{!hosted && <h1>Chromium Engine Runtime</h1>}<p>This engine is not installed.</p><Button onClick={refresh}>Refresh</Button></main>;
  const d = engine.download;
  const active = downloadActive(d) || busy === "download" || busy === "repair";
  const fraction = d?.total ? Math.max(0, Math.min(1, d.received / d.total)) : undefined;
  const problem = problemOf(engine) ?? (d?.phase === "error" ? d.error || "The download did not finish." : failure);
  const running = engine.running ?? [];
  const tone = statusTone(engine);
  const disabled = !!busy;
  return <main class="runtime">
    {!hosted && <header class="runtime-header"><div class="runtime-mark" aria-hidden="true">C</div><div><div class="runtime-eyebrow">BROWSER ENGINE</div><h1>Chromium Engine Runtime</h1><p>Chromium compatibility, managed by Mini.</p></div></header>}
    <section class="runtime-card" aria-label="Runtime controls">
      <div class="runtime-heading"><h2>{active ? phaseLabel(d?.phase ?? "downloading") : engine.downloaded ? "Your runtime" : "Ready when you are"}</h2><div class="runtime-pills"><span class={`runtime-pill ${tone.tone}`}><span class="dot" aria-hidden="true" />{tone.label}</span>{engine.selected && <span class="runtime-badge">Active default engine</span>}</div></div>
      <p class="runtime-status" aria-live="polite">{statusLine(engine)}</p>
      {error && <ErrorNote error={error} />}
      {loadError && loadError !== error && <ErrorNote error={loadError} />}
      {problem && <ErrorNote error={problem} />}
      {!engine.available && <ErrorNote error={engine.reason ?? "Chromium is not available on this computer."} />}
      {active ? <>
        <progress class="runtime-progress" max={1} value={fraction} aria-label="Chromium download progress" />
        <div class="runtime-progress-copy"><span>{phaseLabel(d?.phase ?? "downloading")}</span><span>{fraction === undefined ? "Size pending" : `${Math.round(fraction * 100)}%`} · {formatBytes(d?.received)} / {d?.total ? formatBytes(d.total) : "unknown size"}</span></div>
        <Button onClick={() => void run("cancel")} disabled={busy === "cancel"}>Cancel</Button>
      </> : <div class="runtime-actions">
        {!engine.downloaded && <Button kind="primary" disabled={disabled || !engine.available} onClick={() => void run("download")}>{problem ? "Try Again" : "Download Chromium"} · {engine.downloadBytes ? formatBytes(engine.downloadBytes) : "Size pending"}</Button>}
        {engine.downloaded && !engine.selected && <Button kind="primary" disabled={disabled || !engine.available} onClick={() => void run("switch")}>Use as Default Browser Engine</Button>}
        {engine.downloaded && <Button disabled={disabled || !engine.available} onClick={() => void run("check")}>{problem ? "Try Again" : "Warm / Check Engine"}</Button>}
        {problem && <><Button disabled={disabled || !engine.available} onClick={() => void run("repair")}>Repair Runtime</Button><Button onClick={builtIn}>Use Built-in</Button></>}
        {engine.downloaded && <Button onClick={() => mini.ui.openView({ app: "dev.mini.browser", view: "main" })}>Open Browser</Button>}
      </div>}
      <p class="runtime-note">The default applies to new tabs. Running tabs keep their current engine.</p>
    </section>
    <section class="runtime-card" aria-label="Live telemetry"><h2>Live telemetry</h2>
      <dl class="runtime-facts"><dt>Version</dt><dd>{engine.version ?? "Not installed"}</dd><dt>Status</dt><dd>{statusLine(engine)}</dd><dt>Disk footprint</dt><dd>{engine.diskBytes === undefined ? "Not reported" : formatBytes(engine.diskBytes)}</dd></dl>
      <div class="runtime-profiles">{(running.some((r) => r.store.startsWith("project-")) ? ["Personal", "Projects", "Agent"] : ["Personal", "Agent"]).map((label) => {
        // Project profiles (Prompt 33) run in browsers of their own: counted apart, never as the personal profile.
        const kind = (store: string) => (/agent/i.test(store) ? "Agent" : store.startsWith("project-") ? "Projects" : "Personal");
        const rows = running.filter((r) => kind(r.store) === label);
        const pages = rows.reduce((n, r) => n + r.pages, 0);
        const measured = rows.every((r) => r.stats);
        return <div class="runtime-profile" key={label}><h3>{label}</h3><strong>{pages} running {pages === 1 ? "tab" : "tabs"}</strong><p>{measured ? `${rows.reduce((n, r) => n + (r.stats?.processes ?? 0), 0)} processes · ${formatBytes(rows.reduce((n, r) => n + (r.stats?.memoryBytes ?? 0), 0))} memory` : "Process and memory data unavailable"}</p></div>;
      })}</div>
    </section>
    {engine.downloaded && <section class="runtime-card runtime-remove"><div><h2>Free disk space</h2><p>Remove the downloaded runtime{engine.diskBytes ? ` to free ${formatBytes(engine.diskBytes)}` : ""}.</p></div>
      {confirmRemove ? <div role="alert"><p>Remove Chromium? Running Chromium tabs may stop. You can download it again.</p><div class="runtime-actions"><Button disabled={disabled} onClick={() => void run("remove")}>Confirm Remove</Button><Button disabled={disabled} onClick={() => setConfirmRemove(false)}>Keep Runtime</Button></div></div> : <Button disabled={disabled || active} onClick={() => setConfirmRemove(true)}>Remove Runtime</Button>}
    </section>}
  </main>;
}
