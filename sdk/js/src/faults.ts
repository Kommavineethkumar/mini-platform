// A fault in the app's own page, reported to the shell. The frame is sandboxed with an opaque origin, so the shell cannot see
// the page's console or its document: an error thrown after the app loaded would leave it on its own broken page with
// nothing around it saying so. The runtime listens for an uncaught error or an unhandled promise rejection and posts
// `app.error {kind, blank, message}`: `blank` says whether the page has nothing left on it to look at (the root emptied by a
// throw while rendering), checked a moment after the error so a page that was still painting is not called blank. The shell
// shows a quiet "Reload" notice, or its error state when the page is blank. At most three reports a document, and a
// message already reported is not sent again.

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
// WebKit (Mini's own window on macOS and Linux) hides the words of every error in a sandboxed page: that note and a real failure both
// arrive as this, with no error object, file or line. The words cannot tell them apart, so `watchNotes` goes by when it was raised.
const HIDDEN = "Script error.";
const hidden = (e: ErrorEvent) => !e.error && !e.filename && !e.lineno && e.message === HIDDEN;

/**
 * Says whether a hidden error is the resize note. The browser raises the note at most once a frame, straight after that frame's
 * resize callbacks and before any other work, so it is one that comes then with no callback having just thrown. A callback that
 * throws raises its own error first, and that one is a fault. Observers made before this runs are not seen: their note is
 * reported, as a fault would be.
 */
function watchNotes(win: Window & typeof globalThis): { isNote: () => boolean; stop: () => void } {
  const Native = win.ResizeObserver;
  if (typeof Native !== "function") return { isNote: () => false, stop: () => {} };
  let due = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settle = () => { timer = undefined; due = false; };
  const Watched = new Proxy(Native, {
    construct(target, args: [ResizeObserverCallback], self) {
      const call = args[0];
      if (typeof call !== "function") return Reflect.construct(target, args, self);
      const watched: ResizeObserverCallback = function (this: ResizeObserver, entries, observer) {
        due = false;
        call.call(this, entries, observer);
        due = true;
        timer ??= setTimeout(settle, 0); // the next task: the frame, and its note, are over
      };
      return Reflect.construct(target, [watched], self);
    },
  });
  win.ResizeObserver = Watched;
  return {
    isNote: () => { const was = due; due = false; return was; },
    stop: () => { clearTimeout(timer); settle(); if (win.ResizeObserver === Watched) win.ResizeObserver = Native; },
  };
}

const describe = (v: unknown): string => {
  const m = v instanceof Error ? v.message : typeof v === "string" ? v : typeof (v as { message?: unknown } | null)?.message === "string" ? (v as { message: string }).message : "";
  return m.replace(/\s+/g, " ").trim().slice(0, MESSAGE_MAX);
};

/** Report uncaught errors and unhandled rejections in `doc`'s window to the shell. Returns a function that stops. */
export function installFaultReporter(t: FaultTransport, doc: Document): () => void {
  const win = doc.defaultView;
  if (!win) return () => {};
  const notes = watchNotes(win);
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
    if (hidden(e) && notes.isNote()) return;
    report("error", e.error ?? e.message);
  };
  const onRejection = (e: PromiseRejectionEvent) => report("rejection", e.reason);
  win.addEventListener("error", onError);
  win.addEventListener("unhandledrejection", onRejection);
  return () => {
    notes.stop();
    win.removeEventListener("error", onError);
    win.removeEventListener("unhandledrejection", onRejection);
    for (const x of timers) clearTimeout(x);
    timers.clear();
  };
}
