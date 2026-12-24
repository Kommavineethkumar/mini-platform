// Events WebSocket client with reconnect + exponential backoff (CONTRACT § 7).
import { batch } from "@preact/signals";
import type { MiniEvent } from "@mini/types";

/** 0.5 s, 1 s, 2 s … capped at 15 s; `rand` in [0,1) adds up to 25 % jitter. Pure so it can be tested. */
export function backoffDelay(attempt: number, rand = Math.random()): number {
  const base = Math.min(15_000, 500 * 2 ** Math.max(0, attempt));
  return Math.round(base * (1 + 0.25 * rand));
}

export const eventsUrl = (hostUrl: string, token: string) => `${hostUrl.replace(/^http/i, "ws").replace(/\/$/, "")}/api/v1/events?token=${encodeURIComponent(token)}`;

const eventSockets = new Set<WebSocket>();
let remoteEventsWanted = false;

function sendRemoteInterest(socket: WebSocket) {
  try { socket.send(JSON.stringify({ type: "remote.events", active: remoteEventsWanted })); }
  catch { /* the next connection sends the current interest */ }
}

/** A Remote frame in this Shell window asked for the host's remote.state event. */
export function setRemoteEventInterest(wanted: boolean) {
  if (remoteEventsWanted === wanted) return;
  remoteEventsWanted = wanted;
  for (const socket of eventSockets) sendRemoteInterest(socket);
}

/** A socket's `events.sub` (`crates/mini-host/src/ws.rs`): only these `types` (`"*"`: all), and with `"*"` all but `except`. */
export interface EventTopics { types: string[]; except?: string[] }

export interface EventTopicsSource {
  current(): EventTopics;
  /** Calls `fn` after `current()` changed; returns the unsubscribe. */
  watch(fn: () => void): () => void;
}

/** `url` with `frames=binary` added to its query. */
export const withBinaryFrames = (url: string) => `${url}${url.includes("?") ? "&" : "?"}frames=binary`;

function sendTopics(socket: WebSocket, topics: EventTopics) {
  try { socket.send(JSON.stringify({ type: "events.sub", ...topics })); }
  catch { /* the next connection sends the current topics */ }
}

export interface EventClientOpts {
  url: () => string;
  onEvent: (ev: MiniEvent) => void;
  /** Called with true on every (re)connect and false when the socket drops. `again` is true for reconnects. */
  onStatus?: (online: boolean, again: boolean) => void;
  /**
   * Set: the socket opens with `?frames=binary` (`crates/mini-host/src/ws.rs`), so a `webview.frame` the host can carry
   * in binary arrives as one binary message (`MWF1…`, `engines/chromium/frame_wire.rs`) and is handed here as it is.
   * Every other message stays text, and a frame that cannot be carried in binary still comes as a text event.
   */
  onBinary?: (data: ArrayBuffer) => void;
  /** What the socket asks for with `events.sub`: sent on every (re)connect and again each time `watch` reports a change. */
  topics?: EventTopicsSource;
  /** Injection points for tests. */
  WebSocketImpl?: typeof WebSocket;
  setTimeoutImpl?: typeof setTimeout;
}

export function createEventClient(o: EventClientOpts) {
  const WS = o.WebSocketImpl ?? WebSocket;
  const timer = o.setTimeoutImpl ?? setTimeout;
  let ws: WebSocket | null = null;
  let attempt = 0;
  let closed = false;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let everOpen = false;
  const queuedEvents: MiniEvent[] = [];
  let flushScheduled = false;
  const flushEvents = () => {
    flushScheduled = false;
    if (closed || !queuedEvents.length) { queuedEvents.length = 0; return; }
    const pending = queuedEvents.splice(0, queuedEvents.length);
    batch(() => {
      for (const event of pending) {
        if (closed) break;
        o.onEvent(event);
      }
    });
  };

  const connect = () => {
    waiting = undefined;
    if (closed) return;
    let sock: WebSocket;
    try { sock = new WS(o.onBinary ? withBinaryFrames(o.url()) : o.url()); } catch { schedule(); return; }
    if (o.onBinary) sock.binaryType = "arraybuffer";
    ws = sock;
    sock.onopen = () => {
      if (closed || ws !== sock) return;
      eventSockets.add(sock);
      sendRemoteInterest(sock);
      // A new socket starts with every type: say again what this one should be sent.
      if (o.topics) sendTopics(sock, o.topics.current());
      const again = everOpen;
      everOpen = true;
      attempt = 0;
      o.onStatus?.(true, again);
    };
    sock.onmessage = (m) => {
      if (typeof m.data !== "string") {
        if (o.onBinary && m.data instanceof ArrayBuffer) o.onBinary(m.data);
        return;
      }
      try {
        const ev = JSON.parse(m.data);
        if (ev && typeof ev.type === "string") {
          queuedEvents.push(ev as MiniEvent);
          if (!flushScheduled) {
            flushScheduled = true;
            queueMicrotask(flushEvents);
          }
        }
      } catch { /* ignore malformed frames */ }
    };
    sock.onclose = () => {
      eventSockets.delete(sock);
      if (ws === sock) ws = null;
      o.onStatus?.(false, everOpen);
      schedule();
    };
    sock.onerror = () => { try { sock.close(); } catch { /* already closing */ } };
  };
  const schedule = () => {
    if (closed) return;
    waiting = timer(connect, backoffDelay(attempt++));
  };

  const unwatch = o.topics?.watch(() => {
    if (ws && eventSockets.has(ws) && o.topics) sendTopics(ws, o.topics.current());
  });

  connect();
  return {
    /** Try now in place of waiting out the delay, and count the tries from the start again. Does nothing while connected or connecting. */
    retryNow() {
      if (waiting === undefined || closed) return;
      clearTimeout(waiting);
      attempt = 0;
      connect();
    },
    close() {
      closed = true;
      unwatch?.();
      if (ws) eventSockets.delete(ws);
      try { ws?.close(); } catch { /* noop */ }
    },
  };
}
