// The Chromium engine pack, client side. It starts a Chromium build as a `host.service` helper and
// drives it over CDP. Its public methods are the `host.webview` op set (CONTRACT § 3.1): create,
// navigate, setBounds, show, hide, back, forward, reload, stop, close, eval, find, zoom, list, plus
// the same events (navigated, title, loading, loaded, newWindow, closed). That is the seam that lets
// the Browser UI pick an engine per profile or tab without changing its code.

import { Cdp, proxiedWsUrl, type SocketLike } from "./cdp";

export const SERVICE_ID = "chromium";

export type CapFn = <T = any>(capability: string, op: string, args?: unknown) => Promise<T>;

export interface ServiceInfo {
  id: string; port: number | null; proxy: string; pid: number | null; running: boolean; command: string; path: string;
  stats?: { processes: number; memoryBytes: number; cpuMs: number } | null; logTail?: string; alreadyRunning?: boolean;
}

export interface Bounds { x: number; y: number; w: number; h: number }
export interface Tab { id: string; sessionId: string; url: string; title: string; loading: boolean; mainFrame?: string; viewport: { width: number; height: number } }
export type WebviewEvent = { event: "navigated" | "title" | "loading" | "loaded" | "newWindow" | "closed"; id: string; url?: string; title?: string };
export interface Frame { id: string; data: string; width: number; height: number; at: number }

export interface StartOptions {
  cap: CapFn;
  hostUrl: string;
  token: () => string;
  noSandbox?: boolean;
  quality?: number;
  fetch?: typeof fetch;
  socket?: (url: string) => SocketLike;
}

/** Chromium flags for an embedded, quiet, headless engine. `${port}`/`${dataDir}` are filled in by the host. */
export function chromeArgs(o: { noSandbox?: boolean } = {}): string[] {
  const a = [
    "--headless=new",
    "--remote-debugging-port=${port}",
    "--remote-debugging-address=127.0.0.1",
    "--user-data-dir=${dataDir}/profile",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-sync",
    "--disable-features=Translate,MediaRouter,OptimizationHints",
    "--metrics-recording-only",
    "--password-store=basic",
    "--use-mock-keychain",
    "--mute-audio",
    "--window-size=1280,800",
    "about:blank",
  ];
  if (o.noSandbox) a.splice(1, 0, "--no-sandbox");
  return a;
}

/** The first declared engine binary that exists here (a downloaded one under `${dataDir}` wins). */
export async function findEngine(cap: CapFn): Promise<{ command: string; path: string } | null> {
  const r = await cap<{ commands: { command: string; path: string | null }[] }>("host.service", "probe", {});
  const hit = r.commands.find((c) => c.path);
  return hit ? { command: hit.command, path: hit.path! } : null;
}

export class EngineError extends Error {
  constructor(readonly reason: "missing" | "sandbox" | "start" | "connect", message: string, readonly log?: string) {
    super(message);
  }
}

export class ChromiumEngine {
  readonly tabs = new Map<string, Tab>();
  private bySession = new Map<string, string>();
  private visible: string | null = null;
  private listeners = new Set<(e: WebviewEvent) => void>();
  private frameListeners = new Set<(f: Frame) => void>();
  private quality: number;
  /** e.g. "Chrome/153.0.8010.12" from `/json/version`. */
  product = "Chromium";

  private constructor(private o: StartOptions, readonly cdp: Cdp, readonly service: ServiceInfo) {
    this.quality = Math.max(10, Math.min(100, Math.round(o.quality ?? 70)));
    cdp.on((e) => this.onEvent(e.method, e.params, e.sessionId));
  }

  /** Start (or reuse) the helper and connect to it. */
  static async start(o: StartOptions): Promise<ChromiumEngine> {
    const engine = await findEngine(o.cap);
    if (!engine) throw new EngineError("missing", "The Chromium engine is not installed on this computer.");
    let service: ServiceInfo;
    try {
      const r = await o.cap<{ service: ServiceInfo }>("host.service", "start", { id: SERVICE_ID, command: engine.command, args: chromeArgs({ noSandbox: o.noSandbox }), readyTimeoutMs: 30_000 });
      service = r.service;
    } catch (e: any) {
      const log = String(e?.detail?.logTail ?? "");
      if (/no-sandbox/i.test(log)) throw new EngineError("sandbox", "Chromium will not start its sandbox here (this usually means it runs as root in a container).", log);
      throw new EngineError("start", e?.message ?? "The engine did not start.", log);
    }
    const f = o.fetch ?? fetch;
    const base = o.hostUrl.replace(/\/+$/, "") + service.proxy;
    let version: { webSocketDebuggerUrl: string; Browser?: string };
    try {
      const res = await f(`${base}/json/version`, { headers: { Authorization: `Bearer ${o.token()}` } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      version = await res.json();
    } catch (e) {
      throw new EngineError("connect", `The engine started but its DevTools endpoint did not answer (${(e as Error).message}).`);
    }
    const cdp = await Cdp.connect(proxiedWsUrl(version.webSocketDebuggerUrl, o.hostUrl, service.proxy, o.token()), o.socket);
    const me = new ChromiumEngine(o, cdp, { ...service });
    me.product = version.Browser ?? "Chromium";
    await cdp.send("Target.setDiscoverTargets", { discover: true });
    return me;
  }


  on(cb: (e: WebviewEvent) => void): () => void { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  onFrame(cb: (f: Frame) => void): () => void { this.frameListeners.add(cb); return () => this.frameListeners.delete(cb); }
  private emit(e: WebviewEvent) { for (const l of this.listeners) l(e); }

  // ------------------------------------------------------------ host.webview op set

  async create(a: { url?: string; bounds: Bounds }): Promise<{ id: string }> {
    const { targetId } = await this.cdp.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
    await this.attach(targetId, a.bounds);
    if (a.url && a.url !== "about:blank") await this.navigate({ id: targetId, url: a.url });
    return { id: targetId };
  }

  async navigate(a: { id: string; url: string }): Promise<{}> {
    const t = this.tab(a.id);
    t.loading = true;
    t.url = a.url;
    this.emit({ event: "loading", id: a.id, url: a.url });
    const r = await this.cdp.send<{ errorText?: string }>("Page.navigate", { url: a.url }, t.sessionId);
    if (r.errorText) {
      t.loading = false;
      throw new Error(`Could not open ${a.url}: ${r.errorText}`);
    }
    return {};
  }

  async setBounds(a: { id: string; bounds: Bounds }): Promise<{}> {
    const t = this.tab(a.id);
    t.viewport = { width: Math.max(100, Math.round(a.bounds.w)), height: Math.max(100, Math.round(a.bounds.h)) };
    await this.cdp.send("Emulation.setDeviceMetricsOverride", { width: t.viewport.width, height: t.viewport.height, deviceScaleFactor: dpr(), mobile: false }, t.sessionId);
    if (this.visible === a.id) await this.startScreencast(t);
    return {};
  }

  /** Stream this tab's pixels (only one tab streams at a time, so background tabs cost no frames). */
  async show(a: { id: string }): Promise<{}> {
    const t = this.tab(a.id);
    if (this.visible && this.visible !== a.id && this.tabs.has(this.visible)) await this.hide({ id: this.visible });
    this.visible = a.id;
    await this.cdp.send("Target.activateTarget", { targetId: a.id }).catch(() => {});
    await this.startScreencast(t);
    return {};
  }

  async hide(a: { id: string }): Promise<{}> {
    const t = this.tabs.get(a.id);
    if (t) await this.cdp.send("Page.stopScreencast", {}, t.sessionId).catch(() => {});
    if (this.visible === a.id) this.visible = null;
    return {};
  }

  async back(a: { id: string }): Promise<{}> { return this.history(a.id, -1); }
  async forward(a: { id: string }): Promise<{}> { return this.history(a.id, 1); }
  async reload(a: { id: string }): Promise<{}> { await this.cdp.send("Page.reload", {}, this.tab(a.id).sessionId); return {}; }
  async stop(a: { id: string }): Promise<{}> { await this.cdp.send("Page.stopLoading", {}, this.tab(a.id).sessionId); return {}; }

  async close(a: { id: string }): Promise<{}> {
    await this.cdp.send("Target.closeTarget", { targetId: a.id }).catch(() => {});
    this.dropTab(a.id);
    return {};
  }

  async eval(a: { id: string; script: string }): Promise<{ result: unknown }> {
    const r = await this.cdp.send<any>("Runtime.evaluate", { expression: a.script, returnByValue: true, awaitPromise: true }, this.tab(a.id).sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "script error");
    return { result: r.result?.value };
  }

  async find(a: { id: string; text: string; backwards?: boolean }): Promise<{ found: boolean }> {
    const r = await this.eval({ id: a.id, script: `window.find(${JSON.stringify(a.text)}, false, ${!!a.backwards}, true)` });
    return { found: !!r.result };
  }

  async zoom(a: { id: string; factor: number }): Promise<{}> {
    await this.cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: Math.max(0.25, Math.min(5, a.factor)) }, this.tab(a.id).sessionId);
    return {};
  }

  list(): { webviews: { id: string; url: string; title: string; loading: boolean }[] } {
    return { webviews: [...this.tabs.values()].map((t) => ({ id: t.id, url: t.url, title: t.title, loading: t.loading })) };
  }

  // ------------------------------------------------------------ input (pixels are ours, so input is too)

  mouse(id: string, params: Record<string, unknown>) { this.cdp.post("Input.dispatchMouseEvent", params, this.tab(id).sessionId); }
  key(id: string, params: Record<string, unknown>) { this.cdp.post("Input.dispatchKeyEvent", params, this.tab(id).sessionId); }
  insertText(id: string, text: string) { this.cdp.post("Input.insertText", { text }, this.tab(id).sessionId); }

  /** Engine RAM/CPU (the host measures the helper's whole process group). */
  async status(): Promise<ServiceInfo | null> {
    const r = await this.o.cap<{ service: ServiceInfo | null }>("host.service", "status", { id: SERVICE_ID });
    return r.service;
  }

  /** Disconnect and stop the helper (its RAM is freed at once). */
  async shutdown(): Promise<void> {
    this.cdp.close();
    await this.o.cap("host.service", "stop", { id: SERVICE_ID }).catch(() => {});
  }

  // ------------------------------------------------------------ internals

  private tab(id: string): Tab {
    const t = this.tabs.get(id);
    if (!t) throw new Error("No such tab.");
    return t;
  }

  private async attach(targetId: string, bounds: Bounds): Promise<Tab> {
    const { sessionId } = await this.cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
    const t: Tab = { id: targetId, sessionId, url: "about:blank", title: "New tab", loading: false, viewport: { width: Math.round(bounds.w), height: Math.round(bounds.h) } };
    this.tabs.set(targetId, t);
    this.bySession.set(sessionId, targetId);
    await Promise.all([
      this.cdp.send("Page.enable", {}, sessionId),
      this.cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId).catch(() => {}),
      this.setBounds({ id: targetId, bounds }),
    ]);
    const tree = await this.cdp.send<any>("Page.getFrameTree", {}, sessionId).catch(() => null);
    t.mainFrame = tree?.frameTree?.frame?.id;
    return t;
  }

  private async startScreencast(t: Tab) {
    const scale = dpr();
    await this.cdp.send("Page.startScreencast", { format: "jpeg", quality: this.quality, maxWidth: Math.round(t.viewport.width * scale), maxHeight: Math.round(t.viewport.height * scale), everyNthFrame: 1 }, t.sessionId);
  }

  private async history(id: string, delta: number): Promise<{}> {
    const t = this.tab(id);
    const h = await this.cdp.send<{ currentIndex: number; entries: { id: number }[] }>("Page.getNavigationHistory", {}, t.sessionId);
    const e = h.entries[h.currentIndex + delta];
    if (e) await this.cdp.send("Page.navigateToHistoryEntry", { entryId: e.id }, t.sessionId);
    return {};
  }

  private dropTab(id: string) {
    const t = this.tabs.get(id);
    if (!t) return;
    this.tabs.delete(id);
    this.bySession.delete(t.sessionId);
    if (this.visible === id) this.visible = null;
    this.emit({ event: "closed", id });
  }

  private onEvent(method: string, p: any, sessionId?: string) {
    const id = sessionId ? this.bySession.get(sessionId) : undefined;
    switch (method) {
      case "Page.screencastFrame": {
        if (!id || !sessionId) return;
        this.cdp.post("Page.screencastFrameAck", { sessionId: p.sessionId }, sessionId);
        if (id !== this.visible) return;
        const f: Frame = { id, data: p.data, width: p.metadata?.deviceWidth ?? 0, height: p.metadata?.deviceHeight ?? 0, at: performance.now() };
        for (const l of this.frameListeners) l(f);
        return;
      }
      case "Page.frameNavigated": {
        const t = id ? this.tabs.get(id) : undefined;
        if (!t || p.frame?.parentId) return;
        t.mainFrame = p.frame.id;
        t.url = p.frame.url + (p.frame.urlFragment ?? "");
        if (p.type === "BackForwardCacheRestore") t.loading = false;
        this.emit({ event: "navigated", id: t.id, url: t.url });
        // Back/forward cache restores fire no load event: pick the title up here too.
        setTimeout(() => void this.refreshTitle(t), 150);
        return;
      }
      case "Page.navigatedWithinDocument": {
        const t = id ? this.tabs.get(id) : undefined;
        if (!t || (t.mainFrame && p.frameId !== t.mainFrame)) return;
        t.url = p.url;
        this.emit({ event: "navigated", id: t.id, url: t.url });
        return;
      }
      case "Page.frameStartedLoading": {
        const t = id ? this.tabs.get(id) : undefined;
        if (!t || (t.mainFrame && p.frameId !== t.mainFrame)) return;
        t.loading = true;
        this.emit({ event: "loading", id: t.id, url: t.url });
        return;
      }
      case "Page.loadEventFired": {
        const t = id ? this.tabs.get(id) : undefined;
        if (!t) return;
        t.loading = false;
        void this.refreshTitle(t).finally(() => this.emit({ event: "loaded", id: t.id, url: t.url, title: t.title }));
        return;
      }
      case "Page.javascriptDialogOpening": {
        // No native dialogs in a streamed page: accept alerts/confirms so the page does not hang.
        if (sessionId) this.cdp.post("Page.handleJavaScriptDialog", { accept: true }, sessionId);
        return;
      }
      case "Target.targetInfoChanged": {
        const info = p.targetInfo;
        const t = this.tabs.get(info?.targetId);
        if (!t) return;
        if (info.title && info.title !== t.title) {
          t.title = info.title;
          this.emit({ event: "title", id: t.id, title: t.title });
        }
        if (info.url && info.url !== t.url) {
          t.url = info.url;
          this.emit({ event: "navigated", id: t.id, url: t.url });
        }
        return;
      }
      case "Target.targetCreated": {
        // A popup (window.open, target=_blank): the host.webview contract reports it as newWindow.
        const info = p.targetInfo;
        if (info?.type === "page" && info.openerId && this.tabs.has(info.openerId) && !this.tabs.has(info.targetId)) {
          this.emit({ event: "newWindow", id: info.targetId, url: info.url });
        }
        return;
      }
      case "Target.targetDestroyed":
        this.dropTab(p.targetId);
        return;
      case "Target.detachedFromTarget":
        if (p.targetId) this.dropTab(p.targetId);
        return;
    }
  }

  /** Headless Chromium does not always report late <title> changes: ask for the target's info. */
  async refreshTitle(t: Tab): Promise<void> {
    const r = await this.cdp.send<any>("Target.getTargetInfo", { targetId: t.id }).catch(() => null);
    const title = r?.targetInfo?.title;
    if (title && title !== t.title && this.tabs.has(t.id)) { t.title = title; this.emit({ event: "title", id: t.id, title }); }
  }

  /** Adopt a popup the page opened (after a `newWindow` event). */
  async adopt(targetId: string, bounds: Bounds): Promise<{ id: string }> {
    if (!this.tabs.has(targetId)) await this.attach(targetId, bounds);
    return { id: targetId };
  }
}

function dpr(): number {
  const d = typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(2, d);
}
