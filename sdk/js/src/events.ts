import type { MiniEvent } from "@mini/types";
import { isRecord } from "./protocol";

export type WSCtor = new (url: string) => WebSocket;

/** Lazily-opened host event socket (`/api/v1/events`). Opens on the first subscriber, closes after the last leaves, reconnects with backoff. */
export class EventsSocket {
  private ws: WebSocket | null = null;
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

  private open() {
    if (this.ws || !this.ctor) return;
    const ws = new this.ctor(this.url());
    this.ws = ws;
    ws.onopen = () => { this.retry = 0; };
    ws.onmessage = (m) => {
      let ev: unknown;
      try { ev = JSON.parse(typeof m.data === "string" ? m.data : new TextDecoder().decode(m.data as ArrayBuffer)); } catch { return; }
      if (!isRecord(ev) || typeof ev.type !== "string") return;
      const e = ev as MiniEvent;
      this.subs.get(e.type)?.forEach((cb) => { try { cb(e); } catch (err) { console.error("[mini] event handler failed", err); } });
      this.subs.get("*")?.forEach((cb) => { try { cb(e); } catch (err) { console.error("[mini] event handler failed", err); } });
    };
    ws.onclose = () => {
      this.ws = null;
      if (this.count > 0) {
        const delay = Math.min(10_000, 400 * 2 ** this.retry++);
        this.timer = setTimeout(() => { this.timer = null; if (this.count > 0) this.open(); }, delay);
      }
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  close() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const ws = this.ws;
    this.ws = null;
    if (ws) { ws.onclose = null; try { ws.close(); } catch { /* ignore */ } }
  }
}
