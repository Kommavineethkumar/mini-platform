import type { MiniEvent } from "@mini/types";
import type { Bridge } from "./bridge";
import { isRecord } from "./protocol";

export type WSCtor = new (url: string) => WebSocket;

export interface EventBus {
  subscribe(type: string, cb: (e: MiniEvent) => void): () => void;
  sendFrameAck?(id: string, seq: number, generation?: number): boolean;
  sendFrameInput?(id: string, events: unknown[], scroll?: string, viewInstance?: string): boolean;
  sendFrameBounds?(id: string, w: number, h: number, scale?: number, viewInstance?: string): boolean;
  setFramePages?(ids: readonly string[]): boolean;
  readonly connected: boolean;
  reconnect(): void;
  close(): void;
}

const DECODER = new TextDecoder();

/** The event type whose binary form the socket asks for (`?frames=binary`). */
export const FRAME_EVENT = "webview.frame";
const FRAME_HEADER_LEN = 36;

/** True when `b` is a binary `webview.frame` (`MWF1` header, `crates/mini-host/src/engines/chromium/frame_wire.rs`). */
export function isWireFrame(b: Uint8Array): boolean {
  return b.length >= FRAME_HEADER_LEN && b[0] === 0x4d && b[1] === 0x57 && b[2] === 0x46 && b[3] === 0x31;
}

/** `url` with `frames=binary` added to its query. */
export const withBinaryFrames = (url: string) => `${url}${url.includes("?") ? "&" : "?"}frames=binary`;

/** Bytes of a binary message as an `ArrayBuffer` of exactly those bytes: the buffer itself when it is one, a copy of a view's range otherwise. */
function ownBuffer(data: ArrayBuffer | ArrayBufferView): ArrayBuffer {
  if (data instanceof ArrayBuffer) return data;
  const whole = data.buffer instanceof ArrayBuffer && data.byteOffset === 0 && data.byteLength === data.buffer.byteLength;
  return whole ? (data.buffer as ArrayBuffer) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice().buffer;
}

/**
 * The connection is back after it was gone: what happened meanwhile was not heard, so whoever listens for `events.lagged` reads again
 * what they show, as when the host dropped events. `reconnected` tells the two apart for a listener that hears `hello` as well.
 */
function tellGap(subs: Map<string, Set<(e: MiniEvent) => void>>): void {
  const e = { type: "events.lagged", at: Date.now(), missed: 0, reconnected: true } as unknown as MiniEvent;
  subs.get("events.lagged")?.forEach((cb) => { try { cb(e); } catch (err) { console.error("[mini] event handler failed", err); } });
}

/**
 * Lazily-opened host event socket (`/api/v1/events`). Opens on the first subscriber, closes after the last leaves, reconnects with backoff.
 *
 * It opens with `?frames=binary` (`crates/mini-host/src/ws.rs`): a `webview.frame` the host can carry in binary comes as
 * one binary message, handed to the `webview.frame` subscribers as the `ArrayBuffer` itself (the Browser's
 * `engines/frameWire.ts` reads it without a copy); one it cannot comes as the text event, as before. `"*"` subscribers get
 * the text events only, as through the shell. With `topics`, the socket sends `events.sub` with them on every open.
 */
export class EventsSocket implements EventBus {
  private ws: WebSocket | null = null;
  /** The previous socket during a token swap: it keeps delivering until its replacement is open. */
  private outgoing: WebSocket | null = null;
  private subs = new Map<string, Set<(e: MiniEvent) => void>>();
  private count = 0;
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private framePages: readonly string[] | null = null;
  /** The socket dropped since the last `hello`. */
  private lost = false;

  constructor(private url: () => string, private ctor: WSCtor | undefined, private topics?: readonly string[]) {}

  subscribe(type: string, cb: (e: MiniEvent) => void): () => void {
    let set = this.subs.get(type);
    if (!set) { set = new Set(); this.subs.set(type, set); }
    if (!set.has(cb)) {
      set.add(cb);
      this.count++;
    }
    this.open();
    return () => {
      if (set!.delete(cb)) {
        this.count--;
        if (set!.size === 0 && this.subs.get(type) === set) this.subs.delete(type);
      }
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
    const ws = new this.ctor(withBinaryFrames(this.url()));
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.retire();
      if (this.topics) { try { ws.send(JSON.stringify({ type: "events.sub", types: this.topics })); } catch { /* onclose follows */ } }
      if (this.framePages) { try { ws.send(JSON.stringify({ type: "frames.pages", ids: this.framePages })); } catch { /* onclose follows */ } }
    };
    ws.onmessage = (m) => {
      let text: string;
      if (typeof m.data === "string") text = m.data;
      else if (m.data instanceof ArrayBuffer || ArrayBuffer.isView(m.data)) {
        const bytes = m.data instanceof ArrayBuffer ? new Uint8Array(m.data) : new Uint8Array(m.data.buffer, m.data.byteOffset, m.data.byteLength);
        if (isWireFrame(bytes)) { this.deliverFrame(ownBuffer(m.data)); return; }
        text = DECODER.decode(bytes);
      } else return;
      let ev: unknown;
      try { ev = JSON.parse(text); } catch { return; }
      if (!isRecord(ev) || typeof ev.type !== "string") return;
      const e = ev as MiniEvent;
      this.subs.get(e.type)?.forEach((cb) => { try { cb(e); } catch (err) { console.error("[mini] event handler failed", err); } });
      this.subs.get("*")?.forEach((cb) => { try { cb(e); } catch (err) { console.error("[mini] event handler failed", err); } });
      if (e.type === "hello" && this.lost) { this.lost = false; tellGap(this.subs); }
    };
    ws.onclose = () => {
      this.retire();
      this.lost = true;
      if (this.ws === ws) this.ws = null;
      if (this.count > 0) {
        const baseDelay = Math.min(10_000, 400 * 2 ** this.retry++);
        const delay = Math.round(baseDelay * (0.75 + Math.random() * 0.5));
        this.timer = setTimeout(() => { this.timer = null; if (this.count > 0) this.open(); }, delay);
      }
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  /** A binary `webview.frame`, to its subscribers as the buffer itself (typed as the event, as `MiniEventMap` says it may be). */
  deliverFrame(buf: ArrayBuffer) {
    const e = buf as unknown as MiniEvent;
    this.subs.get(FRAME_EVENT)?.forEach((cb) => { try { cb(e); } catch (err) { console.error("[mini] event handler failed", err); } });
  }

  /** Send an off-screen frame ack directly on the open event socket, bypassing HTTP/RPC. */
  sendFrameAck(id: string, seq: number, generation?: number): boolean {
    const ws = this.ws;
    if (ws?.readyState !== 1) return false;
    try {
      ws.send(generation === undefined
        ? `{"type":"frame.ack","id":${JSON.stringify(id)},"seq":${seq}}`
        : `{"type":"frame.ack","id":${JSON.stringify(id)},"seq":${seq},"generation":${generation}}`);
      return true;
    } catch {
      return false;
    }
  }

  /** Send off-screen interactive input directly on the open event socket, bypassing HTTP/RPC. */
  sendFrameInput(id: string, events: unknown[], scroll?: string, viewInstance?: string): boolean {
    const ws = this.ws;
    if (ws?.readyState !== 1) return false;
    try {
      // Zero-object template fast path for single wheel and single mouse events.
      if (events.length === 1) {
        const e = events[0] as { type?: unknown; action?: unknown; x?: unknown; y?: unknown; deltaX?: unknown; deltaY?: unknown; button?: unknown; buttons?: unknown; clickCount?: unknown; modifiers?: unknown } | null;
        if (e && e.type === "wheel" && typeof e.x === "number" && typeof e.y === "number" && typeof e.deltaX === "number" && typeof e.deltaY === "number") {
          const m = typeof e.modifiers === "number" ? e.modifiers : 0;
          const sc = scroll !== undefined ? `,"scroll":${JSON.stringify(scroll)}` : "";
          const vi = viewInstance !== undefined ? `,"viewInstance":${JSON.stringify(viewInstance)}` : "";
          ws.send(`{"type":"frame.input","id":${JSON.stringify(id)},"events":[{"type":"wheel","x":${e.x},"y":${e.y},"deltaX":${e.deltaX},"deltaY":${e.deltaY},"modifiers":${m}}]${sc}${vi}}`);
          return true;
        }
        if (e && e.type === "mouse" && typeof e.action === "string" && typeof e.x === "number" && typeof e.y === "number" && typeof e.button === "string") {
          const btns = typeof e.buttons === "number" ? e.buttons : 0;
          const cc = typeof e.clickCount === "number" ? e.clickCount : 0;
          const m = typeof e.modifiers === "number" ? e.modifiers : 0;
          const vi = viewInstance !== undefined ? `,"viewInstance":${JSON.stringify(viewInstance)}` : "";
          ws.send(`{"type":"frame.input","id":${JSON.stringify(id)},"events":[{"type":"mouse","action":${JSON.stringify(e.action)},"x":${e.x},"y":${e.y},"button":${JSON.stringify(e.button)},"buttons":${btns},"clickCount":${cc},"modifiers":${m}}]${vi}}`);
          return true;
        }
      }
      ws.send(JSON.stringify({
        type: "frame.input",
        id,
        events,
        ...(scroll !== undefined ? { scroll } : {}),
        ...(viewInstance !== undefined ? { viewInstance } : {}),
      }));
      return true;
    } catch {
      return false;
    }
  }

  /** Send off-screen viewport resize directly on the open event socket, bypassing HTTP/RPC. */
  sendFrameBounds(id: string, w: number, h: number, scale?: number, viewInstance?: string): boolean {
    const ws = this.ws;
    if (ws?.readyState !== 1) return false;
    try {
      const sc = scale !== undefined ? `,"scale":${scale}` : "";
      const vi = viewInstance !== undefined ? `,"viewInstance":${JSON.stringify(viewInstance)}` : "";
      ws.send(`{"type":"frame.bounds","id":${JSON.stringify(id)},"w":${w},"h":${h}${sc}${vi}}`);
      return true;
    } catch {
      return false;
    }
  }

  /** Restrict incoming `webview.frame` messages on this socket to the listed page ids. */
  setFramePages(ids: readonly string[]): boolean {
    this.framePages = [...ids];
    const ws = this.ws;
    if (ws?.readyState !== 1) return false;
    try {
      ws.send(JSON.stringify({ type: "frames.pages", ids: this.framePages }));
      return true;
    } catch {
      return false;
    }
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
 * subscriptions stay lazily on a direct `EventsSocket` because the host sends frames only to the app's own sockets; that
 * socket asks for binary frames and, with `events.sub`, for frames alone (the rest comes through the shell).
 * A binary frame the shell forwards (`host.frame`) reaches the same subscribers through `deliverFrame`.
 */
export class MultiplexedEvents implements EventBus {
  private subs = new Map<string, Set<(e: MiniEvent) => void>>();
  private frameSocket: EventsSocket | null = null;
  private framePages: readonly string[] | null = null;
  private muxConnected = false;
  private lost = false;
  private subQueued = false;

  constructor(
    private bridge: Bridge,
    private appId: string,
    private url: () => string,
    private ctor: WSCtor | undefined,
  ) {}

  private syncSubs() {
    if (this.subQueued) return;
    this.subQueued = true;
    queueMicrotask(() => {
      this.subQueued = false;
      this.bridge.post("events.sub", { types: [...this.subs.keys()] });
    });
  }

  subscribe(type: string, cb: (e: MiniEvent) => void): () => void {
    if (type === "webview.frame") {
      if (!this.frameSocket) {
        this.frameSocket = new EventsSocket(this.url, this.ctor, [FRAME_EVENT]);
        if (this.framePages) this.frameSocket.setFramePages(this.framePages);
      }
      return this.frameSocket.subscribe(type, cb);
    }
    let set = this.subs.get(type);
    const addedType = !set;
    if (!set) { set = new Set(); this.subs.set(type, set); }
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

  /**
   * A binary `webview.frame` the shell forwarded (`host.frame`): to this frame's `webview.frame` subscribers, the same
   * ones the frame socket serves. (This SDK subscribes to frames on that socket, not through the shell, so the shell
   * forwards none to it today; the path is here for when it does.)
   */
  deliverFrame(data: unknown) {
    if (data instanceof ArrayBuffer && isWireFrame(new Uint8Array(data))) this.frameSocket?.deliverFrame(data);
  }

  setConnected(connected: boolean) {
    const was = this.muxConnected;
    this.muxConnected = connected;
    if (connected && !was) {
      if (this.subs.size > 0) this.syncSubs();
      const hello: MiniEvent = { type: "hello", at: Date.now(), actor: { kind: "app", appId: this.appId } };
      this.subs.get("hello")?.forEach((cb) => { try { cb(hello); } catch (err) { console.error("[mini] event handler failed", err); } });
      this.subs.get("*")?.forEach((cb) => { try { cb(hello); } catch (err) { console.error("[mini] event handler failed", err); } });
      if (this.lost) { this.lost = false; tellGap(this.subs); }
    } else if (!connected) this.lost = true;
  }

  get connected(): boolean {
    return this.muxConnected || (this.frameSocket?.connected ?? false);
  }

  sendFrameAck(id: string, seq: number, generation?: number): boolean {
    return this.frameSocket?.sendFrameAck(id, seq, generation) ?? false;
  }

  sendFrameInput(id: string, events: unknown[], scroll?: string, viewInstance?: string): boolean {
    return this.frameSocket?.sendFrameInput(id, events, scroll, viewInstance) ?? false;
  }

  sendFrameBounds(id: string, w: number, h: number, scale?: number, viewInstance?: string): boolean {
    return this.frameSocket?.sendFrameBounds(id, w, h, scale, viewInstance) ?? false;
  }

  setFramePages(ids: readonly string[]): boolean {
    this.framePages = [...ids];
    return this.frameSocket?.setFramePages(this.framePages) ?? false;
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
