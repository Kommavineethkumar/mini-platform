// What it can touch (Labs, core setting `labs.touch`): the shell tells an app's open views when the person's own press on the
// map takes an area away or puts it back (`command access.changed`, fired by the SDK as `mini.on("access")`). Files reacted
// first (round seventy-five), then the Editor (round eighty-eight). The Terminal heard it and went on as before: its open
// sockets kept carrying keystrokes to the shells, and New session, Close and the poll failed with the host's refusal.
//
// The one grant the Terminal depends on is `host.pty` (manifest: "Run shell sessions"). Its `storage.kv` is automatic: the map
// offers no revoke for it and the host never checks a grant for it, so it is not followed here.
//
// What the host does when `host.pty` is taken back (crates/mini-host/src/api.rs `delete_grant`, ws.rs `pty`): it deletes the
// grant and nothing else. A shell that is running keeps running, and a socket that is already open stays open; only new
// calls and new sockets are refused. So the Terminal ends nothing and says so: it closes its own sockets, sends nothing to
// any shell, starts nothing, and keeps every screen and its scrollback as it was. Once access comes back it reconnects to the
// shells that are still running (the host sends what they printed meanwhile) and the person can start new sessions again;
// nothing is started by itself.
//
// This module is what the Terminal makes of the word, pure so it is tested without a host. It only follows what the person
// did on the map: it never asks for access, never grants it and never changes a grant. The one thing it offers is a way to
// the Terminal's page in the Library, where the person can allow it again with their own press.

/** The Terminal's shells (manifest: "Run shell sessions"). */
export const PTY_CAP = "host.pty";

/** The capabilities the Terminal says something about. Any other id in a change is not the Terminal's to explain. */
const KNOWN: readonly string[] = [PTY_CAP];

export interface AccessWord { lost: readonly string[]; back: readonly string[] }

/** What the Terminal can no longer reach after `change`, given what it could not reach before. */
export function nextTaken(prev: readonly string[], change: AccessWord): string[] {
  const now = new Set(prev.filter((c) => KNOWN.includes(c)));
  for (const c of change.lost) if (KNOWN.includes(c)) now.add(c);
  for (const c of change.back) now.delete(c);
  return KNOWN.filter((c) => now.has(c));
}

/** True when `change` gives back `cap` that `prev` had lost. */
export const cameBack = (prev: readonly string[], change: AccessWord, cap: string): boolean =>
  prev.includes(cap) && change.back.includes(cap) && !change.lost.includes(cap);

/** True when `change` takes `cap` away and `prev` still had it. */
export const wentAway = (prev: readonly string[], next: readonly string[], cap: string): boolean =>
  !prev.includes(cap) && next.includes(cap);

/** What the Terminal held back while its shells are taken: a press that would need them. */
export type Held = "start" | "close" | "rename" | "paste";

export interface TakenBanner {
  title: string;
  /** Plain sentences: what stays, what waits, and where to allow it again. */
  body: string;
  /** Why the last press did nothing, when one was made while access is taken. */
  held?: string;
}

/**
 * The one banner the Terminal shows once the person took back its shells. Undefined while it still has them. `running` is
 * how many shells were running when it last knew: the host does not end them, so the banner says they keep running.
 */
export function ptyTakenBanner(taken: readonly string[], running: number, held?: Held | null): TakenBanner | undefined {
  if (!taken.includes(PTY_CAP)) return undefined;
  const still = running > 0
    ? ` ${running === 1 ? "The shell that was running keeps" : "The shells that were running keep"} running on this computer. Nothing you type reaches ${running === 1 ? "it" : "them"}, and what ${running === 1 ? "it prints" : "they print"} shows here once access comes back.`
    : "";
  return {
    title: "The Terminal can no longer run commands here",
    body: `What ran stays on screen; you can start again once access comes back.${still} You can allow it again on the Terminal's page in the Library.`,
    ...(held ? { held: heldLine(held) } : {}),
  };
}

/** Why a press did nothing while the Terminal's shells are taken, in its own words. */
export function heldLine(held: Held): string {
  switch (held) {
    case "start": return "No new session was started. You can start one once access comes back.";
    case "close": return "That session was not closed, so it keeps running. You can close it once access comes back.";
    case "rename": return "The session keeps its name. You can rename it once access comes back.";
    case "paste": return "Nothing was pasted. Typing works again once access comes back.";
  }
}

/** Where "Open in Library" goes: the Terminal's own page in the Library, at what it can reach. It only opens the page. */
export function libraryTarget(now = Date.now()) {
  // `n` makes each press a new opening, so pressing again after closing the page opens it again.
  return { app: "core", view: "library", params: { appId: "dev.mini.terminal", section: "granted", n: now } };
}
