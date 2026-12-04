import type { MiniEvent } from "@mini/types";
import type { Bridge } from "./bridge";
import { isRecord } from "./protocol";

export type WSCtor = new (url: string) => WebSocket;

export interface EventBus {
  subscribe(type: string, cb: (e: MiniEvent) => void): () => void;
  readonly connected: boolean;
  reconnect(): void;
  close(): void;
}

const DECODER = new TextDecoder();

/** Lazily-opened host event socket (`/api/v1/events`). Opens on the first subscriber, closes after the last leaves, reconnects with backoff. */
export class EventsSocket implements EventBus {
  private ws: WebSocket | null = null;
  /** The previous socket during a token swap: it keeps delivering until its replacement is open. */
  private outgoing: WebSocket | null = null;
  private subs = new Map<string, Set<(e: MiniEvent) => void>>();
  private count = 0;
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private url: () => string, private ctor: WSCtor | undefined) {}

  subscribe(type: string, cb: (e: MiniEvent) => void): () => void {
    let set = this.subs.get(type);
    if (!set) this.subs.set(type, (set = new Set()));
    set.add(cb);
    this.count++;
    this.open();
    return () => {
      if (set!.delete(cb)) this.count--;
      if (this.count === 0) this.close();
    };
  }

  get connected(): boolean { return !!this.ws && this.ws.readyState === 1; }

  /**
   * The app token was replaced: the live socket was opened with the old one. Open a fresh socket now (no backoff) and
   * retire the old one only once the new one is up, so events keep flowing and none arrive twice. With no subscriber
   * there is no socket; the next `subscribe` already uses the new token.
   */
  reconnect() {
    if (this.count === 0 || !this.ctor) return;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const cur = this.ws;
    this.ws = null;
    this.retry = 0;
    if (cur) {
      cur.onclose = null;
      if (cur.readyState === 1) { this.retire(); this.outgoing = cur; } // still delivering: keep it until the new one is open
      else { cur.onopen = null; cur.onmessage = null; try { cur.close(); } catch { /* already closed */ } } // never got going: drop it
    }
    this.open();
  }

  private retire() {
    const o = this.outgoing;
    this.outgoing = null;
    if (o) { o.onmessage = null; o.onclose = null; try { o.close(); } catch { /* already closed */ } }
  }

  private open() {
    if (this.ws || !this.ctor) return;
    const ws = new this.ctor(this.url());
    this.ws = ws;
    ws.onopen = () => { this.retry = 0; this.retire(); };
    ws.onmessage = (m) => {
      let ev: unknown;
      try { ev = JSON.parse(typeof m.data === "string" ? m.data : DECODER.decode(m.data as ArrayBuffer)); } catch { return; }
      if (!isRecord(ev) || typeof ev.type !== "string") return;
      const e = ev as MiniEvent;
      this.subs.get(e.type)?.forEach((cb) => { try { cb(e); } catch (err) { console.error("[mini] event handler failed", err); } });
      this.subs.get("*")?.forEach((cb) => { try { cb(e); } catch (err) { console.error("[mini] event handler failed", err); } });
    };
    ws.onclose = () => {
      this.retire();
      if (this.ws === ws) this.ws = null;
      if (this.count > 0) {
        const baseDelay = Math.min(10_000, 400 * 2 ** this.retry++);
        const delay = Math.round(baseDelay * (0.75 + Math.random() * 0.5));
        this.timer = setTimeout(() => { this.timer = null; if (this.count > 0) this.open(); }, delay);
      }
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  close() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.retire();
    const ws = this.ws;
    this.ws = null;
    if (ws) { ws.onclose = null; try { ws.close(); } catch { /* ignore */ } }
  }
}

/**
 * Shell-multiplexed host event bus: shares the shell's single `/api/v1/events` WebSocket across 100+ open apps via
 * `postMessage` (`events.sub` / `host.event`), avoiding N concurrent per-iframe WebSockets. High-rate `webview.frame`
 * subscriptions stay lazily on a direct `EventsSocket` because frames are delivered on the host's dedicated frame bus.
 */
export class MultiplexedEvents implements EventBus {
  private subs = new Map<string, Set<(e: MiniEvent) => void>>();
  private frameSocket: EventsSocket | null = null;
  private muxConnected = false;

  constructor(
    private bridge: Bridge,
    private appId: string,
    private url: () => string,
    private ctor: WSCtor | undefined,
  ) {}

  private syncSubs() {
    this.bridge.post("events.sub", { types: [...this.subs.keys()] });
  }

  subscribe(type: string, cb: (e: MiniEvent) => void): () => void {
    if (type === "webview.frame") {
      this.frameSocket ??= new EventsSocket(this.url, this.ctor);
      return this.frameSocket.subscribe(type, cb);
    }
    let set = this.subs.get(type);
    const addedType = !set;
    if (!set) this.subs.set(type, (set = new Set()));
    set.add(cb);
    if (addedType) this.syncSubs();
    if (type === "hello" && this.muxConnected) {
      queueMicrotask(() => {
        if (this.subs.get("hello")?.has(cb)) {
          try { cb({ type: "hello", at: Date.now(), actor: { kind: "app", appId: this.appId } } as MiniEvent); } catch (err) { console.error("[mini] event handler failed", err); }
        }
      });
    }
    return () => {
      if (!set!.delete(cb)) return;
      if (set!.size === 0) {
        this.subs.delete(type);
        this.syncSubs();
      }
    };
  }

  deliver(ev: unknown) {
    if (!isRecord(ev) || typeof ev.type !== "string") return;
    const e = ev as MiniEvent;
    this.subs.get(e.type)?.forEach((cb) => { try { cb(e); } catch (err) { console.error("[mini] event handler failed", err); } });
    this.subs.get("*")?.forEach((cb) => { try { cb(e); } catch (err) { console.error("[mini] event handler failed", err); } });
  }

  setConnected(connected: boolean) {
    const was = this.muxConnected;
    this.muxConnected = connected;
    if (connected && !was) {
      if (this.subs.size > 0) this.syncSubs();
      const hello: MiniEvent = { type: "hello", at: Date.now(), actor: { kind: "app", appId: this.appId } };
      this.subs.get("hello")?.forEach((cb) => { try { cb(hello); } catch (err) { console.error("[mini] event handler failed", err); } });
      this.subs.get("*")?.forEach((cb) => { try { cb(hello); } catch (err) { console.error("[mini] event handler failed", err); } });
    }
  }

  get connected(): boolean {
    return this.muxConnected || (this.frameSocket?.connected ?? false);
  }

  reconnect() {
    this.frameSocket?.reconnect();
  }

  close() {
    if (this.subs.size > 0) {
      this.subs.clear();
      this.syncSubs();
    }
    this.frameSocket?.close();
    this.frameSocket = null;
  }
}
