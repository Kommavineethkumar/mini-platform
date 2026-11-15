import "@mini/kit"; // design tokens + styles (light/dark follow the shell)
import "./styles.css";
import { render, type ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, ErrorNote, Icon, Spinner, inShell } from "@mini/kit";
import { formatBytes, problemOf, statusLine, statusTone, type StartError } from "./status";

// The engine itself is run by Mini (CONTRACT § 3.6); this view only shows its status.

interface Running { store: string; pid: number | null; pages: number; product: string; stats?: { processes: number; memoryBytes: number } | null }
interface Engine {
  id: string; label: string; version?: string; downloaded: boolean; available: boolean; reason?: string | null; selected: boolean;
  downloadBytes?: number | null; diskBytes?: number; channel?: string; source?: string | null; local?: boolean;
  download?: { phase: string; received: number; total: number; error?: string | null } | null; running?: Running[];
  startError?: StartError | null;
}

async function load(): Promise<Engine | null> {
  const res = await mini.hostFetch("/api/v1/engines");
  if (!res.ok) throw new Error(`Mini answered ${res.status}.`);
  const body = (await res.json()) as { engines: Engine[] };
  return body.engines.find((e) => e.id === mini.app.id) ?? null;
}

/** Engine status surface: a quiet, flat status sheet on the ground canvas. */
const Stage = ({ children, busy }: { children: ComponentChildren; busy?: boolean }) => (
  <main class="eng-stage" aria-busy={busy || undefined}><section class="eng-card">{children}</section></main>
);

function App() {
  const [engine, setEngine] = useState<Engine | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => load().then((e) => { setEngine(e); setError(null); }, (e) => setError(String(e?.message ?? e)));
  useEffect(() => {
    let t: ReturnType<typeof setInterval> | undefined;
    mini.ready().then(() => { void refresh(); t = setInterval(refresh, 2000); }, (e) => setError(String(e?.message ?? e)));
    return () => clearInterval(t);
  }, []);

  if (error) return <Stage><ErrorNote error={`Could not read the engine's status. ${error}`} /><div><Button onClick={refresh}>Try again</Button></div></Stage>;
  if (engine === undefined) return <Stage busy><div class="eng-wait"><Spinner /> Reading the engine's status…</div></Stage>;
  if (!engine) return <Stage><div class="eng-head"><span class="eng-badge idle" aria-hidden="true"><Icon name="globe" size={18} /></span><div class="eng-id"><p class="eng-name">This engine is not installed.</p></div></div></Stage>;
  try { mini.ui?.setTitle?.(statusLine(engine), engine.label); } catch { /* the title is a nicety */ }
  const d = engine.download;
  const mem = (engine.running ?? []).reduce((a, r) => a + (r.stats?.memoryBytes ?? 0), 0);
  const pages = (engine.running ?? []).reduce((a, r) => a + r.pages, 0);
  const tone = statusTone(engine);
  const pct = d && d.total > 0 && !["ready", "error"].includes(d.phase) ? Math.min(100, Math.round((d.received / d.total) * 100)) : null;
  const rows: [string, ComponentChildren, boolean?][] = [
    ["Version", engine.version ?? "—", true],
    ["Status", statusLine(engine)],
    ...(d?.error ? [["Last download", d.error] as [string, ComponentChildren]] : []),
    ["Disk", formatBytes(engine.diskBytes), true],
    ["Running", engine.running?.length ? `${pages} page${pages === 1 ? "" : "s"}, ${formatBytes(mem)} memory` : "Not running", !!engine.running?.length],
    ["In use", engine.selected ? "Yes, this is your browser engine" : "No"],
  ];
  return (
    <Stage>
      <header class="eng-head">
        <span class={`eng-badge ${tone.tone}`} aria-hidden="true"><Icon name="globe" size={18} /></span>
        <div class="eng-id">
          {inShell() ? <p class="eng-name">{engine.channel === "developer" ? "Developer preview" : "Browser engine"}</p> : <h1 class="eng-name">{engine.label}</h1>}
          <p class="eng-sub">{engine.channel === "developer" ? "Chrome for Testing is meant for testing and does not update itself." : "Run by Mini for the Browser's pages."}</p>
        </div>
        <span class={`eng-pill ${tone.tone}`}><span class="dot" aria-hidden="true" />{tone.label}</span>
      </header>
      {pct !== null && <div class="eng-meter" role="progressbar" aria-label="Download progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><span style={{ width: `${pct}%` }} /></div>}
      <dl class="eng-rows">
        {rows.map(([k, v, mono]) => <div class="eng-row" key={k}><dt>{k}</dt><dd class={mono ? "num" : undefined}>{v}</dd></div>)}
      </dl>
      {problemOf(engine) && <ErrorNote error={`This engine could not start. ${problemOf(engine)} Settings › Browser engine has "Try again" and "Use Built-in".`} />}
      <footer class="eng-foot">
        <p>Download, switch or free the disk space in Settings › Browser engine.</p>
        <button type="button" class="eng-action" onClick={() => mini.ui.openView({ app: "core", view: "settings", params: { section: "engine" } })}><Icon name="gear" size={14} />Open settings</button>
      </footer>
    </Stage>
  );
}

render(<App />, document.getElementById("app")!);
