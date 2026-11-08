import type { MiniEvent } from "@mini/types";
import { isRecord } from "./protocol";

export type WSCtor = new (url: string) => WebSocket;

/** Lazily-opened host event socket (`/api/v1/events`). Opens on the first subscriber, closes after the last leaves, reconnects with backoff. */
export class EventsSocket {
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
      try { ev = JSON.parse(typeof m.data === "string" ? m.data : new TextDecoder().decode(m.data as ArrayBuffer)); } catch { return; }
      if (!isRecord(ev) || typeof ev.type !== "string") return;
      const e = ev as MiniEvent;
      this.subs.get(e.type)?.forEach((cb) => { try { cb(e); } catch (err) { console.error("[mini] event handler failed", err); } });
      this.subs.get("*")?.forEach((cb) => { try { cb(e); } catch (err) { console.error("[mini] event handler failed", err); } });
    };
    ws.onclose = () => {
      this.retire();
      if (this.ws === ws) this.ws = null;
      if (this.count > 0) {
        const delay = Math.min(10_000, 400 * 2 ** this.retry++);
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
