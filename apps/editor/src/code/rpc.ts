// Code help (Labs, `labsCode`): JSON-RPC 2.0 over anything that carries one message body at a time (the Editor uses a helper's
// socket, the tests a real program's pipes). Requests can be given up on: the other side is told, and a late answer is dropped.

/** Carries whole JSON-RPC bodies, without the Content-Length lines. */
export interface Transport {
  send(body: string): void;
  onMessage(fn: (body: string) => void): void;
  /** The other side is gone. Called at most once. */
  onClose(fn: () => void): void;
  close(): void;
}

export class RpcError extends Error {
  constructor(readonly code: number, message: string) { super(message); this.name = "RpcError"; }
}
/** Our own ends of a request, beside the protocol's codes. */
export const TIMED_OUT = -1, GAVE_UP = -2, CLOSED = -3;
export const METHOD_NOT_FOUND = -32601, REQUEST_CANCELLED = -32800, CONTENT_MODIFIED = -32801, SERVER_CANCELLED = -32802;
/** The program had something newer to do: the same question can be asked again. */
export const askAgain = (e: unknown): boolean => e instanceof RpcError && (e.code === CONTENT_MODIFIED || e.code === SERVER_CANCELLED);

export interface RequestOptions { timeoutMs?: number; signal?: AbortSignal }
export interface Rpc {
  request(method: string, params: unknown, options?: RequestOptions): Promise<unknown>;
  notify(method: string, params?: unknown): void;
  /** Answers the other side's requests; what is thrown becomes the error answer. */
  onRequest(fn: (method: string, params: unknown) => unknown): void;
  onNotify(fn: (method: string, params: unknown) => void): void;
  onClose(fn: () => void): void;
  readonly closed: boolean;
  close(): void;
}

interface Waiting { resolve(value: unknown): void; reject(e: Error): void; done(): void }
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function connect(transport: Transport, defaultTimeoutMs = 10_000): Rpc {
  const waiting = new Map<number, Waiting>();
  const closers = new Set<() => void>();
  let next = 1, closed = false;
  let answer: (method: string, params: unknown) => unknown = () => { throw new RpcError(METHOD_NOT_FOUND, "Not supported"); };
  let told: (method: string, params: unknown) => void = () => {};

  const send = (message: Record<string, unknown>) => {
    if (closed) return;
    try { transport.send(JSON.stringify({ jsonrpc: "2.0", ...message })); } catch { end(); }
  };
  const end = () => {
    if (closed) return;
    closed = true;
    for (const w of [...waiting.values()]) { w.done(); w.reject(new RpcError(CLOSED, "The program has stopped.")); }
    waiting.clear();
    for (const fn of closers) fn();
  };
  const reply = async (id: unknown, method: string, params: unknown) => {
    try { send({ id, result: (await answer(method, params)) ?? null }); }
    catch (e) { send({ id, error: { code: e instanceof RpcError ? e.code : -32603, message: e instanceof Error ? e.message : "Failed" } }); }
  };

  transport.onMessage((body) => {
    let m: unknown;
    try { m = JSON.parse(body); } catch { return; } // not a message: nothing here can be answered
    if (!isObject(m)) return;
    if (typeof m.method === "string") {
      if (m.id !== undefined && m.id !== null) void reply(m.id, m.method, m.params);
      else told(m.method, m.params);
      return;
    }
    const w = typeof m.id === "number" ? waiting.get(m.id) : undefined;
    if (!w) return; // given up on
    waiting.delete(m.id as number);
    w.done();
    if (isObject(m.error)) w.reject(new RpcError(typeof m.error.code === "number" ? m.error.code : -32603, typeof m.error.message === "string" ? m.error.message : "The program could not answer."));
    else w.resolve(m.result ?? null);
  });
  transport.onClose(end);

  return {
    get closed() { return closed; },
    request(method, params, options = {}) {
      if (closed) return Promise.reject(new RpcError(CLOSED, "The program has stopped."));
      if (options.signal?.aborted) return Promise.reject(new RpcError(GAVE_UP, "No longer needed."));
      const id = next++;
      return new Promise((resolve, reject) => {
        const leave = (code: number, words: string) => {
          if (!waiting.delete(id)) return;
          done();
          send({ method: "$/cancelRequest", params: { id } });
          reject(new RpcError(code, words));
        };
        const onAbort = () => leave(GAVE_UP, "No longer needed.");
        const timer = setTimeout(() => leave(TIMED_OUT, "The program took too long to answer."), options.timeoutMs ?? defaultTimeoutMs);
        const done = () => { clearTimeout(timer); options.signal?.removeEventListener("abort", onAbort); };
        options.signal?.addEventListener("abort", onAbort);
        waiting.set(id, { resolve, reject, done });
        send({ id, method, params });
      });
    },
    notify: (method, params) => send({ method, ...(params === undefined ? {} : { params }) }),
    onRequest: (fn) => { answer = fn; },
    onNotify: (fn) => { told = fn; },
    onClose: (fn) => { closers.add(fn); },
    close: () => { end(); transport.close(); },
  };
}
