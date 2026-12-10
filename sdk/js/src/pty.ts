import type { CapCaller } from "./caps";

export interface PtySpawnOptions {
  cwd?: string; cols?: number; rows?: number; env?: Record<string, string>;
  /** The program to run instead of the login shell: an absolute path, or a bare name looked up on PATH (custom profiles). */
  shell?: string;
  /** Arguments for `shell`. */
  args?: string[];
  /** A name the person gave this terminal (shown instead of the shell's title). */
  name?: string;
  /** Answer a program's status probe (OSC 7501) so agent CLIs report what they are doing. */
  programStatus?: boolean;
}
/** What a program says about itself in its terminal output (OSC 7501). Self-reported: treat it as a label, never as proof. */
export interface PtyProgramStatus {
  state: "idle" | "working" | "blocked" | "done" | "error" | string;
  /** What a blocked program waits for. */
  kind?: "permission" | "question" | "auth" | string | null;
  /** The program's short id (`claude`, `codex`), as it sent it. */
  app?: string | null;
  /** 0 to 100, while working or blocked. */
  progress?: number | null;
  /** The program's own one-line note. */
  msg?: string | null;
  /** When `state` or `kind` last changed (ms since the epoch). */
  at?: number;
  /** When the program last sent this report, a repeat of the same state included (ms since the epoch); `at` on an older host. */
  seen?: number;
}
export interface PtySession {
  id: string; pid?: number; cwd?: string; shell?: string; title?: string; cols?: number; rows?: number;
  status?: "running" | "exited" | string; exitCode?: number | null; createdAt?: number; startedAt?: number;
  /** Where the shell started; `cwd` is the folder it last announced (OSC 7), else this. */
  startCwd?: string;
  /** The name a person gave (`rename`); `title` mirrors it. `oscTitle` is what the shell set. */
  customName?: string | null; oscTitle?: string | null;
  /** Shell integration (OSC 133): the last command's exit code and whether one is running now. */
  lastExitCode?: number | null; commandRunning?: boolean;
  bells?: number; lastOutputAt?: number | null;
  /** What the program running in the session last said about itself (OSC 7501), if anything. */
  program?: PtyProgramStatus | null;
  [k: string]: unknown;
}

export interface PtySnapshot { id: string; text: string; bytes: number; truncated: boolean }

export interface PtyConnection {
  /** Send keyboard input (text is UTF-8 encoded into a binary frame). */
  send(data: string | Uint8Array): void;
  /** Output (binary frames). Data that arrived before the first listener is replayed to it — this is how scrollback shows up on reattach. */
  onData(cb: (data: Uint8Array) => void): () => void;
  onExit(cb: (code: number | null) => void): () => void;
  onClose(cb: () => void): () => void;
  /**
   * This connection fell too far behind and the host starts it over: the output that follows is the session's recent
   * scrollback again, not a continuation. Clear what was drawn when this fires. Without a listener the connection puts a
   * terminal reset (`ESC c`) in front of that output instead, so a terminal emulator fed by `onData` clears itself.
   */
  onReset(cb: () => void): () => void;
  resize(cols: number, rows: number): void;
  close(): void;
  /** Resolves when the socket is open, rejects if it could not be opened. */
  ready: Promise<void>;
}

export interface PtyApi {
  spawn(opts?: PtySpawnOptions): Promise<PtySession>;
  list(): Promise<PtySession[]>;
  /** Close a session. A running one is hung up and stays in `list()` until its process exits (call `kill` again then
   * to remove it); an ended one is removed at once. */
  kill(id: string): Promise<void>;
  resize(id: string, cols: number, rows: number): Promise<void>;
  write(id: string, data: string): Promise<void>;
  /** One session's live metadata. */
  info(id: string): Promise<PtySession>;
  /** Name a session (`null` or "" clears it). */
  rename(id: string, name: string | null): Promise<PtySession>;
  /** Report the folder or title from the view's own shell-integration parsing. */
  update(id: string, meta: { cwd?: string; title?: string }): Promise<PtySession>;
  /** Recent scrollback as plain text (ANSI stripped), for export or search. */
  snapshot(id: string, maxBytes?: number): Promise<PtySnapshot>;
  connect(id: string): PtyConnection;
}

export interface PtyDeps extends CapCaller {
  wsUrl(path: string): string;
  openSocket(url: string): WebSocket;
}

export function makePty(d: PtyDeps): PtyApi {
  return {
    async spawn(opts = {}) {
      const r = await d.cap<any>("host.pty", "spawn", { cols: 80, rows: 24, ...opts });
      return { ...r, id: String(r.id) };
    },
    async list() {
      const r = await d.cap<PtySession[] | { sessions: PtySession[] }>("host.pty", "list", {});
      return Array.isArray(r) ? r : r?.sessions ?? [];
    },
    async kill(id) { await d.cap("host.pty", "kill", { id }); },
    async resize(id, cols, rows) { await d.cap("host.pty", "resize", { id, cols, rows }); },
    async write(id, data) { await d.cap("host.pty", "write", { id, data }); },
    info: (id) => d.cap<PtySession>("host.pty", "info", { id }),
    rename: (id, name) => d.cap<PtySession>("host.pty", "rename", { id, name: name || null }),
    update: (id, meta) => d.cap<PtySession>("host.pty", "update", { id, ...meta }),
    snapshot: (id, maxBytes) => d.cap<PtySnapshot>("host.pty", "snapshot", maxBytes ? { id, maxBytes } : { id }),
    connect(id) { return connectPty(d.wsUrl(`/api/v1/ws/pty/${encodeURIComponent(id)}`), (u) => d.openSocket(u)); },
  };
}

/** RIS (`ESC c`): a terminal emulator clears its screen, scrollback and modes. */
const RESET = new Uint8Array([0x1b, 0x63]);

/** Exposed for tests: open the PTY socket at an explicit URL. */
export function connectPty(url: string, open: (url: string) => WebSocket): PtyConnection {
  const ws = open(url);
  ws.binaryType = "arraybuffer";
  const dataCbs = new Set<(d: Uint8Array) => void>();
  const exitCbs = new Set<(c: number | null) => void>();
  const closeCbs = new Set<() => void>();
  const resetCbs = new Set<() => void>();
  let backlog: Uint8Array[] = [];
  let exited: { code: number | null } | null = null;
  const enc = new TextEncoder();

  const emitData = (u: Uint8Array) => {
    if (!dataCbs.size) { backlog.push(u); return; }
    dataCbs.forEach((cb) => cb(u));
  };

  let opened!: () => void, failed!: (e: Error) => void;
  const ready = new Promise<void>((res, rej) => { opened = res; failed = rej; });
  ready.catch(() => {});
  ws.onopen = () => opened();
  ws.onerror = () => failed(new Error("Could not open the terminal connection."));
  ws.onclose = () => { failed(new Error("The terminal connection closed.")); closeCbs.forEach((cb) => cb()); };
  ws.onmessage = (m) => {
    const d = m.data as unknown;
    if (typeof d === "string") {
      // JSON control frames: {type:"exit", code} and {type:"reset"}. Anything else is treated as text output.
      if (d.startsWith("{")) {
        try {
          const j = JSON.parse(d);
          if (j && j.type === "exit") { exited = { code: typeof j.code === "number" ? j.code : null }; exitCbs.forEach((cb) => cb(exited!.code)); return; }
          if (j && j.type === "reset") {
            // What follows repeats output this connection already delivered. Drop what nobody read yet, and have the
            // reader start clean: its own handler if it has one, else the terminal's own "reset everything".
            backlog = [];
            if (!resetCbs.size) emitData(RESET.slice());
            for (const cb of resetCbs) cb();
            return;
          }
          if (j && typeof j.type === "string") return; // unknown control frame
        } catch { /* plain text that starts with "{" */ }
      }
      emitData(enc.encode(d));
    } else if (d instanceof ArrayBuffer) emitData(new Uint8Array(d));
    else if (ArrayBuffer.isView(d)) emitData(new Uint8Array(d.buffer, d.byteOffset, d.byteLength));
  };

  const sendRaw = (x: string | ArrayBufferLike | ArrayBufferView) => { if (ws.readyState === 1) ws.send(x as any); };
  return {
    ready,
    send: (data) => sendRaw(typeof data === "string" ? enc.encode(data) : data),
    onData(cb) {
      dataCbs.add(cb);
      if (backlog.length) { const b = backlog; backlog = []; b.forEach((u) => cb(u)); }
      return () => { dataCbs.delete(cb); };
    },
    onExit(cb) { exitCbs.add(cb); if (exited) cb(exited.code); return () => { exitCbs.delete(cb); }; },
    onClose(cb) { closeCbs.add(cb); return () => { closeCbs.delete(cb); }; },
    onReset(cb) { resetCbs.add(cb); return () => { resetCbs.delete(cb); }; },
    resize: (cols, rows) => sendRaw(JSON.stringify({ type: "resize", cols, rows })),
    close() { ws.onclose = () => closeCbs.forEach((cb) => cb()); try { ws.close(); } catch { /* ignore */ } },
  };
}
