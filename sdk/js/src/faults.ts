// A fault in the app's own page, reported to the shell. The frame is sandboxed with an opaque origin, so the shell cannot see
// the page's console or its document: an error thrown after the app loaded would leave it on its own broken page with
// nothing around it saying so. The runtime listens for an uncaught error or an unhandled promise rejection and posts
// `app.error {kind, blank, message}`: `blank` says whether the page has nothing left on it to look at (the root emptied by a
// throw while rendering), checked a moment after the error so a page that was still painting is not called blank. The shell
// shows a quiet "Reload" notice, or its error state when the page is blank. At most three reports a document, and a
// message already reported is not sent again.

import { thrownIn } from "./thrown";

export interface FaultTransport { post(type: string, payload: Record<string, unknown>): void }

const SETTLE_MS = 300;
const MAX_REPORTS = 3;
const MESSAGE_MAX = 160;
// Things a page shows on its own, besides text.
const MEDIA = "img,svg,canvas,video,audio,iframe,object,embed,input,textarea,select,button,[contenteditable]";

/** True when the document has no text and nothing else to see: an empty `<body>` or an emptied app root. */
export function isBlankPage(doc: Document): boolean {
  const body = doc.body;
  if (!body) return true;
  // biome-ignore lint/performance/useDomNodeTextContent: innerText is the rendered text, so a body whose only text is hidden still counts as blank; textContent would not
  const text = (body as HTMLElement).innerText ?? body.textContent ?? "";
  if (text.trim()) return false;
  return !body.querySelector(MEDIA);
}

// The browser's note that a resize observer's callback changed layout it had already measured. It carries no error object, breaks
// nothing and is raised by ordinary responsive layouts (a narrow window), so it is not a fault of the page.
const BENIGN = /^ResizeObserver loop (completed with undelivered notifications|limit exceeded)/;
// What the window hears in place of an error's words where the browser hides them (`thrown.ts`).
const HIDDEN = "Script error.";
const hidden = (e: ErrorEvent) => !e.error && !e.filename && !e.lineno && e.message === HIDDEN;

const describe = (v: unknown): string => {
  const m = v instanceof Error ? v.message : typeof v === "string" ? v : typeof (v as { message?: unknown } | null)?.message === "string" ? (v as { message: string }).message : "";
  return m.replace(/\s+/g, " ").trim().slice(0, MESSAGE_MAX);
};

/** Report uncaught errors and unhandled rejections in `doc`'s window to the shell. Returns a function that stops. */
export function installFaultReporter(t: FaultTransport, doc: Document): () => void {
  const win = doc.defaultView;
  if (!win) return () => {};
  const thrown = thrownIn(win);
  let sent = 0;
  const seen = new Set<string>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const report = (kind: "error" | "rejection", what: unknown) => {
    if (sent + timers.size >= MAX_REPORTS) return;
    const message = describe(what);
    if (BENIGN.test(message)) return;
    if (seen.has(`${kind}:${message}`)) return;
    seen.add(`${kind}:${message}`);
    const timer = setTimeout(() => {
      timers.delete(timer);
      sent++;
      t.post("app.error", { kind, blank: isBlankPage(doc), message });
    }, SETTLE_MS);
    timers.add(timer);
  };
  const onError = (e: ErrorEvent) => {
    // A failed <img>/<script> load fires `error` at the element in the capture phase only; this listener is on the window's
    // bubble phase, so it sees scripts' uncaught errors, not resource failures.
    if (!hidden(e) || !thrown) return report("error", e.error ?? e.message);
    const own = thrown.take();
    if (own) return report("error", describe(own.error) || HIDDEN);
    if (!thrown.isResizeNote()) report("error", HIDDEN);
  };
  const onRejection = (e: PromiseRejectionEvent) => report("rejection", e.reason);
  win.addEventListener("error", onError);
  win.addEventListener("unhandledrejection", onRejection);
  return () => {
    win.removeEventListener("error", onError);
    win.removeEventListener("unhandledrejection", onRejection);
    for (const x of timers) clearTimeout(x);
    timers.clear();
  };
}
