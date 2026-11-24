// The app's own PTY socket. It speaks the host's `/api/v1/ws/pty/{id}` protocol (binary frames carry the terminal
// bytes both ways; small JSON text frames carry control) and adds flow control on top, which `mini.pty.connect`
// cannot send:
//
//   host -> app   {"type":"hello","flow":{...}}   the host understands acknowledgements
//   app  -> host  {"type":"flow"}                 please wait for me (sent only after a hello, so an older host never sees it)
//   app  -> host  {"type":"ack","bytes":N}        N more output bytes have been processed by xterm
//   app  -> host  {"type":"resize","cols","rows"} unchanged
//   host -> app   {"type":"exit","code":N}        the shell ended
//
// Output arrives as binary frames. The host pauses the shell while more than about 2 MiB are un-acknowledged, which
// is what keeps a runaway `cat` from burying the webview in queued messages (WebSocket has no backpressure of its own).

export interface LinkSocket {
  binaryType: string;
  readyState: number;
  onopen: ((ev?: unknown) => void) | null;
  onclose: ((ev?: unknown) => void) | null;
  onerror: ((ev?: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  send(data: string | ArrayBufferLike | ArrayBufferView): void;
  close(): void;
}

/** Acknowledge in steps of this many bytes (one ack per ~32 KiB processed, never one per chunk). */
export const ACK_STEP = 32 * 1024;
/** ... and the remainder after this much quiet. */
export const IDLE_ACK_MS = 100;

/** Why a link closed: `exit` when the host had said the shell ended, `lost` when the connection went away on its own. */
export type CloseReason = "exit" | "lost";

export class PtyLink {
  readonly ready: Promise<void>;
  private ws: LinkSocket;
  private dataCbs = new Set<(d: Uint8Array) => void>();
  private exitCbs = new Set<(c: number | null) => void>();
  private closeCbs = new Set<(reason: CloseReason) => void>();
  private backlog: Uint8Array[] = [];
  private exited: { code: number | null } | null = null;
  private flow = false;
  private owed = 0;
  private enc = new TextEncoder();
  private idle: ReturnType<typeof setTimeout> | null = null;
  /** Bytes received / acknowledged so far (diagnostics and tests). */
  received = 0;
  acked = 0;
  /** Frames of any kind received so far (a reattach that gets none has not really come back). */
  messages = 0;

  constructor(url: string, open: (url: string) => LinkSocket = (u) => new WebSocket(u) as unknown as LinkSocket) {
    const ws = (this.ws = open(url));
    ws.binaryType = "arraybuffer";
    let opened!: () => void, failed!: (e: Error) => void;
    this.ready = new Promise<void>((res, rej) => { opened = res; failed = rej; });
    this.ready.catch(() => {});
    ws.onopen = () => opened();
    ws.onerror = () => failed(new Error("Could not open the terminal connection."));
    ws.onclose = () => { failed(new Error("The terminal connection closed.")); this.closeCbs.forEach((cb) => cb(this.closeReason())); };
    ws.onmessage = (m) => { this.messages++; this.message(m.data); };
  }

  private message(d: unknown): void {
    if (typeof d === "string") {
      if (d.startsWith("{")) {
        try {
          const j = JSON.parse(d) as { type?: unknown; code?: unknown; flow?: unknown };
          if (j && j.type === "hello") { if (j.flow) { this.flow = true; this.raw(JSON.stringify({ type: "flow" })); } return; }
          if (j && j.type === "exit") { this.exited = { code: typeof j.code === "number" ? j.code : null }; this.exitCbs.forEach((cb) => cb(this.exited!.code)); return; }
          if (j && typeof j.type === "string") return; // a control frame this version does not know
        } catch { /* plain text that starts with "{" */ }
      }
      this.emit(this.enc.encode(d));
    } else if (d instanceof ArrayBuffer) this.emit(new Uint8Array(d));
    else if (ArrayBuffer.isView(d)) this.emit(new Uint8Array(d.buffer, d.byteOffset, d.byteLength));
  }

  private emit(u: Uint8Array): void {
    this.received += u.length;
    if (!this.dataCbs.size) { this.backlog.push(u); return; }
    this.dataCbs.forEach((cb) => cb(u));
  }

  private raw(x: string | ArrayBufferLike | ArrayBufferView): void { if (this.ws.readyState === 1) this.ws.send(x); }

  /** Output bytes. Data that arrived before the first listener is replayed to it (this is how scrollback shows on reattach). */
  onData(cb: (d: Uint8Array) => void): () => void {
    this.dataCbs.add(cb);
    if (this.backlog.length) { const b = this.backlog; this.backlog = []; b.forEach((u) => cb(u)); }
    return () => { this.dataCbs.delete(cb); };
  }
  onExit(cb: (code: number | null) => void): () => void { this.exitCbs.add(cb); if (this.exited) cb(this.exited.code); return () => { this.exitCbs.delete(cb); }; }
  private closeReason(): CloseReason { return this.exited ? "exit" : "lost"; }
  onClose(cb: (reason: CloseReason) => void): () => void { this.closeCbs.add(cb); return () => { this.closeCbs.delete(cb); }; }

  send(data: string | Uint8Array): void { this.raw(typeof data === "string" ? this.enc.encode(data) : data); }
  resize(cols: number, rows: number): void { this.raw(JSON.stringify({ type: "resize", cols, rows })); }

  /** Whether the host asked for acknowledgements. */
  get flowControlled(): boolean { return this.flow; }

  /** `n` more output bytes have been parsed by the terminal. Sends an acknowledgement every `ACK_STEP` bytes. */
  processed(n: number): void {
    this.owed += n;
    if (!this.flow) return;
    if (this.owed >= ACK_STEP) { this.flush(); return; }
    // A remainder below the step is acknowledged once output goes quiet, so it never adds up to the host's limit.
    if (this.idle === null) this.idle = setTimeout(() => { this.idle = null; this.flush(); }, IDLE_ACK_MS);
  }

  /** Acknowledge whatever is owed now (call when the terminal goes idle, so a small remainder is not left outstanding). */
  flush(): void {
    if (this.idle !== null) { clearTimeout(this.idle); this.idle = null; }
    if (!this.flow || this.owed <= 0) return;
    const n = this.owed; this.owed = 0; this.acked += n;
    this.raw(JSON.stringify({ type: "ack", bytes: n }));
  }

  close(): void {
    if (this.idle !== null) { clearTimeout(this.idle); this.idle = null; }
    this.ws.onclose = () => this.closeCbs.forEach((cb) => cb(this.closeReason()));
    try { this.ws.close(); } catch { /* ignore */ }
  }
}
