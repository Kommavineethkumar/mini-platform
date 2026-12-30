import { MiniApiError } from "./errors";
import { type Envelope, type InitInfo, PROTOCOL, isEnvelope, parseInit } from "./protocol";

/** The two things the bridge needs from its surroundings; swapped for fakes in tests. */
export interface BridgeEnv {
  /** The shell window (`window.parent`), or null when there is none. */
  parent: { postMessage(message: unknown, targetOrigin: string): void } | null;
  /** True when the page is not framed (opened directly in a browser tab). */
  isTop: boolean;
  /** Subscribe to incoming messages. `fromParent` is true only when the sender is `parent`. */
  listen(cb: (data: unknown, fromParent: boolean) => void): () => void;
}

export function windowEnv(win: Window = window): BridgeEnv {
  return {
    parent: win.parent === win ? null : win.parent,
    isTop: win.parent === win,
    listen(cb) {
      const h = (e: MessageEvent) => cb(e.data, e.source === win.parent);
      win.addEventListener("message", h);
      return () => win.removeEventListener("message", h);
    },
  };
}

type Handler = (m: Envelope) => void;

/** Gaps between the repeats of `hello` while the shell has not answered (250, 750, 1750, 3750 ms after the first). */
export const HELLO_RETRY_GAPS_MS = [250, 500, 1000, 2000];

/** How long an app waits for `init` once the shell has said that it is on its way (`hello.wait`). */
export const INIT_WAIT_MS = 60_000;

/** A random token for one document's handshake (`hello.doc`); not a secret. */
function documentToken(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID().replace(/-/g, "");
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/** postMessage transport between the app iframe and the shell: handshake, fire-and-forget posts, request/reply. */
export class Bridge {
  private seq = 0;
  private pending = new Map<string, { resolve: (m: Envelope) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private handlers = new Map<string, Set<Handler>>();
  private off: (() => void) | null = null;
  private initDone = false;
  /**
   * The `init` message the handshake accepted, whole: beside what `InitInfo` holds, a shell may bundle the state it would
   * otherwise post right behind it (protocol `InitBundle`). Null before the handshake.
   */
  initMessage: Envelope | null = null;

  constructor(private env: BridgeEnv) {}

  /**
   * Send `hello`, wait for a valid `init` from the parent window. Rejects with a helpful error outside Mini.
   *
   * `hello` is sent again after 250, 750, 1750 and 3750 ms while no `init` has come: the shell registers a frame
   * after the frame's own document may already have loaded (a new native window, a window the OS has not shown
   * yet, a busy shell), and a `hello` nobody listens for is not queued by the browser. The shell answers every
   * `hello` the same way, so a repeated one is harmless.
   */
  handshake(timeoutMs = 4000, helloExtra: () => Record<string, unknown> = () => ({})): Promise<InitInfo> {
    const { env } = this;
    if (env.isTop || !env.parent) {
      return Promise.reject(new MiniApiError("not_in_mini", "This page is not running inside Mini (it is not framed by the shell). Open it from Mini, or pass `standalone` to mini.ready() when developing outside the shell."));
    }
    return new Promise<InitInfo>((resolve, reject) => {
      const resends: ReturnType<typeof setTimeout>[] = [];
      const stop = () => { resends.forEach(clearTimeout); resends.length = 0; };
      const giveUp = () => {
        stop();
        this.off?.(); this.off = null;
        reject(new MiniApiError("not_in_mini", `Mini did not answer the handshake within ${timeoutMs} ms. Is this page loaded by the Mini shell? (The shell must reply to {mini:1,type:"hello"} with an "init" message.)`));
      };
      let timer = setTimeout(giveUp, timeoutMs), told = false;
      this.off = env.listen((data, fromParent) => {
        if (!fromParent || !isEnvelope(data)) return;
        if (!this.initDone) {
          if (data.type === "hello.wait" && !told) {
            told = true;
            clearTimeout(timer);
            timer = setTimeout(giveUp, Math.max(timeoutMs, INIT_WAIT_MS));
          }
          if (data.type !== "init") return;
          const r = parseInit(data);
          if (!r.ok) { clearTimeout(timer); stop(); this.off?.(); this.off = null; reject(new MiniApiError("invalid_input", `Mini sent an invalid init message: ${r.problem}`)); return; }
          this.initDone = true;
          this.initMessage = data;
          clearTimeout(timer);
          stop();
          resolve(r.init);
          return;
        }
        // The shell can take live overlays back after the handshake (`overlay.live`): keep what `init` said current.
        if (data.type === "overlay.live" && typeof data.on === "boolean" && this.initMessage) this.initMessage = { ...this.initMessage, liveOverlays: data.on };
        this.dispatch(data);
      });
      // `doc` names this document: every repeat carries the same token, so the shell can tell a repeat from the
      // `hello` of a reloaded document in the same frame (a pop-out's handoff must not post its events twice).
      // `helloExtra` is read once, so every repeat says the same (the shell starts the document from the first).
      const doc = documentToken();
      const extra = helloExtra();
      const hello = () => env.parent!.postMessage({ ...extra, mini: PROTOCOL, type: "hello", doc }, "*");
      let at = 0;
      for (const gap of HELLO_RETRY_GAPS_MS) {
        at += gap;
        if (at >= timeoutMs) break;
        resends.push(setTimeout(() => { if (!this.initDone) hello(); }, at));
      }
      hello();
    });
  }

  /** Fire-and-forget message to the shell. */
  post(type: string, payload: Record<string, unknown> = {}): void {
    this.env.parent?.postMessage({ ...payload, mini: PROTOCOL, type }, "*");
  }

  /** Message that expects a reply carrying `re: <id>`. */
  request(type: string, payload: Record<string, unknown> = {}, timeoutMs = 3000): Promise<Envelope> {
    const id = `a${++this.seq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new MiniApiError("timeout", `The shell did not answer "${type}" within ${timeoutMs} ms.`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.env.parent?.postMessage({ ...payload, mini: PROTOCOL, type, id }, "*");
    });
  }

  /** Reply to a shell-initiated message (e.g. `command`). */
  reply(re: string, type: string, payload: Record<string, unknown> = {}): void {
    this.post(type, { ...payload, re });
  }

  on(type: string, cb: Handler): () => void {
    let set = this.handlers.get(type);
    if (!set) { set = new Set(); this.handlers.set(type, set); }
    set.add(cb);
    return () => set!.delete(cb);
  }

  private dispatch(m: Envelope) {
    if (m.re && this.pending.has(m.re)) {
      const p = this.pending.get(m.re)!;
      this.pending.delete(m.re);
      clearTimeout(p.timer);
      p.resolve(m);
      return;
    }
    this.handlers.get(m.type)?.forEach((h) => { try { h(m); } catch (e) { console.error("[mini] handler failed", e); } });
  }

  dispose() {
    this.off?.(); this.off = null;
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new MiniApiError("internal", "Bridge closed")); }
    this.pending.clear();
  }
}
