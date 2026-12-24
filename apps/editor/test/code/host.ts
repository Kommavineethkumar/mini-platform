// A pretend Mini for Code help through the whole Editor: files in memory or in a real folder, storage, and `host.service` with a
// socket each. What a program is, is the test's to say: a real one from its pipes (program.ts) or a function that answers.
import type { Transport } from "../../src/code/rpc";

/** What a program is sent, as it came: each test looks at the part it is about. */
// biome-ignore lint/suspicious/noExplicitAny: any shape of JSON, only read by tests
export type Json = any;
type Answer = (method: string, params: Json, say: (message: object) => void) => unknown;
export interface FakeProgram { transport: Transport & { stderr?(): string; kill?(): void } }
/** A program that answers by method. `say` sends the Editor a message of its own. */
export function pretendProgram(answer: Answer, got: { method: string; params: Json }[]): FakeProgram {
  let hear = (_: string) => {};
  const say = (m: object) => hear(JSON.stringify({ jsonrpc: "2.0", ...m }));
  return { transport: {
    send: (body) => {
      const m = JSON.parse(body) as { id?: number; method?: string; params?: unknown };
      if (!m.method) return;
      got.push({ method: m.method, params: m.params });
      const result = answer(m.method, m.params, say);
      if (m.id !== undefined) queueMicrotask(() => say({ id: m.id, result: result ?? null }));
    },
    onMessage: (fn) => { hear = fn; }, onClose: () => {}, close: () => {},
  } };
}

export interface FakeHost {
  kv: Map<string, unknown>;
  /** Which commands are on this computer. */
  installed: Record<string, string | null>;
  root: string;
  run(command: string, args: string[]): FakeProgram;
  /** Every start and stop, by command. */
  log: string[];
  refuse?: { code: string; message: string; detail?: object };
}
/** `mini.cap` for `host.service`, and the socket class that reaches what it started. */
export function serviceOf(host: () => FakeHost) {
  const running = new Map<string, { program: FakeProgram; command: string; sockets: Set<{ onclose: (() => void) | null }>; up: boolean }>();
  const end = (id: string) => { const r = running.get(id); if (!r?.up) return; r.up = false; r.program.transport.kill?.(); for (const s of [...r.sockets]) s.onclose?.(); };
  class Socket {
    onopen: (() => void) | null = null; onmessage: ((e: { data: string }) => void) | null = null; onclose: (() => void) | null = null;
    private readonly r;
    constructor(url: string) {
      this.r = running.get(url.slice(url.lastIndexOf("/") + 1));
      this.r?.sockets.add(this);
      this.r?.program.transport.onMessage((body) => this.onmessage?.({ data: body }));
      queueMicrotask(() => (this.r?.up ? this.onopen?.() : this.onclose?.()));
    }
    send(body: string) { this.r?.program.transport.send(body); }
    close() { this.r?.sockets.delete(this); this.onclose?.(); }
  }
  const cap = async (id: string, op: string, args: { id?: string; command?: string; args?: string[] } = {}, fail: (e: FakeHost["refuse"] & object) => Error): Promise<unknown> => {
    if (id !== "host.service") throw new Error(`No ${id}`);
    const h = host();
    if (op === "probe") return { commands: Object.entries(h.installed).map(([command, path]) => ({ command, path })), dataDir: "/data" };
    if (op === "start") {
      if (h.refuse) throw fail(h.refuse);
      h.log.push(`start ${args.command}`);
      const program = h.run(args.command ?? "", args.args ?? []), key = args.id ?? "";
      running.set(key, { program, command: args.command ?? "", sockets: new Set(), up: true });
      program.transport.onClose(() => end(key));
      return { service: { proxy: `/api/v1/service/dev.mini.editor/${key}`, workspace: h.root, running: true } };
    }
    const r = running.get(args.id ?? "");
    if (op === "stop") { if (r?.up) h.log.push(`stop ${r.command}`); end(args.id ?? ""); return { stopped: !!r }; }
    return { service: r ? { running: r.up, workspace: h.root, exit: r.up ? null : { code: 1, expected: false }, logTail: r.program.transport.stderr?.() ?? "" } : null, log: r?.program.transport.stderr?.() ?? "" };
  };
  return { cap, Socket, endAll: () => { for (const id of running.keys()) end(id); running.clear(); } };
}
