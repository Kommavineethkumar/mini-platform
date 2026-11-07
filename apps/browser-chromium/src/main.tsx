import "@mini/kit"; // design tokens + styles (light/dark follow the shell)
import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Empty, ErrorNote, Icon, IconButton, Spinner } from "@mini/kit";
import { ChromiumEngine, EngineError, type Tab } from "./engine";
import { keyParams, mouseParams, toPage, toUrl, wheelParams } from "./input";
import { FrameMeter, cpuPercent, formatBytes } from "./stats";

// The SDK keeps the app token to itself; the WebSocket to the engine proxy needs it in the URL
// (browsers cannot set headers on WebSockets), so read it from the same bridge messages (CR EN2).
let appToken = "";
window.addEventListener("message", (e) => {
  const m = e.data;
  if (e.source === window.parent && m && m.mini === 1 && (m.type === "init" || m.type === "token") && typeof m.token === "string") appToken = m.token;
});

type Phase =
  | { kind: "starting"; text: string }
  | { kind: "missing" }
  | { kind: "error"; error: EngineError | Error }
  | { kind: "running" }
  | { kind: "stopped" };

interface Stats { fps: number; p50?: number; p95?: number; rtt: number; mem?: number; cpu?: number; procs?: number; frames: number; kbPerFrame: number }

const meter = new FrameMeter();
const stats: { current: Stats } = { current: { fps: 0, rtt: 0, frames: 0, kbPerFrame: 0 } };
(window as any).__chromium = { stats, meter };

function App() {
  const [phase, setPhase] = useState<Phase>({ kind: "starting", text: "Starting the Chromium engine…" });
  const [engine, setEngine] = useState<ChromiumEngine | null>(null);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  const [, tick] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const activeRef = useRef<string | null>(null);
  activeRef.current = active;

  const refresh = (e: ChromiumEngine) => setTabs([...e.tabs.values()]);
  const bounds = () => {
    const r = stage.current?.getBoundingClientRect();
    return { x: 0, y: 0, w: Math.max(100, Math.floor(r?.width ?? 800)), h: Math.max(100, Math.floor(r?.height ?? 600)) };
  };

  async function boot(noSandbox = !!mini.settings.noSandbox) {
    setPhase({ kind: "starting", text: "Starting the Chromium engine…" });
    try {
      const e = await ChromiumEngine.start({ cap: mini.cap, hostUrl: mini.hostUrl, token: () => appToken, noSandbox, quality: Number(mini.settings.quality ?? 70) });
      e.on((ev) => {
        refresh(e);
        if (ev.event === "newWindow") void e.adopt(ev.id, bounds()).then(({ id }) => { refresh(e); void select(e, id); });
        if (ev.event === "closed" && ev.id === activeRef.current) {
          const next = [...e.tabs.keys()].pop() ?? null;
          setActive(next);
          if (next) void e.show({ id: next });
        }
        if ((ev.event === "navigated" || ev.event === "loaded") && ev.id === activeRef.current && document.activeElement?.id !== "addr") setAddress(e.tabs.get(ev.id)?.url ?? "");
        if (ev.event === "title" || ev.event === "navigated") void saveTabs(e);
      });
      e.onFrame((f) => void draw(f.data, f.width, f.height));
      e.cdp.onClose(() => setPhase({ kind: "error", error: new Error("The engine stopped. Start it again to keep browsing.") }));
      setEngine(e);
      (window as any).__chromium.engine = e; // for checks and the agent bridge
      setPhase({ kind: "running" });
      const saved = ((await mini.kv.get("tabs").catch(() => null)) as string[] | null) ?? [];
      const urls = saved.length ? saved.slice(0, 8) : ["about:blank"];
      let first: string | null = null;
      for (const url of urls) {
        const { id } = await e.create({ url, bounds: bounds() });
        first ??= id;
      }
      refresh(e);
      if (first) await select(e, first);
    } catch (err) {
      setPhase(err instanceof EngineError && err.reason === "missing" ? { kind: "missing" } : { kind: "error", error: err as Error });
    }
  }

  async function select(e: ChromiumEngine, id: string) {
    setActive(id);
    setAddress(e.tabs.get(id)?.url === "about:blank" ? "" : e.tabs.get(id)?.url ?? "");
    await e.show({ id });
    canvas.current?.focus();
  }

  async function saveTabs(e: ChromiumEngine) {
    const urls = [...e.tabs.values()].map((t) => t.url).filter((u) => u && !u.startsWith("about:"));
    await mini.kv.set("tabs", urls).catch(() => {});
  }

  async function draw(b64: string, w: number, h: number) {
    const c = canvas.current;
    if (!c) return;
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    meter.frame(performance.now(), bytes.length);
    const img = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
    if (c.width !== img.width || c.height !== img.height) { c.width = img.width; c.height = img.height; }
    c.getContext("2d")!.drawImage(img, 0, 0);
    img.close();
    void w; void h;
  }

  useEffect(() => { void boot(); }, []);

  // Resize the page viewport with the view.
  useEffect(() => {
    if (!engine || !stage.current) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const ro = new ResizeObserver(() => {
      clearTimeout(t);
      t = setTimeout(() => { for (const tab of engine.tabs.values()) void engine.setBounds({ id: tab.id, bounds: bounds() }).catch(() => {}); }, 120);
    });
    ro.observe(stage.current);
    return () => { ro.disconnect(); clearTimeout(t); };
  }, [engine]);

  // Hidden view: stop streaming (no frames = no CPU). Closed view: optionally stop the engine.
  useEffect(() => {
    if (!engine) return;
    const off = mini.on("visibility", (v: boolean) => {
      const id = activeRef.current;
      if (!id) return;
      void (v ? engine.show({ id }) : engine.hide({ id }));
    });
    const bye = () => {
      if (mini.settings.stopWhenClosed === false) return;
      void fetch(`${mini.hostUrl}/api/v1/cap/host.service/stop`, { method: "POST", keepalive: true, headers: { Authorization: `Bearer ${appToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ id: "chromium" }) }).catch(() => {});
    };
    window.addEventListener("pagehide", bye);
    return () => { off(); window.removeEventListener("pagehide", bye); };
  }, [engine]);

  // Stats: frames from the meter, RAM/CPU of the helper's process group from the host.
  useEffect(() => {
    if (!engine) return;
    let prev: { cpu: number; at: number } | null = null;
    const iv = setInterval(async () => {
      const now = performance.now();
      const lat = meter.latency();
      const s: Stats = { ...stats.current, fps: meter.fps(now), p50: lat?.p50, p95: lat?.p95, rtt: Math.round(engine.cdp.lastRtt * 10) / 10, frames: meter.total, kbPerFrame: meter.total ? Math.round(meter.bytes / meter.total / 1024) : 0 };
      // In-page title changes (no navigation) are not always reported by headless Chromium.
      const cur = activeRef.current ? engine.tabs.get(activeRef.current) : undefined;
      if (cur) void engine.refreshTitle(cur);
      const st = await engine.status().catch(() => null);
      if (st?.stats) {
        s.mem = st.stats.memoryBytes;
        s.procs = st.stats.processes;
        if (prev) s.cpu = cpuPercent(prev.cpu, st.stats.cpuMs, now - prev.at);
        prev = { cpu: st.stats.cpuMs, at: now };
      }
      stats.current = s;
      tick((n) => n + 1);
    }, 1000);
    return () => clearInterval(iv);
  }, [engine]);

  const point = (e: MouseEvent) => {
    const c = canvas.current!;
    const t = engine?.tabs.get(active ?? "");
    return toPage(e.clientX, e.clientY, c.getBoundingClientRect(), t?.viewport ?? { width: c.clientWidth, height: c.clientHeight });
  };
  const withTab = (fn: (e: ChromiumEngine, id: string) => void) => { if (engine && active && engine.tabs.has(active)) fn(engine, active); };

  if (phase.kind === "missing") {
    return (
      <div class="mini-root" style={page}>
        <Empty icon="download" title="The Chromium engine is not installed"
          sub={<span>This preview looks for a Chromium build in the app's own folder (downloaded from Chrome for Testing) or on this computer (<code>google-chrome</code>, <code>chromium</code>). Install one, then try again.</span>}
          action={<Button kind="primary" onClick={() => void boot()}>Try again</Button>} />
      </div>
    );
  }
  if (phase.kind === "error") {
    const sandbox = phase.error instanceof EngineError && phase.error.reason === "sandbox";
    return (
      <div class="mini-root" style={{ ...page, alignItems: "flex-start", gap: 12, padding: 24 }}>
        <ErrorNote error={phase.error.message} />
        {sandbox ? <p class="muted" style={{ margin: 0, maxWidth: 520 }}>You can run it without Chromium's sandbox. Do this only inside a container or a machine you use for testing: pages are then less isolated from your computer.</p> : null}
        <div style={{ display: "flex", gap: 8 }}>
          {sandbox ? <Button kind="primary" onClick={async () => { await mini.updateSettings({ noSandbox: true }); void boot(true); }}>Run without the sandbox</Button> : null}
          <Button onClick={() => void boot()}>Start again</Button>
        </div>
        {phase.error instanceof EngineError && phase.error.log ? <pre style={{ fontSize: 11, maxWidth: "100%", overflow: "auto", maxHeight: 160 }} class="muted">{phase.error.log.slice(-1200)}</pre> : null}
      </div>
    );
  }
  if (phase.kind === "stopped") {
    return (
      <div class="mini-root" style={page}>
        <Empty icon="pause" title="The engine is stopped" sub="Its memory has been given back. Your tabs are remembered." action={<Button kind="primary" onClick={() => void boot()}>Start the engine</Button>} />
      </div>
    );
  }

  const s = stats.current;
  return (
    <div class="mini-root" style={{ display: "flex", flexDirection: "column", height: "100vh", background: "var(--ground)" }}>
      <div role="tablist" aria-label="Tabs" style={{ display: "flex", alignItems: "center", gap: 4, padding: "6px 8px 0", borderBottom: "1px solid var(--hair)", overflowX: "auto" }}>
        {tabs.map((t) => (
          <div key={t.id} role="tab" aria-selected={t.id === active} style={{ display: "flex", alignItems: "center", gap: 4, maxWidth: 200, padding: "4px 4px 4px 10px", borderRadius: "8px 8px 0 0", background: t.id === active ? "var(--sel)" : "transparent" }}>
            <button class="tab-title" style={tabBtn} title={t.url} onClick={() => engine && void select(engine, t.id)}>
              {t.loading ? <Spinner size={9} /> : null} <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.title || t.url || "New tab"}</span>
            </button>
            <IconButton icon="x" size={12} label={`Close ${t.title || "tab"}`} onClick={() => engine && void engine.close({ id: t.id })} />
          </div>
        ))}
        <IconButton icon="plus" label="New tab" onClick={async () => { if (!engine) return; const { id } = await engine.create({ url: "about:blank", bounds: bounds() }); refresh(engine); await select(engine, id); document.getElementById("addr")?.focus(); }} />
      </div>
      <form style={{ display: "flex", alignItems: "center", gap: 4, padding: "6px 8px", borderBottom: "1px solid var(--hair)" }}
        onSubmit={(ev) => { ev.preventDefault(); withTab((e, id) => { const url = toUrl(address); setAddress(url); void e.navigate({ id, url }).catch((x) => mini.ui.toast((x as Error).message)); canvas.current?.focus(); }); }}>
        <IconButton icon="left" label="Back" onClick={() => withTab((e, id) => void e.back({ id }))} />
        <IconButton icon="right" label="Forward" onClick={() => withTab((e, id) => void e.forward({ id }))} />
        <IconButton icon="refresh" label="Reload" onClick={() => withTab((e, id) => void e.reload({ id }))} />
        <label for="addr" class="sr-only" style={srOnly}>Address</label>
        <input id="addr" class="field" style={{ flex: 1, height: 28, padding: "0 10px", borderRadius: 7, border: 0, boxShadow: "inset 0 0 0 1px var(--hair2)", background: "var(--field)", color: "var(--ink)", font: "inherit" }}
          value={address} placeholder="Search or enter address" onInput={(e) => setAddress((e.target as HTMLInputElement).value)} spellcheck={false} autocomplete="off" />
        <span class="muted" title={engine?.product} style={{ fontSize: 11, display: "flex", alignItems: "center", gap: 4, whiteSpace: "nowrap" }}><Icon name="cpu" size={12} />{engine?.product.split("/")[0] ?? "Chromium"}</span>
        <IconButton icon="stop" label="Stop the engine" onClick={async () => { if (!engine) return; await saveTabs(engine); await engine.shutdown(); setEngine(null); setTabs([]); setPhase({ kind: "stopped" }); }} />
      </form>
      <div ref={stage} style={{ flex: 1, position: "relative", overflow: "hidden", background: "#fff" }}>
        {phase.kind === "starting" ? <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }} class="muted"><Spinner /> {phase.text}</div> : null}
        <canvas ref={canvas} tabIndex={0} aria-label="Page" data-testid="page"
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", outline: "none", cursor: "default" }}
          onMouseDown={(e) => { e.preventDefault(); canvas.current?.focus(); meter.input(performance.now()); withTab((x, id) => x.mouse(id, mouseParams("mousePressed", e, point(e)))); }}
          onMouseUp={(e) => { meter.input(performance.now()); withTab((x, id) => x.mouse(id, mouseParams("mouseReleased", e, point(e)))); }}
          onMouseMove={(e) => withTab((x, id) => x.mouse(id, mouseParams("mouseMoved", e, point(e))))}
          onWheel={(e) => { e.preventDefault(); meter.input(performance.now()); withTab((x, id) => x.mouse(id, wheelParams(e, point(e)))); }}
          onContextMenu={(e) => e.preventDefault()}
          onKeyDown={(e) => { if (e.isComposing) return; e.preventDefault(); meter.input(performance.now()); withTab((x, id) => x.key(id, keyParams("down", e))); }}
          onKeyUp={(e) => { if (e.isComposing) return; e.preventDefault(); withTab((x, id) => x.key(id, keyParams("up", e))); }}
          onPaste={(e) => { const t = e.clipboardData?.getData("text/plain"); if (t) withTab((x, id) => x.insertText(id, t)); }}
        />
      </div>
      <div class="muted" data-testid="stats" style={{ display: "flex", gap: 14, padding: "4px 10px", fontSize: 11, borderTop: "1px solid var(--hair)", fontVariantNumeric: "tabular-nums" }}>
        <span>{s.fps} fps</span>
        <span>input→frame {s.p50 != null ? `${s.p50} ms (p95 ${s.p95})` : "–"}</span>
        <span>CDP {s.rtt} ms</span>
        <span>{s.kbPerFrame} KB/frame</span>
        <span>engine RAM {formatBytes(s.mem)}{s.procs ? ` · ${s.procs} processes` : ""}</span>
        <span>CPU {s.cpu != null ? `${s.cpu}%` : "–"}</span>
      </div>
    </div>
  );
}

const page = { display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100vh", padding: 24 } as const;
const tabBtn = { display: "flex", alignItems: "center", gap: 6, border: 0, background: "transparent", color: "var(--ink)", font: "inherit", fontSize: 12, padding: 0, minWidth: 0, cursor: "default" } as const;
const srOnly = { position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" } as const;

const root = document.getElementById("app")!;
mini.ready().then(
  () => { mini.ui.setTitle("Chromium"); render(<App />, root); },
  (e) => { root.textContent = (e as Error).message; },
);
