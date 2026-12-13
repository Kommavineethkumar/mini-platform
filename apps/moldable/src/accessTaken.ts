// What it can touch (Labs, core setting `labs.touch`), round one hundred and twenty-seven: Moldable. The shell tells an app's
// open views when the person's own press on the map takes an area away or puts it back (`command access.changed`, fired by
// the SDK as `mini.on("access")`; the shell sends it only with that switch on, to every window). Files, the Editor, the
// Terminal, Voice, Builder, System Monitor, the Dashboard and the Reader react to it. Moldable heard it and went on.
//
// Moldable reads the workspace folder (`host.fs`, read only): the Code view's file tree and open file, Imports and the size
// map, the Spotter's file list, and every script that calls `fs.list`, `fs.read` or `fs.files`. Taken back, each of those
// asked the host again and was refused, the tree said the folder was empty and a script showed the host's raw words.
//
// This module is what Moldable makes of the word, pure so it is tested without a host. It only follows what the person did on
// the map (or what the host's refusal says): it never asks for access, never grants it and never changes a grant. The one
// thing it offers is a way to Moldable's page in the Library, where the person can allow it again with their own press. Its
// own storage is automatic (the map cannot take it back), and its git reads ask the host nothing (workspace.ts), so neither
// is followed.

/** Moldable's reach into the workspace folder (manifest: "Let scripts and the Code view read files in your workspace folder"). */
export const FOLDER_CAP = "host.fs";

export interface AccessWord { lost: readonly string[]; back: readonly string[] }

/**
 * Why Moldable stopped reading. `word`: the person took it back on the map and the shell said so. `refusal`: the host refused
 * a read for want of a grant (taken back with no word, from the Trust ledger, or never allowed).
 */
export type TakenBy = "word" | "refusal";

/** The folder taken back: how, when, the workspace it was heard in, and when the person last looked again and was refused. */
export interface Taken<C = unknown> { by: TakenBy; at: number; context: C; lookedAt?: number }

/** True when `change` takes the folder away (and does not give it back in the same word). */
export const folderLost = (change: AccessWord): boolean =>
  change.lost.includes(FOLDER_CAP) && !change.back.includes(FOLDER_CAP);

/** True when `change` gives the folder back (and does not take it away in the same word). */
export const folderBack = (change: AccessWord): boolean =>
  change.back.includes(FOLDER_CAP) && !change.lost.includes(FOLDER_CAP);

/**
 * True when the host refused a call because the grant is gone. `capability_not_declared` is left out: that is an older copy of
 * the app, which only an update fixes, and its own words already say so.
 */
export const refusedAccess = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === "capability_not_granted";

/** What a read of the folder throws while it is taken, in place of the host's refusal: plain words, and nothing was asked. */
export class FolderHeld extends Error {
  readonly code = "folder_held";
  constructor(message: string) { super(message); this.name = "FolderHeld"; }
}

export const isFolderHeld = (e: unknown): e is FolderHeld => e instanceof FolderHeld;

const pad = (n: number) => String(n).padStart(2, "0");
/** "15:32" in this computer's time. */
export const hhmm = (ms: number): string => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const dayStart = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** "today at 15:32", "yesterday at 09:05" or "on 11 Nov at 15:32". */
export function whenWords(at: number, now: number): string {
  const days = Math.round((dayStart(now) - dayStart(at)) / 86_400_000);
  const on = days === 0 ? "today" : days === 1 ? "yesterday" : `on ${new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
  return `${on} at ${hhmm(at)}`;
}

export interface TakenBanner {
  title: string;
  /** Plain sentences: what stopped, what stays, and where to allow it again. */
  body: string;
}

/**
 * The one banner Moldable shows while it may not read the workspace folder. The notebook, saved views and whatever is on
 * screen stay; only reading more of the folder waits.
 */
export function takenBanner(t: Taken, now: number): TakenBanner {
  const title = t.by === "word" ? "Moldable can no longer read your workspace folder" : "Moldable is not allowed to read your workspace folder";
  const stopped = t.by === "word" ? `You took it back ${whenWords(t.at, now)}, so it stopped reading it.` : "Mini did not allow it, so it stopped reading it.";
  const kept = " Your notebook, your views and what is on screen stay here; scripts that read files and the Code view's files wait until access comes back.";
  const looked = t.lookedAt ? ` It looked again at ${hhmm(t.lookedAt)} and it is still not allowed.` : "";
  const again = t.by === "word"
    ? " You can allow it again on Moldable's page in the Library."
    : " You can allow it on Moldable's page in the Library.";
  return { title, body: `${stopped}${kept}${looked}${again}` };
}

/** What a read or a listing says while the folder is taken, in place of the host's refusal. Nothing was asked of the host. */
export type HeldRead = { op: "read"; path: string } | { op: "list"; path: string };

export function heldLine(what: HeldRead, by: TakenBy): string {
  const name = what.path.trim();
  const subject = what.op === "read" ? `${name || "The file"} was not read` : name ? `The folder ${name} was not listed` : "The workspace folder was not listed";
  return by === "word"
    ? `${subject}: Moldable can no longer read your workspace folder. It can be ${what.op === "read" ? "read" : "listed"} once access comes back.`
    : `${subject}: Moldable is not allowed to read your workspace folder.`;
}

/**
 * What an agent's action hears when the host refuses a read for want of a grant and no word reached the worker (taken back
 * with no word, from the Trust ledger, or never allowed); it says so in plain words in place of the host's raw ones.
 */
export function agentRefusedLine(what: HeldRead): string {
  const name = what.path.trim();
  const subject = what.op === "read" ? `so ${name || "the file"} was not read` : "so the folder was not listed";
  return `Moldable is not allowed to read the workspace folder, ${subject}. The person can allow it on Moldable's page in the Library.`;
}

/**
 * The word, passed on to the worker (round one hundred and thirty). The shell tells the page, never the worker, and each
 * worker call starts afresh, so the page keeps this one key in storage.kv (the store both already share) only while the
 * person has taken the folder back, and removes it when they put it back. It holds when and in which workspace, nothing more.
 */
export const WORD_KEY = "folder:taken";
export interface WordForWorker { at: number; workspace: unknown }

/** True when `value` (what the worker read under WORD_KEY) is the word heard in `workspace`. */
export const heardIn = (value: unknown, workspace: unknown): boolean => {
  const w = value as Partial<WordForWorker> | null | undefined;
  return !!w && typeof w === "object" && typeof w.at === "number" && w.workspace === workspace;
};

/** Where "Open in Library" goes: Moldable's own page in the Library, at what it can reach. It only opens the page. */
export function libraryTarget(now = Date.now()) {
  // `n` makes each press a new opening, so pressing again after closing the page opens it again.
  return { app: "core", view: "library", params: { appId: "dev.mini.moldable", section: "granted", n: now } };
}
