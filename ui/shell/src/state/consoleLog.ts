// The shell's own console warnings and errors, and uncaught errors, go to the desktop's log file
// (docs/dev/LOGS.md): `window.ipc.postMessage({type: "log", level, text})`. Only the shell's window can send it:
// the desktop wraps every message with a per-launch nonce that app frames do not have, and drops the rest.
// Nothing here reads app content. In a plain browser (`mini serve --dev`) there is no `window.ipc`: it does nothing.

export type LogPost = (msg: { type: "log"; level: "warn" | "error"; text: string }) => void;

const MAX_TEXT = 800;
/** At most this many lines per window per minute, so a render loop cannot flood the file. */
const MAX_PER_MINUTE = 30;

function one(v: unknown): string {
  if (typeof v === "string") return v;
  if (v instanceof Error) return `${v.name}: ${v.message}${v.stack ? ` at ${v.stack.split("\n")[1]?.trim() ?? ""}` : ""}`;
  try { return typeof v === "object" && v !== null ? JSON.stringify(v) : String(v); } catch { return Object.prototype.toString.call(v); }
}

/** Console arguments as one line, capped. */
export function formatArgs(args: unknown[]): string {
  const s = args.map(one).join(" ").replace(/\s+/g, " ").trim();
  return s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}...` : s;
}

/** Wire console.warn/error, `error` and `unhandledrejection` to `post`. Returns a function that undoes it. */
export function installConsoleLog(post: LogPost, now: () => number = Date.now, target: Window & typeof globalThis = window): () => void {
  let windowStart = 0;
  let count = 0;
  const send = (level: "warn" | "error", text: string) => {
    const t = now();
    if (t - windowStart > 60_000) { windowStart = t; count = 0; }
    if (count >= MAX_PER_MINUTE) return;
    count++;
    try { post({ type: "log", level, text }); } catch { /* the log must never break the shell */ }
  };
  const c = target.console;
  const origWarn = c.warn, origError = c.error;
  c.warn = (...a: unknown[]) => { send("warn", formatArgs(a)); origWarn.apply(c, a); };
  c.error = (...a: unknown[]) => { send("error", formatArgs(a)); origError.apply(c, a); };
  const onError = (e: ErrorEvent) => send("error", `uncaught: ${e.message || "error"}${e.filename ? ` (${e.filename.split("/").pop()}:${e.lineno})` : ""}`);
  const onRejection = (e: PromiseRejectionEvent) => send("error", `unhandled rejection: ${formatArgs([e.reason])}`);
  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onRejection);
  return () => { c.warn = origWarn; c.error = origError; target.removeEventListener("error", onError); target.removeEventListener("unhandledrejection", onRejection); };
}

/** The desktop's IPC channel, when there is one. */
export function desktopLogPost(): LogPost | undefined {
  const ipc = (window as unknown as { ipc?: { postMessage(m: string): void } }).ipc;
  return ipc ? (msg) => ipc.postMessage(JSON.stringify(msg)) : undefined;
}
