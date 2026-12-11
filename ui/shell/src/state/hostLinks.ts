// Links clicked outside Mini (mail, a chat, a web page). The operating system gives the address to the desktop app, the
// host holds it (crates/mini-host/src/links.rs) and tells the shell only that one waits (`link.arrived`, which carries no
// address). The main window then takes it (`POST /api/v1/links/take`, once) and opens it the way a pasted link is opened:
// through the one parser (openLink.ts), which refuses with a reason what Mini cannot use.
//
// Nothing is taken while Mini is locked or before the shell has loaded: the link stays in the host, which drops it if
// nobody asks in time, so a click never opens a view behind the lock screen or long after it was made.

export interface HostLinkDeps {
  /** The link the host holds, or null when there is none. The host gives it once. */
  take(): Promise<string | null>;
  /** The shell has loaded its apps and Mini is unlocked. */
  ready(): boolean;
  /** Open the link, or say why not (openUrl.ts `openLink`). */
  open(text: string): unknown;
}

export interface HostLinks {
  /** A link may be waiting in the host: at start, on `link.arrived`, after the socket reconnects. */
  arrived(): void;
  /** Mini was unlocked, or the shell finished loading. */
  readyChanged(): void;
  /** Settles when no take is in flight (tests). */
  idle(): Promise<void>;
}

export function createHostLinks(deps: HostLinkDeps): HostLinks {
  let waiting = false;
  let taking = false;
  let again = false;
  let inFlight: Promise<void> | null = null;

  async function takeOne(): Promise<void> {
    let url: string | null;
    try { url = await deps.take(); }
    catch { waiting = true; return; } // still in the host: asked for again at the next arrival, unlock or reconnect
    if (typeof url !== "string" || !url) return;
    // Locked while the answer was on its way: the link is dropped rather than opened behind the lock or kept here.
    if (!deps.ready()) return;
    deps.open(url);
  }

  function pump(): void {
    if (!waiting || taking || !deps.ready()) return;
    waiting = false;
    taking = true; // before the call: `take` may run, and a link may arrive, before it first yields
    inFlight = takeOne().finally(() => {
      taking = false;
      inFlight = null;
      // A newer link arrived during the take. A failed take is not retried here (it would spin on a host that is down).
      if (again) { again = false; waiting = true; pump(); }
    });
  }

  return {
    arrived() {
      if (taking) again = true; else waiting = true;
      pump();
    },
    readyChanged: pump,
    idle: async () => { while (inFlight) await inFlight; },
  };
}
