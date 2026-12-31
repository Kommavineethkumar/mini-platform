// A live view of one terminal on the computer, on the phone. The phone asks; the person answers on the computer; only then
// does the host open a stream of the shell's output (and, if the person allowed typing, take keystrokes back).
//
// Host routes (crates/mini-host/src/remote/pty.rs), all under the pairing's api base:
//   POST terminal/attach            {terminalId, write}   -> {attachId, write}; the computer shows a request
//   GET  terminal/{attach}/stream   409 "pending" until answered, 403 refused, then server-sent events:
//                                   hello {write,start,maxSeconds} · out <base64> · reset {start} · exit {code} · end {reason}
//   POST terminal/{attach}/input    {data} types, {cols,rows} resizes (a typing view only)
// A view cannot be resumed: when the connection drops the host frees it and the phone asks again.

import { friendlyError, isUnreachable } from "./model";

export type TerminalFetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface TerminalLink {
  ask(terminalId: string, write: boolean): Promise<{ attachId: string; write: boolean }>;
  /** Open the stream. Resolves with the response, or throws a `TerminalError` (pending, denied, expired, ...). */
  open(attachId: string, signal?: AbortSignal): Promise<Response>;
  input(attachId: string, data: string): Promise<void>;
  resize(attachId: string, cols: number, rows: number): Promise<void>;
  /** Stop waiting: the computer drops an ask nobody has answered yet. Best effort; an answered view is left alone. */
  cancel(attachId: string): Promise<void>;
}

export type TerminalFailure = "pending" | "denied" | "expired" | "gone" | "unpaired" | "busy" | "error";

export class TerminalError extends Error {
  constructor(readonly kind: TerminalFailure, message: string, readonly status = 0) { super(message); }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

async function failureOf(r: Response): Promise<TerminalError> {
  let body: unknown = null;
  try { body = JSON.parse(await r.text()); } catch { /* not JSON */ }
  const e = isObj(body) && isObj(body.error) ? body.error : isObj(body) ? body : {};
  const message = typeof e.message === "string" ? e.message : `Request failed (${r.status})`;
  const code = typeof e.code === "string" ? e.code : "";
  const detail = isObj(e.detail) ? e.detail : {};
  if (r.status === 401) return new TerminalError("unpaired", "This phone is no longer connected.", 401);
  if (r.status === 409 && detail.reason === "pending") return new TerminalError("pending", message, 409);
  if (r.status === 409) return new TerminalError("busy", message, 409);
  if (code === "request_expired" || r.status === 408) return new TerminalError("expired", message, r.status);
  if (r.status === 403) return new TerminalError("denied", message, 403);
  if (r.status === 404) return new TerminalError("gone", message, 404);
  return new TerminalError("error", message, r.status);
}

export function createTerminalLink(opts: { base: string; token: () => string | null; fetch: TerminalFetch }): TerminalLink {
  const base = opts.base.replace(/\/+$/, "");
  const headers = (json: boolean): Record<string, string> => {
    const token = opts.token();
    if (!token) throw new TerminalError("unpaired", "This phone is not connected yet.", 401);
    return { Authorization: `Bearer ${token}`, ...(json ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "text/event-stream" }) };
  };
  const post = async (path: string, body: unknown): Promise<unknown> => {
    const r = await opts.fetch(`${base}${path}`, { method: "POST", headers: headers(true), body: JSON.stringify(body) });
    if (!r.ok) throw await failureOf(r);
    try { return JSON.parse(await r.text()); } catch { return null; }
  };
  const seg = encodeURIComponent;
  return {
    async ask(terminalId, write) {
      const out = await post("/terminal/attach", { terminalId, write });
      if (!isObj(out) || typeof out.attachId !== "string") throw new TerminalError("error", "The computer sent no answer id.");
      return { attachId: out.attachId, write: out.write === true };
    },
    async open(attachId, signal) {
      const r = await opts.fetch(`${base}/terminal/${seg(attachId)}/stream`, { method: "GET", headers: headers(false), signal });
      if (!r.ok || !r.body) throw r.ok ? new TerminalError("error", "The computer sent no stream.") : await failureOf(r);
      return r;
    },
    async input(attachId, data) { await post(`/terminal/${seg(attachId)}/input`, { data }); },
    async resize(attachId, cols, rows) { await post(`/terminal/${seg(attachId)}/input`, { cols, rows }); },
    async cancel(attachId) {
      const r = await opts.fetch(`${base}/terminal/${seg(attachId)}`, { method: "DELETE", headers: headers(false) });
      if (!r.ok && r.status !== 404) throw await failureOf(r);
    },
  };
}

export interface SseFrame { event: string; data: string }

/** Incremental server-sent-events parser: feed it text as it arrives, get whole frames back. Comments (keepalives) are dropped. */
export function createSseParser(): (chunk: string) => SseFrame[] {
  let buffer = "";
  return (chunk) => {
    buffer += chunk.replace(/\r\n?/g, "\n");
    const frames: SseFrame[] = [];
    for (let end = buffer.indexOf("\n\n"); end >= 0; end = buffer.indexOf("\n\n")) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith(":") || !line) continue;
        const colon = line.indexOf(":");
        const field = colon < 0 ? line : line.slice(0, colon);
        const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
        if (field === "event") event = value;
        else if (field === "data") data.push(value);
      }
      if (data.length || event !== "message") frames.push({ event, data: data.join("\n") });
    }
    return frames;
  };
}

export function decodeBase64(text: string): Uint8Array {
  const bin = atob(text);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export type ViewState =
  | { phase: "idle" }
  | { phase: "asking" }
  /** Asked; the computer has not answered yet. */
  | { phase: "waiting"; attachId: string }
  /** `missed`: the last keys did not get through. */
  | { phase: "live"; attachId: string; write: boolean; maxSeconds: number; missed?: true }
  | { phase: "denied" | "expired" | "unpaired" | "error"; message: string }
  /** The view ended: the shell exited, the time ran out, the connection dropped or the person closed it. Ask again to see it again. */
  | { phase: "ended"; reason: string; code?: number | null };

export interface ViewHandlers {
  state(s: ViewState): void;
  /** Bytes of shell output; `reset` first means "clear the screen, what follows is a fresh snapshot". */
  output(bytes: Uint8Array, reset: boolean): void;
}

export interface TerminalView {
  /** Ask for the terminal and follow the answer. Resolves when the view is over. */
  run(terminalId: string, write: boolean): Promise<void>;
  /** Type into the view, after what was typed before. False when it is view-only or not live, or did not get through. */
  send(data: string): Promise<boolean>;
  resize(cols: number, rows: number): Promise<void>;
  close(): void;
}

export interface ViewOptions { pollMs?: number; waitMs?: number; sleep?(ms: number, signal: AbortSignal): Promise<void> }

const sleepFor = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  const t = setTimeout(resolve, ms);
  signal.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
});

/** The most the computer takes at once, in bytes (`INPUT_MAX` in crates/mini-host/src/remote/pty.rs). */
export const INPUT_MAX = 4096;
/** As much of the front of `text` as the computer takes at once, never part of a character. */
function firstPart(text: string): string {
  let bytes = 0, end = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    bytes += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
    if (bytes > INPUT_MAX) break;
    end += ch.length;
  }
  return text.slice(0, end);
}

/** The ask-and-wait flow, the stream reader and the send path, as one small state machine. */
export function createTerminalView(link: TerminalLink, h: ViewHandlers, opts: ViewOptions = {}): TerminalView {
  const pollMs = opts.pollMs ?? 1500;
  // The host forgets an unanswered ask after five minutes.
  const waitMs = opts.waitMs ?? 5 * 60_000;
  const sleep = opts.sleep ?? sleepFor;
  let ctl: AbortController | null = null;
  let live: Extract<ViewState, { phase: "live" }> | null = null;
  // Keys go one request after another, with what is typed meanwhile in the next: sent side by side they could overtake each other.
  let typed = "", typing: Promise<boolean> | null = null;
  const type = async (to: NonNullable<typeof live>): Promise<boolean> => {
    try {
      while (typed) {
        const part = firstPart(typed);
        typed = typed.slice(part.length);
        await link.input(to.attachId, part);
        if (live?.attachId === to.attachId && live.missed) { const { missed: _m, ...ok } = live; live = ok; h.state(live); }
      }
      return true;
    } catch {
      // What was typed behind it would mean something else without it.
      typed = "";
      if (live?.attachId === to.attachId) { live = { ...live, missed: true }; h.state(live); }
      return false;
    } finally { typing = null; }
  };

  const fail = (e: unknown): void => {
    if (e instanceof TerminalError) {
      const phase = e.kind === "denied" || e.kind === "expired" || e.kind === "unpaired" ? e.kind : e.kind === "gone" || e.kind === "busy" ? "ended" : "error";
      if (phase === "ended") h.state({ phase, reason: e.kind === "gone" ? "closed" : "busy" });
      else h.state({ phase, message: e.message });
    } else h.state({ phase: "error", message: friendlyError(e) });
  };

  return {
    async run(terminalId, write) {
      ctl?.abort();
      const mine = new AbortController();
      ctl = mine;
      live = null;
      let waiting: string | null = null;
      h.state({ phase: "asking" });
      try {
        const ask = await link.ask(terminalId, write);
        h.state({ phase: "waiting", attachId: ask.attachId });
        waiting = ask.attachId;
        const until = Date.now() + waitMs;
        let res: Response | null = null;
        while (!mine.signal.aborted) {
          try { res = await link.open(ask.attachId, mine.signal); waiting = null; break; } catch (e) {
            if (e instanceof TerminalError && e.kind !== "pending") waiting = null;
            // A phone that loses its connection while the person walks to the computer goes on waiting: the question is still there.
            const cut = !(e instanceof TerminalError) && !mine.signal.aborted && isUnreachable(e);
            if (!cut && (!(e instanceof TerminalError) || e.kind !== "pending")) throw e;
            if (Date.now() >= until) throw new TerminalError("expired", "The computer did not answer in time. Ask again.");
            await sleep(pollMs, mine.signal);
          }
        }
        if (!res || mine.signal.aborted) { h.state({ phase: "ended", reason: "closed" }); return; }
        await read(res, ask.attachId, mine.signal);
      } catch (e) {
        if (mine.signal.aborted) { h.state({ phase: "ended", reason: "closed" }); return; }
        fail(e);
      } finally {
        // Closed while still waiting: tell the computer, so its Allow prompt goes away instead of lingering.
        if (waiting && mine.signal.aborted) void link.cancel(waiting).catch(() => undefined);
        waiting = null;
        if (ctl === mine) { ctl = null; live = null; }
      }
    },
    async send(data) {
      if (!live?.write || !data) return false;
      typed += data;
      typing ??= type(live);
      return typing;
    },
    async resize(cols, rows) {
      if (!live?.write) return;
      try { await link.resize(live.attachId, cols, rows); } catch { /* the next resize tries again */ }
    },
    close() { ctl?.abort(); },
  };

  async function read(res: Response, attachId: string, signal: AbortSignal) {
    const body = res.body;
    if (!body) throw new TerminalError("error", "The computer sent no stream.");
    const reader = body.getReader();
    const decoder = new TextDecoder();
    const parse = createSseParser();
    let ended: ViewState | null = null;
    let exitCode: number | null | undefined;
    const onAbort = () => { void reader.cancel().catch(() => undefined); };
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const f of parse(decoder.decode(value, { stream: true }))) {
          let data: unknown = null;
          if (f.event !== "out") { try { data = JSON.parse(f.data); } catch { data = null; } }
          if (f.event === "hello" && isObj(data)) {
            live = { phase: "live", attachId, write: data.write === true, maxSeconds: typeof data.maxSeconds === "number" ? data.maxSeconds : 0 };
            h.state(live);
          } else if (f.event === "out") {
            try { h.output(decodeBase64(f.data), false); } catch { /* a damaged frame is skipped */ }
          } else if (f.event === "reset") h.output(new Uint8Array(0), true);
          else if (f.event === "exit" && isObj(data)) exitCode = typeof data.code === "number" ? data.code : null;
          else if (f.event === "end") ended = { phase: "ended", reason: isObj(data) && typeof data.reason === "string" ? data.reason : "closed", ...(exitCode !== undefined ? { code: exitCode } : {}) };
        }
      }
    } finally { signal.removeEventListener("abort", onAbort); live = null; }
    // The stream stopped without an "end": the connection dropped. The host has freed the view; asking again opens a new one.
    h.state(ended ?? { phase: "ended", reason: signal.aborted ? "closed" : "dropped" });
  }
}

/** What the phone says for a view that is over or refused. */
export function viewMessage(s: ViewState): string {
  switch (s.phase) {
    case "asking": return "Asking your computer…";
    case "waiting": return "Waiting for you to allow this on your computer.";
    case "denied": return "Your computer did not allow it.";
    case "expired": return "Your computer did not answer in time. Ask again.";
    case "unpaired": return "This phone is no longer connected.";
    case "error": return s.message;
    case "live": return s.missed ? "What you typed did not reach your computer. Look at the screen, then type it again." : "";
    case "ended":
      return s.reason === "exited" ? (s.code === 0 || s.code == null ? "The shell ended." : `The shell ended (exit ${s.code}).`)
        : s.reason === "limit" ? "The view reached its time limit. Ask again to keep watching."
        : ["revoked", "stopped", "expired", "unpaired"].includes(s.reason) ? "This phone's access was removed."
        : s.reason === "dropped" ? "The connection dropped. Ask again to see it."
        : s.reason === "busy" ? "A view is already open. Close it, then ask again."
        : "The view is closed.";
    default: return "";
  }
}
