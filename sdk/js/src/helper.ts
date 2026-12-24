// A helper panel: a view that shows a program the app keeps running with `host.service` (CONTRACT § 3.5).
//
//   const panel = createHelper(mini, { id: "dash", command: "node", args: ["server.js", "${port}"] });
//   panel.subscribe((s) => render(s));   // starting → ready { proxy } | failed { message, logTail }
//   await panel.start();
//   const res = await panel.fetch("/stats");   // through the authenticated loopback proxy, never a raw 127.0.0.1 port
//   panel.restart();                           // the Restart button of the failed state
//
// This file holds what every such view needs and gets wrong by hand: the start / wait-for-port / failed lifecycle, the
// last lines the program printed when it failed, a restart that cannot race itself, and the proxy path. It draws nothing:
// a view turns each state into its own screen (see `developer/examples/hello-panel`).
import type { MiniEvent } from "@mini/types";
import type { CapCaller } from "./caps";
import { MiniApiError } from "./errors";
import { isRecord } from "./protocol";

export interface HelperOptions {
  /** Names the helper inside this app. Starting an id that already runs returns that helper. */
  id: string;
  /** One of the `commands` the manifest declares for `host.service`. */
  command: string;
  /** `${port}` becomes the free loopback port the host picked and `${dataDir}` the app's own folder. */
  args?: string[];
  /** How long the helper has to open its port. The host's default is 15 s; at most 60 s. */
  readyTimeoutMs?: number;
}

export type HelperState =
  | { phase: "idle" }
  /** `note` is a plain sentence while Mini first downloads the language the program needs, with how far it is. */
  | { phase: "starting"; note?: string }
  /** `proxy` is the path on the host that reaches the helper (`/api/v1/service/{app}/{id}`); use `fetch`, `url` or `wsUrl`. */
  | { phase: "ready"; proxy: string; port: number }
  /** `message` is a plain sentence. `logTail` is the last output of the program ("" when it printed nothing). */
  | { phase: "failed"; message: string; logTail: string };

/** What the helper needs from `mini`: the real `mini` object satisfies it, and so does a fake in a test. */
export interface HelperHost extends Pick<CapCaller, "cap"> {
  on(event: string, cb: (e: MiniEvent) => void): () => void;
  hostFetch(path: string, init?: RequestInit): Promise<Response>;
  wsUrl(path: string, query?: Record<string, string | number | undefined>): string;
}

export interface Helper {
  state(): HelperState;
  /** Calls `fn` now and after every change. Returns an unsubscribe function. */
  subscribe(fn: (state: HelperState) => void): () => void;
  /** Starts the helper and settles when it is ready or has failed (a failure is a state, not a throw). Calling it while it starts or runs does nothing. */
  start(): Promise<void>;
  /** Stops the helper and starts it again. */
  restart(): Promise<void>;
  /** Stops the helper. Its state goes back to `idle`. */
  stop(): Promise<void>;
  /** `fetch` through the proxy. `path` starts with "/". Rejects with a plain sentence while the helper is not ready. */
  fetch(path: string, init?: RequestInit): Promise<Response>;
  /** A `ws://` URL for a WebSocket the helper serves, carrying the app token. */
  wsUrl(path: string, query?: Record<string, string | number | undefined>): string;
  /** Stops listening for the helper's exit. Does not stop the helper (it belongs to the app until the app stops). */
  dispose(): void;
}

interface ServiceView { port?: number; proxy?: string; logTail?: string; running?: boolean }

const MAX_LOG_CHARS = 2000;

/** The last lines of a program's output, without terminal colour codes and capped so a view can show it whole. */
export function cleanLogTail(raw: unknown): string {
  if (typeof raw !== "string") return "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the point is to remove the escape character of colour codes
  const plain = raw.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").replace(/\r\n?/g, "\n").trimEnd();
  return plain.length > MAX_LOG_CHARS ? plain.slice(plain.length - MAX_LOG_CHARS) : plain;
}

/** One plain sentence for why a start failed, with the program's last output when the host sent it. */
export function describeStartFailure(command: string, e: unknown): { message: string; logTail: string } {
  const code = e instanceof MiniApiError ? e.code : "";
  const detail = e instanceof MiniApiError && isRecord(e.detail) ? e.detail : {};
  const logTail = cleanLogTail(detail.logTail);
  if (code === "forbidden" || code === "capability_not_declared" || code === "capability_not_granted") {
    return { message: `Mini did not let this app run ${command}. Turn on its helper program in the app's permissions and try again.`, logTail };
  }
  if (detail.reason === "not_ready" || code === "timeout") {
    return { message: `${command} started but did not open its port in time. It may still be busy starting, or it may have stopped.`, logTail };
  }
  if (detail.reason === "exited") {
    return { message: `${command} stopped as soon as it started.`, logTail };
  }
  if (e instanceof MiniApiError && e.message) return { message: e.message, logTail };
  return { message: `${command} could not be started.`, logTail };
}

/** A path after the proxy prefix must stay under it: it starts with one "/", has no `..` segment (plain or percent-encoded)
 *  and no backslash. `wsUrl` takes its query separately, so a `?` or `#` in its path is refused. */
function checkProxyPath(path: string, allowQuery: boolean): void {
  const bad = (why: string) => new MiniApiError("invalid_input", `The helper path "${path}" ${why}`);
  if (typeof path !== "string" || !path.startsWith("/")) throw bad('must start with "/".');
  if (path.startsWith("//")) throw bad('must not start with "//".');
  const cut = path.search(/[?#]/);
  if (cut >= 0 && !allowQuery) throw bad("must not carry a query; pass it as the query argument.");
  const plain = cut >= 0 ? path.slice(0, cut) : path;
  let decoded = plain;
  try { decoded = decodeURIComponent(plain); } catch { throw bad("is not a valid path."); }
  if (decoded.includes("\\") || decoded.split("/").includes("..")) throw bad('must not climb out of the helper with "..".');
}

/** The host routes `/service/{app}/{id}` and `/service/{app}/{id}/{path}` but not the empty path behind a trailing slash,
 *  so a request for the helper's root goes to the proxy path itself. */
const underProxy = (proxy: string, path: string): string => `${proxy}${path.replace(/^\/(?=$|[?#])/, "")}`;

export function createHelper(host: HelperHost, options: HelperOptions): Helper {
  const { id, command } = options;
  let current: HelperState = { phase: "idle" };
  let disposed = false;
  // The one start or stop in flight. Calls queue behind it, so a double click on Restart is one restart, not two races.
  let queue: Promise<void> = Promise.resolve();
  const listeners = new Set<(s: HelperState) => void>();

  const set = (next: HelperState) => {
    if (disposed) return;
    current = next;
    for (const fn of [...listeners]) fn(next);
  };
  const enqueue = (work: () => Promise<void>): Promise<void> => {
    const run = queue.then(work);
    queue = run.catch(() => undefined);
    return run;
  };

  async function launch(): Promise<void> {
    set({ phase: "starting" });
    for (;;) {
      const wait = await attempt();
      if (!wait || disposed) return;
      set({ phase: "starting", note: wait });
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  /** One start. Answers a sentence when Mini is still getting the program's language: ask again. */
  async function attempt(): Promise<string | undefined> {
    try {
      const args: Record<string, unknown> = { id, command };
      if (options.args) args.args = options.args;
      if (options.readyTimeoutMs !== undefined) args.readyTimeoutMs = options.readyTimeoutMs;
      const { service } = await host.cap<{ service: ServiceView }>("host.service", "start", args);
      if (typeof service.proxy !== "string" || typeof service.port !== "number") {
        set({ phase: "failed", message: `${command} is running but has no port, so this view cannot reach it. Start it with \${port} in its arguments.`, logTail: cleanLogTail(service.logTail) });
        return;
      }
      set({ phase: "ready", proxy: service.proxy, port: service.port });
    } catch (e) {
      if (e instanceof MiniApiError && isRecord(e.detail) && e.detail.reason === "getting_ready") return e.message;
      set({ phase: "failed", ...describeStartFailure(command, e) });
    }
    return undefined;
  }

  async function halt(): Promise<void> {
    try {
      await host.cap("host.service", "stop", { id });
    } catch {
      // Nothing to stop (it never started or already exited): the goal of stopping is met.
    }
  }

  // An exit the app did not ask for. The event carries the exit code; the output comes from `status`.
  const offExit = host.on("service.exited", (e) => {
    if (e.id !== id || e.expected === true || current.phase !== "ready") return;
    if (typeof e.proxy === "string" && e.proxy !== current.proxy) return; // the same helper in another workspace
    const code = typeof e.code === "number" ? ` (exit code ${e.code})` : "";
    const base = { phase: "failed" as const, message: `${command} stopped unexpectedly${code}.`, logTail: "" };
    set(base);
    host.cap<{ service?: ServiceView }>("host.service", "status", { id }).then(
      (r) => { if (current === base) set({ ...base, logTail: cleanLogTail(r.service?.logTail) }); },
      () => undefined,
    );
  });

  return {
    state: () => current,
    subscribe(fn) {
      listeners.add(fn);
      fn(current);
      return () => { listeners.delete(fn); };
    },
    start: () => enqueue(async () => {
      if (current.phase === "ready") return;
      await launch();
    }),
    restart: () => enqueue(async () => {
      set({ phase: "starting" });
      await halt();
      await launch();
    }),
    stop: () => enqueue(async () => {
      await halt();
      set({ phase: "idle" });
    }),
    fetch(path, init) {
      if (current.phase !== "ready") return Promise.reject(new MiniApiError("not_ready", `${command} is not running yet.`));
      try { checkProxyPath(path, true); } catch (e) { return Promise.reject(e); }
      return host.hostFetch(underProxy(current.proxy, path), init);
    },
    wsUrl(path, query) {
      if (current.phase !== "ready") throw new MiniApiError("not_ready", `${command} is not running yet.`);
      checkProxyPath(path, false);
      return host.wsUrl(underProxy(current.proxy, path), query);
    },
    dispose() {
      disposed = true;
      offExit();
      listeners.clear();
    },
  };
}
