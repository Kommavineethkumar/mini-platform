// Events WebSocket client with reconnect + exponential backoff (CONTRACT § 7).
import type { MiniEvent } from "@mini/types";

/** 0.5 s, 1 s, 2 s … capped at 15 s; `rand` in [0,1) adds up to 25 % jitter. Pure so it can be tested. */
export function backoffDelay(attempt: number, rand = Math.random()): number {
  const base = Math.min(15_000, 500 * 2 ** Math.max(0, attempt));
  return Math.round(base * (1 + 0.25 * rand));
}

export const eventsUrl = (hostUrl: string, token: string) => `${hostUrl.replace(/^http/i, "ws").replace(/\/$/, "")}/api/v1/events?token=${encodeURIComponent(token)}`;

export interface EventClientOpts {
  url: () => string;
  onEvent: (ev: MiniEvent) => void;
  /** Called with true on every (re)connect and false when the socket drops. `again` is true for reconnects. */
  onStatus?: (online: boolean, again: boolean) => void;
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
  let everOpen = false;

  const connect = () => {
    if (closed) return;
    let sock: WebSocket;
    try { sock = new WS(o.url()); } catch { schedule(); return; }
    ws = sock;
    sock.onopen = () => {
      const again = everOpen;
      everOpen = true;
      attempt = 0;
      o.onStatus?.(true, again);
    };
    sock.onmessage = (m) => {
      try {
        const ev = JSON.parse(String(m.data));
        if (ev && typeof ev.type === "string") o.onEvent(ev as MiniEvent);
      } catch { /* ignore malformed frames */ }
    };
    sock.onclose = () => {
      if (ws === sock) ws = null;
      o.onStatus?.(false, everOpen);
      schedule();
    };
    sock.onerror = () => { try { sock.close(); } catch { /* already closing */ } };
  };
  const schedule = () => {
    if (closed) return;
    timer(connect, backoffDelay(attempt++));
  };

  connect();
  return {
    close() { closed = true; try { ws?.close(); } catch { /* noop */ } },
  };
}
