// Pre-mended, STA-10 "Host unreachable" (design hub settings.html#premended and #kind: "A full-window version exists for host
// loss"; FLOWS.md STA-10). A window that could not start because Mini's host did not answer showed a bare line: a headline,
// the raw words and a Try again that reloads. With the lab on, the window shows the three-part card instead: what happened,
// what is safe, and the one thing to do. The words are here; frame/HostLost.tsx draws them and App.tsx picks it.
//
// The switch at start: the lab lives in the host's core settings, which a window that cannot reach its host cannot read. So
// every window that did read them keeps the last value it saw on this device (`BOOT_KEY`, the shell's local storage, one
// "1" or "0" and nothing else), and a window that fails to start reads that. A device that never read the switch, or the
// person who turned it off, gets the old screen.
//
// What the words may claim, and why each is true: the window failed before it opened anything (`boot` never became ready,
// or its own code never loaded), so nothing in it was lost; whatever the apps saved is kept by the host, which this card
// cannot see, so it says nothing about that. The host card tries again by itself only by asking the host whether it
// answers (`hostAnswered`); once it answers the window starts again, as a reload would. That is the reconnect resuming, not
// a new act: nothing is sent or changed. The session and code cards reload only on the person's press.
//
// Pure: no preact, no store.
import { classifyMessage } from "../pages/common/fixPlanners";
import { clockTime } from "../state/offlineModel";

/** Where a window keeps the last Pre-mended switch it read from the host, so the start screen can follow it. */
export const BOOT_KEY = "mini.premended.boot";

type Store = Pick<Storage, "getItem" | "setItem">;

/** The last switch value this device read, or false when it never read one (or cannot keep one). */
export function readBootSwitch(store: Store | undefined): boolean {
  try { return store?.getItem(BOOT_KEY) === "1"; } catch { return false; }
}

/** Keep the switch value just read from the host. A store that refuses (private mode, full) keeps nothing. */
export function keepBootSwitch(store: Store | undefined, on: boolean): void {
  try { if (store?.getItem(BOOT_KEY) !== (on ? "1" : "0")) store?.setItem(BOOT_KEY, on ? "1" : "0"); } catch { /* nothing kept */ }
}

/** Which of the start failures it is: the host did not answer, it no longer knows this window, this window's own code did
 *  not load, or something else (its own words, as they were). */
export type BootFailure = "host" | "session" | "code" | "other";

/** `explain` (api/client.ts) for a lost session: the host answered, but no longer knows this window's token. */
const SESSION_LOST = /^Mini lost its session with this\b/i;

export function bootFailure(error: string, o: { code?: boolean } = {}): BootFailure {
  if (o.code) return "code";
  if (SESSION_LOST.test(error.trim())) return "session";
  const k = classifyMessage(error);
  return k === "host" || k === "net" ? "host" : "other";
}

export interface BootWords {
  kind: BootFailure;
  title: string;
  happened: string;
  safe: string;
  todo: string;
  /** The one button: "retry" asks the host again at once, "reload" starts the window again. */
  action: { id: "retry" | "reload"; label: string };
  /** The card asks the host again by itself (only for a host that did not answer). */
  retries: boolean;
  /** The raw words, for Details, when they are not already the headline. */
  details?: string;
}

export interface BootInput {
  error: string;
  /** The window's own code did not load (windowModule.ts). */
  code?: boolean;
  /** The window is a shell over another computer's Mini (a remote environment), so "this computer" would be wrong. */
  remote?: boolean;
  /** How many times the card has asked the host since it appeared, and when it appeared. */
  tries?: number;
  since?: number;
  /** The host answered the card's ask, but this window had just started again by itself and still did not start. */
  answered?: boolean;
}

const SAFE = "This window had not opened anything yet, so nothing in it was lost.";

/** The three sentences, the one button and Details for a window that could not start. */
export function bootWords(i: BootInput): BootWords {
  const kind = bootFailure(i.error, { code: i.code });
  const raw = i.error.replace(/\s+/g, " ").trim();
  const details = raw || undefined;
  if (kind === "host" && i.answered) {
    return {
      kind,
      title: "Mini could not open this window",
      happened: "Mini’s host answers now, but this window started again by itself and still could not open your desk.",
      safe: SAFE,
      todo: "Reload the window. If this card comes back, quit Mini and open it again.",
      action: { id: "reload", label: "Reload the window" },
      retries: false,
      details,
    };
  }
  if (kind === "host") {
    const n = i.tries ?? 0;
    const tried = n > 0 && i.since !== undefined ? ` It has asked again ${n} ${n === 1 ? "time" : "times"} since ${clockTime(i.since)}.` : "";
    return {
      kind,
      title: "Mini cannot reach its host",
      happened: `This window cannot reach Mini’s host, so it cannot open your desk.${tried}`,
      safe: SAFE,
      todo: i.remote
        ? "Check that the computer you connected to is on and Mini is running there. This window tries again by itself, or press Try again."
        : "Check that Mini is still running on this computer. This window tries again by itself, or press Try again.",
      action: { id: "retry", label: "Try again" },
      retries: true,
      details,
    };
  }
  if (kind === "session") {
    return {
      kind,
      title: "This window lost its session with Mini",
      happened: "Mini’s host answered, but it no longer knows this window, so the window cannot open your desk.",
      safe: SAFE,
      todo: "Reload the window to connect again.",
      action: { id: "reload", label: "Reload the window" },
      retries: false,
      details,
    };
  }
  if (kind === "code") {
    return {
      kind,
      title: "This window did not finish loading",
      happened: "Part of Mini’s own code for this window did not load.",
      safe: SAFE,
      todo: "Reload the window.",
      action: { id: "reload", label: "Reload the window" },
      retries: false,
      details,
    };
  }
  return {
    kind,
    title: "Mini could not open this window",
    happened: raw || "Mini could not start this window.",
    safe: SAFE,
    todo: "Reload the window.",
    action: { id: "reload", label: "Reload the window" },
    retries: false,
  };
}

/** Whether a call to the host shows it is there: it answered, even with a refusal (a status), rather than not at all. */
export function hostAnswered(outcome: { ok: true } | { ok: false; error: unknown }): boolean {
  if (outcome.ok) return true;
  const e = outcome.error as { status?: unknown } | null;
  return !!e && typeof e === "object" && typeof e.status === "number" && e.status > 0;
}

/** When this window last started again by itself (session storage, so it lasts a reload and ends with the window). */
const RESTART_KEY = "mini.premended.restarted";
/** One restart by itself in this long. A window that comes straight back to the card with the host answering has a fault
 *  a reload does not mend, so the card stops and leaves the reload to a press, in place of reloading every two seconds. */
export const RESTART_QUIET_MS = 60_000;
/** How long one ask may take before it counts as no answer, so a host that never replies cannot hold the card on "Trying again". */
export const PROBE_TIMEOUT_MS = 10_000;

/**
 * Whether the card may start the window again by itself now, noting that it does. False when it did so within
 * `RESTART_QUIET_MS`, and when the note cannot be kept (then nothing would stop a loop).
 */
export function mayRestart(store: Store | undefined, now = Date.now()): boolean {
  try {
    if (!store) return false;
    const last = Number(store.getItem(RESTART_KEY));
    if (Number.isFinite(last) && last > 0 && now >= last && now - last < RESTART_QUIET_MS) return false;
    store.setItem(RESTART_KEY, String(now));
    return store.getItem(RESTART_KEY) === String(now);
  } catch { return false; }
}
