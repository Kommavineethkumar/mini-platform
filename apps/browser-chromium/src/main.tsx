import "@mini/kit"; // design tokens + styles (light/dark follow the shell)
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, ErrorNote, Spinner } from "@mini/kit";

// The engine itself is run by Mini (CONTRACT § 3.6); this view only shows its status. The SDK keeps
// the app token to itself, so read it from the bridge messages until CR EN2 lands.
let appToken = "";
window.addEventListener("message", (e) => {
  const m = e.data;
  if (e.source === window.parent && m && m.mini === 1 && (m.type === "init" || m.type === "token") && typeof m.token === "string") appToken = m.token;
});

interface Running { store: string; pid: number | null; pages: number; product: string; stats?: { processes: number; memoryBytes: number } | null }
interface Engine {
  id: string; label: string; version?: string; downloaded: boolean; available: boolean; reason?: string | null; selected: boolean;
  downloadBytes?: number | null; diskBytes?: number; channel?: string; source?: string | null; local?: boolean;
  download?: { phase: string; received: number; total: number; error?: string | null } | null; running?: Running[];
}

export function formatBytes(n: number | null | undefined): string {
  if (!n) return "0 MB";
  return n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : `${Math.max(1, Math.round(n / (1 << 20)))} MB`;
}

async function load(): Promise<Engine | null> {
  const res = await fetch(`${mini.hostUrl.replace(/\/+$/, "")}/api/v1/engines`, { headers: { Authorization: `Bearer ${appToken}` } });
  if (!res.ok) throw new Error(`Mini answered ${res.status}.`);
  const body = (await res.json()) as { engines: Engine[] };
  return body.engines.find((e) => e.id === mini.app.id) ?? null;
}

function App() {
  const [engine, setEngine] = useState<Engine | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => load().then((e) => { setEngine(e); setError(null); }, (e) => setError(String(e?.message ?? e)));
  useEffect(() => {
    let t: ReturnType<typeof setInterval> | undefined;
    mini.ready().then(() => { void refresh(); t = setInterval(refresh, 2000); }, (e) => setError(String(e?.message ?? e)));
    return () => clearInterval(t);
  }, []);

  if (error) return <main class="pad"><ErrorNote error={`Could not read the engine's status. ${error}`} /><Button onClick={refresh}>Try again</Button></main>;
  if (engine === undefined) return <main class="pad"><Spinner /></main>;
  if (!engine) return <main class="pad"><p>This engine is not installed.</p></main>;
  const d = engine.download;
  const mem = (engine.running ?? []).reduce((a, r) => a + (r.stats?.memoryBytes ?? 0), 0);
  const pages = (engine.running ?? []).reduce((a, r) => a + r.pages, 0);
  return (
    <main class="pad" style={{ display: "grid", gap: "12px", maxWidth: "520px" }}>
      <h1 style={{ fontSize: "16px", margin: 0 }}>{engine.label}</h1>
      <p style={{ margin: 0, color: "var(--text-2, inherit)" }}>
        {engine.channel === "developer" ? "Developer preview. Chrome for Testing is meant for testing and does not update itself." : "Browser engine."}
      </p>
      <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 12px", margin: 0 }}>
        <dt>Version</dt><dd>{engine.version ?? "—"}</dd>
        <dt>Status</dt>
        <dd>
          {d && !["ready", "error"].includes(d.phase)
            ? `${d.phase === "downloading" ? "Downloading" : d.phase === "verifying" ? "Checking" : "Unpacking"} ${formatBytes(d.received)} of ${formatBytes(d.total)}`
            : engine.downloaded ? (engine.local ? "Using an engine already on this computer" : "Downloaded")
            : engine.available ? `Not downloaded (${formatBytes(engine.downloadBytes)})` : engine.reason ?? "Not available"}
        </dd>
        {d?.error ? (<><dt>Last download</dt><dd>{d.error}</dd></>) : null}
        <dt>Disk</dt><dd>{formatBytes(engine.diskBytes)}</dd>
        <dt>Running</dt><dd>{pages ? `${pages} page${pages === 1 ? "" : "s"}, ${formatBytes(mem)} memory` : "Not running"}</dd>
        <dt>In use</dt><dd>{engine.selected ? "Yes, this is your browser engine" : "No"}</dd>
      </dl>
      <p style={{ margin: 0 }}>Download, switch or free the disk space in Settings › Browser engine.</p>
      <div><Button onClick={() => mini.ui.openView({ app: "core", view: "settings" })}>Open settings</Button></div>
    </main>
  );
}

render(<App />, document.getElementById("app")!);
