// A few plain things to try in someone's first terminal. Pure: which ones, and who sees them.
import type { OsKind } from "./settings";

export interface FirstTry { id: string; /** What it answers, in plain words. */ label: string; command: string }

const FOLDER = "See what is in this folder";
const PORTS = "See what is using each port";
const DISK = "See how much disk space is left";
const ON = "See how long this computer has been on";

/** Each only looks: none of them changes, deletes or sends anything, each ends by itself, and each prints something even in an empty folder. */
export function firstTries(os: OsKind): FirstTry[] {
  if (os === "win") {
    // These are the same in PowerShell and in the older command prompt.
    return [
      { id: "folder", label: FOLDER, command: "dir" },
      { id: "ports", label: PORTS, command: "netstat -ano" },
    ];
  }
  return [
    { id: "folder", label: FOLDER, command: "ls -l" },
    { id: "ports", label: PORTS, command: os === "mac" ? "lsof -nP -iTCP -sTCP:LISTEN" : "ss -ltnp" },
    { id: "disk", label: DISK, command: "df -h" },
    { id: "on", label: ON, command: "uptime" },
  ];
}

/** The storage.kv key that says whether they are still offered: "open" until the first command, then "done". */
export const FIRST_TRIES_KEY = "firstTries/v1";

/**
 * Offered in a terminal nobody has used before. `used`: anything kept from an earlier visit (tabs, a session, snippets, own
 * profiles), so someone who had Terminal before these came never sees them.
 */
export const offerFirstTries = (kept: unknown, used: boolean): boolean => kept === "open" || (kept === undefined || kept === null) && !used;

/** What the terminal sends by itself (cursor reports, focus) or an arrow key is not someone typing. A paste is. */
export const typedByPerson = (data: string): boolean => !!data && (!data.startsWith("\x1b") || data.startsWith("\x1b[200~"));
export const pressedEnter = (data: string): boolean => /[\r\n]/.test(data) && !data.startsWith("\x1b");
