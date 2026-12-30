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
  /** `fetch` through the proxy. `path` starts with "/". Rejects with a plain sentence while the helper is not ready. A helper that Mini
   *  stopped meanwhile (Mini started again, background work was paused) is started again first. */
  fetch(path: string, init?: RequestInit): Promise<Response>;
  /** A `ws://` URL for a WebSocket the helper serves, carrying the app token. */
  wsUrl(path: string, query?: Record<string, string | number | undefined>): string;
  /** Stops listening for the helper's exit. Does not stop the helper (it belongs to the app until the app stops). */
  dispose(): void;
}

interface ServiceView {
  port?: number; proxy?: string; logTail?: string; running?: boolean; workspace?: string | null;
  exit?: { code?: number | null; expected?: boolean } | null;
}

const exitMessage = (command: string, code: unknown): string =>
  `${command} stopped unexpectedly${typeof code === "number" ? ` (exit code ${code})` : ""}.`;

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
  if (detail.reason === "command_missing") {
    return { message: `${command} is not installed on this computer. Install it and try again.`, logTail };
  }
  if (detail.reason === "no_workspace_folder") {
    return { message: `This workspace has no folder for ${command} to work in. Choose one in the workspace's settings and try again.`, logTail };
  }
  if (detail.reason === "workspace_not_granted") {
    return { message: `Mini did not let this app use the workspace's folder, which ${command} needs. Turn on its access to files in the app's permissions and try again.`, logTail };
  }
  if (detail.reason === "other_workspace") {
    return { message: `${command} is still running for another workspace. Restart it to use it here.`, logTail };
  }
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

/** Mini's own 404 for a helper that no longer runs, never one of the program's: the request did nothing and may be sent again. */
async function reachedNothing(answer: Response): Promise<boolean> {
  const said: unknown = await answer.clone().json().catch(() => undefined);
  const error = isRecord(said) && isRecord(said.error) ? said.error : {};
  return isRecord(error.detail) && error.detail.reason === "not_running";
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
    const base = { phase: "failed" as const, message: exitMessage(command, e.code), logTail: "" };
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
    async fetch(path, init) {
      const was = current;
      if (was.phase !== "ready") throw new MiniApiError("not_ready", `${command} is not running yet.`);
      checkProxyPath(path, true);
      const answer = await host.hostFetch(underProxy(was.proxy, path), init);
      if (answer.status !== 404 || !(await reachedNothing(answer))) return answer;
      await enqueue(async () => {
        // Quietly: what the view shows stays. The first of several requests starts it for all.
        if (current === was && (await attempt())) await launch();
      });
      if (current.phase === "ready") return host.hostFetch(underProxy(current.proxy, path), init);
      throw new MiniApiError("not_ready", current.phase === "failed" ? current.message : `${command} is not running yet.`);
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

// ---------------------------------------------------------------- stdio helpers
//
// A program that talks over stdin and stdout in `Content-Length` frames (a language server, a debug adapter):
//
//   const ls = createStdioHelper(mini, { id: "ts", command: "typescript-language-server", args: ["--stdio"], workspace: true, unusedStopMs: 60000 });
//   ls.onMessage((text) => receive(JSON.parse(text)));
//   ls.onState((s) => render(s));        // starting → ready { workspace } | failed { message, logTail, reason }
//   await ls.start();
//   ls.send(JSON.stringify(request));    // one message each way is one whole body: the host adds and removes the framing

export interface StdioHelperOptions {
  /** Names the helper inside this app. Starting an id that already runs returns that helper. One view at a time can be connected to it. */
  id: string;
  /** One of the `commands` the manifest declares for `host.service`. */
  command: string;
  /** `${dataDir}` becomes the app's own folder. */
  args?: string[];
  /** Work in the workspace's folder. The app must also hold `host.fs` with a `${workspace}` root. */
  workspace?: boolean;
  /** Stop the program once no view has been connected for this long (5 000 to 600 000 ms). Without it, it runs until the app stops. */
  unusedStopMs?: number;
}

export type StdioHelperState =
  | { phase: "idle" }
  /** `note` is a plain sentence while Mini first downloads the language the program needs, with how far it is. */
  | { phase: "starting"; note?: string }
  /** `workspace` is the absolute path of the folder it works in, when it was started with `workspace: true`. */
  | { phase: "ready"; workspace?: string }
  /** The socket dropped and is being opened again; the program still runs. `send` waits for it. A message that was on its way can be lost. */
  | { phase: "reconnecting"; workspace?: string }
  /** `reason` is the host's `detail.reason` when it gave one (`command_missing`, `no_workspace_folder`, `other_workspace`…). */
  | { phase: "failed"; message: string; logTail: string; reason?: string };

/** The parts of a `WebSocket` this uses. */
export type StdioSocket = Pick<WebSocket, "send" | "close" | "onopen" | "onmessage" | "onclose">;

export interface StdioHelperHost extends Pick<HelperHost, "cap" | "wsUrl"> {
  /** Opens the socket. Left out, the page's own `WebSocket` does; a test passes a fake. */
  openSocket?(url: string): StdioSocket;
}

export interface StdioHelper {
  state(): StdioHelperState;
  /** Calls `fn` now and after every change. Returns an unsubscribe function. */
  onState(fn: (state: StdioHelperState) => void): () => void;
  /** Calls `fn` with each message the program writes. Subscribe before `start`: a message nobody listens for is dropped. */
  onMessage(fn: (text: string) => void): () => void;
  /** Starts the program and connects. Settles when it is ready or has failed (a failure is a state, not a throw). Does nothing while it runs. */
  start(): Promise<void>;
  /** Sends one message body. Throws a plain sentence while the program is not ready. */
  send(text: string): void;
  /** Stops the program, in whichever view it was started. The state goes back to `idle`. */
  stop(): Promise<void>;
  /** Closes the socket and stops listening. The program is left to `unusedStopMs`, or to the app's end. */
  dispose(): void;
}

/** Before the one new try at a socket: a view that just closed may still hold the helper for a moment. */
const RECONNECT_MS = 300;

export function createStdioHelper(host: StdioHelperHost, options: StdioHelperOptions): StdioHelper {
  const { id, command } = options;
  let current: StdioHelperState = { phase: "idle" };
  let disposed = false;
  let socket: StdioSocket | undefined;
  let waiting: string[] = [];
  // Set when a connection lost its one new try: given back when the program says something, so a socket that opens and
  // closes at once does not loop.
  let retried = false;
  let queue: Promise<void> = Promise.resolve();
  const states = new Set<(s: StdioHelperState) => void>();
  const messages = new Set<(text: string) => void>();

  const set = (next: StdioHelperState) => {
    if (disposed) return;
    current = next;
    for (const fn of [...states]) fn(next);
  };
  const enqueue = (work: () => Promise<void>): Promise<void> => {
    const run = queue.then(work);
    queue = run.catch(() => undefined);
    return run;
  };
  const drop = () => {
    const s = socket;
    socket = undefined;
    waiting = [];
    s?.close();
  };
  const fail = (message: string, logTail: string, reason?: string) => {
    drop();
    set({ phase: "failed", message, logTail, ...(reason ? { reason } : {}) });
  };
  const status = () => host.cap<{ service?: ServiceView | null }>("host.service", "status", { id }).then((r) => r.service ?? undefined);

  /** One try at a socket; true once it is open. While it is open it is `socket`, and its close is a drop. */
  function open(proxy: string): Promise<boolean> {
    return new Promise((settle) => {
      let s: StdioSocket;
      try {
        const url = host.wsUrl(proxy); // asked for on each try: it carries the token of now
        s = host.openSocket ? host.openSocket(url) : new WebSocket(url);
      } catch { settle(false); return; }
      socket = s;
      s.onopen = () => settle(true);
      s.onmessage = (e: MessageEvent) => {
        if (socket !== s || typeof e.data !== "string") return;
        retried = false;
        for (const fn of [...messages]) fn(e.data);
      };
      s.onclose = () => {
        settle(false);
        if (socket !== s) return;
        socket = undefined;
        if (current.phase === "ready") void reconnect(proxy, current.workspace);
      };
    });
  }

  const ready = (workspace: string | undefined) => {
    set({ phase: "ready", ...(workspace ? { workspace } : {}) });
    for (const text of waiting.splice(0)) socket?.send(text);
  };

  /** The one new try, for a first connection as for a dropped one. The host closes the socket when the program ends, so
   *  this is also where an exit is noticed: what the host says of the program decides. `still` is false once the caller was
   *  overtaken by a stop or a dispose. */
  async function again(proxy: string, workspace: string | undefined, still: () => boolean): Promise<void> {
    await new Promise((r) => setTimeout(r, RECONNECT_MS));
    let service: ServiceView | undefined;
    try {
      service = await status();
    } catch {
      if (still()) fail(`Mini lost its connection to ${command}. Try again.`, "");
      return;
    }
    if (!still()) return;
    if (service?.running && !retried) {
      retried = true;
      const opened = await open(proxy);
      if (!still()) { if (opened) drop(); return; }
      if (opened) return ready(workspace);
    }
    ended(service);
  }

  /** What a helper that cannot be reached comes to. */
  function ended(service: ServiceView | undefined): void {
    const logTail = cleanLogTail(service?.logTail);
    if (service?.running) {
      fail(`${command} is running, but this view could not connect to it. It may be in use in another view.`, logTail);
    } else if (service?.exit && service.exit.expected !== true) {
      fail(exitMessage(command, service.exit.code), logTail);
    } else {
      drop();
      set({ phase: "idle" }); // stopped on purpose: by another view, or because it was unused
    }
  }

  async function reconnect(proxy: string, workspace: string | undefined): Promise<void> {
    const mine: StdioHelperState = { phase: "reconnecting", ...(workspace ? { workspace } : {}) };
    set(mine);
    await again(proxy, workspace, () => !disposed && current === mine);
  }

  async function launch(): Promise<void> {
    let mine: StdioHelperState = { phase: "starting" };
    set(mine);
    const still = () => !disposed && current === mine;
    retried = false;
    const args: Record<string, unknown> = { id, command, transport: "stdio" };
    if (options.args) args.args = options.args;
    if (options.workspace) args.workspace = true;
    if (options.unusedStopMs !== undefined) args.unusedStopMs = options.unusedStopMs;
    let service: ServiceView | undefined;
    while (!service) {
      try {
        service = (await host.cap<{ service: ServiceView }>("host.service", "start", args)).service;
      } catch (e) {
        if (!still()) return;
        const { message, logTail } = describeStartFailure(command, e);
        const reason = e instanceof MiniApiError && isRecord(e.detail) && typeof e.detail.reason === "string" ? e.detail.reason : undefined;
        if (reason !== "getting_ready") return fail(message, logTail, reason);
        // Mini is still getting the program's language: ask again.
        mine = { phase: "starting", note: message };
        set(mine);
        await new Promise((r) => setTimeout(r, 1000));
        if (!still()) return;
      }
    }
    if (!still()) return;
    const proxy = service.proxy ?? "";
    const workspace = service.workspace ?? undefined;
    const opened = await open(proxy);
    if (!still()) { if (opened) drop(); return; }
    if (opened) ready(workspace);
    else await again(proxy, workspace, still);
  }

  return {
    state: () => current,
    onState(fn) {
      states.add(fn);
      fn(current);
      return () => { states.delete(fn); };
    },
    onMessage(fn) {
      messages.add(fn);
      return () => { messages.delete(fn); };
    },
    start: () => enqueue(async () => {
      if (disposed || current.phase === "ready" || current.phase === "reconnecting") return;
      await launch();
    }),
    send(text) {
      if (current.phase === "reconnecting") waiting.push(text);
      else if (current.phase === "ready" && socket) socket.send(text);
      else throw new MiniApiError("not_ready", `${command} is not running yet.`);
    },
    stop: () => enqueue(async () => {
      drop();
      set({ phase: "idle" });
      try {
        await host.cap("host.service", "stop", { id });
      } catch {
        // Nothing to stop: the goal is met.
      }
    }),
    dispose() {
      drop();
      disposed = true;
      states.clear();
      messages.clear();
    },
  };
}
