// Layout editor, phase 3: one edit session on one web page (docs/design/layout-editor/PHASE3.md § Edit). The shell's messages go
// into the page's edit runtime through `host.webview` `eval` (the only way into a native page an app has), and what the runtime
// queued comes back on the answer of the same call, or of a drain call while the session lasts (a native page cannot post to the
// app). Every message back is validated (`parsePageMessage`) before anyone sees it, and the session ends the moment the page is
// no longer at the site it started on.
import type { LayoutEditFromApp, LayoutEditToApp } from "@mini/types/layoutEdit";
import { bootScript, drainScript, handleScript, parsePageMessage, parsePageReply, siteOverrides, stopScript } from "./siteLayout";

export interface RelayDeps {
  /** `host.webview` eval on the page's view (pages.ts `evalIn`). */
  evalPage(script: string): Promise<unknown>;
  /** The site key the session edits (`siteKey` of the tab's URL when it started). */
  site: string;
  /** The site key of the tab as the Browser knows it now (its own record of the URL, never the page's word). */
  currentSite(): string | null;
  /** The text of the runtime's IIFE (sdk/js/dist/layout-edit.iife.js). */
  runtimeSource(): Promise<string>;
  /** Validated messages for the shell. */
  emit(msg: LayoutEditFromApp): void;
  /** The session ended by itself (navigation, the page went away, the runtime would not start). */
  onEnd?(reason: string): void;
  nonce?: string;
  /** Drain interval while the page is busy (default 120 ms); after `IDLE_AFTER` empty drains it slows to `idleMs` (default 600 ms). */
  pollMs?: number;
  idleMs?: number;
  setInterval?(fn: () => void, ms: number): unknown;
  clearInterval?(t: unknown): void;
}

const FAILURES_MAX = 8;
const IDLE_AFTER = 10;

const randomNonce = () => {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(36).padStart(2, "0")).join("").replace(/[^A-Za-z0-9]/g, "").slice(0, 32).padEnd(16, "0");
};

export class PageEditRelay {
  readonly nonce: string;
  private state: "idle" | "booting" | "on" | "ended" = "idle";
  private queue: LayoutEditToApp[] = [];
  private chain: Promise<void> = Promise.resolve();
  private boot: Promise<unknown> | null = null;
  private timer: unknown = null;
  /** Dropped page messages (tests and diagnostics). */
  dropped = 0;
  private empty = 0;
  private failures = 0;
  private idle = false;

  constructor(private d: RelayDeps) { this.nonce = d.nonce ?? randomNonce(); }

  get active() { return this.state === "booting" || this.state === "on"; }

  /** Boot the runtime in the page. Resolves true when it is up (and `layoutEdit.ready` went out). */
  async start(): Promise<boolean> {
    if (this.state !== "idle") return this.state === "on";
    this.state = "booting";
    try {
      const src = await this.d.runtimeSource();
      if (this.state !== "booting") return false;
      this.boot = this.d.evalPage(bootScript(this.nonce, this.d.site, src));
      const r = await this.boot as { key?: unknown; ok?: unknown } | null;
      if (this.state !== "booting") return false;
      if (!r || r.ok !== true || r.key !== this.d.site || this.d.currentSite() !== this.d.site) { this.end("the page did not start the editor"); return false; }
    } catch (e) {
      this.end(`the page did not start the editor: ${(e as Error)?.message ?? e}`);
      return false;
    } finally { this.boot = null; }
    this.state = "on";
    this.d.emit({ type: "layoutEdit.ready", supported: true });
    const q = this.queue; this.queue = [];
    for (const m of q) this.send(m);
    this.poll(false);
    return true;
  }

  private poll(idle: boolean) {
    if (this.state !== "on") return;
    if (this.timer !== null) (this.d.clearInterval ?? ((t) => clearInterval(t as ReturnType<typeof setInterval>)))(this.timer);
    this.idle = idle;
    const every = this.d.setInterval ?? ((fn, ms) => setInterval(fn, ms));
    this.timer = every(() => { if (this.state === "on") this.run(drainScript(this.nonce)); }, idle ? this.d.idleMs ?? 600 : this.d.pollMs ?? 120);
  }

  /** A shell → app message for the page. Overrides are cut to `auto:` regions first (all a site has). */
  send(msg: LayoutEditToApp) {
    if (this.state === "ended") return;
    if (this.state !== "on") { this.queue.push(msg); return; }
    this.empty = 0;
    if (this.idle) this.poll(false);
    const m = msg as LayoutEditToApp & { overrides?: unknown };
    const clean = "overrides" in m ? { ...m, overrides: siteOverrides(m.overrides) } : m;
    this.run(handleScript(this.nonce, clean));
  }

  /** End the session and take the runtime out of the page (it removes its sheet; put the saved one back once this resolves). */
  async stop(): Promise<void> {
    if (this.state === "ended") return;
    const wasOn = this.state === "on";
    const boot = this.boot;
    this.end(null);
    // Boot may have installed the runtime before its reply reached the Browser. Remove that exact slot too.
    if (boot) await boot.catch(() => {});
    if (wasOn || boot) { await this.chain.catch(() => {}); await this.d.evalPage(stopScript(this.nonce)).catch(() => {}); }
  }

  private end(reason: string | null) {
    if (this.state === "ended") return;
    this.state = "ended";
    this.queue = [];
    if (this.timer !== null) { (this.d.clearInterval ?? ((t) => clearInterval(t as ReturnType<typeof setInterval>)))(this.timer); this.timer = null; }
    if (reason !== null) this.d.onEnd?.(reason);
  }

  /** Calls into the page run one at a time, in order, so a drain never overtakes the message before it. */
  private run(script: string) {
    this.chain = this.chain.then(async () => {
      if (this.state !== "on") return;
      let raw: unknown;
      try { raw = await this.d.evalPage(script); } catch {
        // A busy or navigating page: the next drain tries again. A page that never answers (asleep, gone) ends the session.
        if (++this.failures >= FAILURES_MAX) this.end("the page stopped answering");
        return;
      }
      this.failures = 0;
      this.take(raw);
    });
  }

  /** What came back from the page. Only answered from the session's site, and only while the Browser still shows that site. */
  private take(raw: unknown) {
    if (this.state !== "on") return;
    const r = parsePageReply(raw);
    if (!r) { this.dropped++; return; }
    if (r.key !== this.d.site || this.d.currentSite() !== this.d.site) { this.end("the page left the site"); return; }
    if (r.gone) { this.end("the page reloaded"); return; }
    for (const m of r.msgs) {
      const ok = parsePageMessage(m, this.d.site);
      if (ok) this.d.emit(ok); else this.dropped++;
    }
    // Poll fast while the person works, slowly while nothing happens.
    if (r.msgs.length) { this.empty = 0; if (this.idle) this.poll(false); }
    else if (++this.empty >= IDLE_AFTER && !this.idle) this.poll(true);
  }
}
