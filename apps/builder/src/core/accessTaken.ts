// What it can touch (Labs, core setting `labs.touch`): the shell tells an app's open views when the person's own press on the
// map takes an area away or puts it back (`command access.changed`, fired by the SDK as `mini.on("access")`; the shell sends
// it only with that switch on, to every window). Files (round seventy-five), the Editor (eighty-eight), the Terminal
// (ninety-one) and a Voice debrief (ninety-four) react to it. Builder heard it and went on as before.
//
// Builder's one area that reaches the person's files is `host.fs` (manifest: "Write the app folder you export into your
// workspace folder. Without it, Builder offers a download instead."). It checked that access once, when it opened. Taken back
// later, Ship still offered Write to workspace, and a write under way went on file by file until the host refused one, which
// left a folder in the workspace with only part of the app in it and showed the host's raw refusal. Its drafts are kept in its
// own storage, which is automatic: the map cannot take it back, so it is not followed here.
//
// This module is what Builder makes of the word, pure so it is tested without a host. It only follows what the person did on
// the map: it never asks for access, never grants it and never changes a grant. The one thing it offers is a way to Builder's
// page in the Library, where the person can allow it again with their own press. The draft is never touched by any of it.

/** Builder's reach into the workspace folder (manifest: "Write the app folder you export into your workspace folder"). */
export const FOLDER_CAP = "host.fs";

/** The capabilities Builder says something about. Any other id in a change is not Builder's to explain and is left out. */
const KNOWN: readonly string[] = [FOLDER_CAP];

export interface AccessWord { lost: readonly string[]; back: readonly string[] }

/** What Builder can no longer reach after `change`, given what it could not reach before. */
export function nextTaken(prev: readonly string[], change: AccessWord): string[] {
  const now = new Set(prev.filter((c) => KNOWN.includes(c)));
  for (const c of change.lost) if (KNOWN.includes(c)) now.add(c);
  for (const c of change.back) now.delete(c);
  return KNOWN.filter((c) => now.has(c));
}

/** True when `change` gives back `cap` that `prev` had lost: Builder then checks the folder again. */
export const cameBack = (prev: readonly string[], change: AccessWord, cap: string): boolean =>
  prev.includes(cap) && change.back.includes(cap) && !change.lost.includes(cap);

/** True when the host refused a call because the grant is gone (or was never there). */
export const refusedAccess = (e: unknown): boolean => {
  const code = (e as { code?: unknown } | null)?.code;
  return code === "capability_not_granted" || code === "capability_not_declared";
};

/** A write that stopped part-way: how many of the app's files reached `folder` before it stopped. */
export interface Stopped { n: number; total: number; folder: string }

export interface TakenBanner {
  title: string;
  /** Plain sentences: what still holds, what waits, and where to allow it again. */
  body: string;
  /** What a write under way did before it stopped, when one was. */
  stopped?: string;
}

/**
 * The one banner Builder's export shows once the person took back its workspace folder. The app being built stays as it is;
 * only writing it into the folder waits. A download needs no access, so it is the way out in the meantime.
 */
export function folderTakenBanner(stopped?: Stopped | null): TakenBanner {
  return {
    title: "Builder can no longer write to your workspace folder",
    body: "Your app stays here. Download it as a .zip now, or write it to the folder again once you allow it on Builder's page in the Library.",
    ...(stopped ? { stopped: stoppedLine(stopped) } : {}),
  };
}

/** What a write that stopped part-way left behind, in plain words. Nothing more is written after the stop. */
export function stoppedLine({ n, total, folder }: Stopped): string {
  if (n <= 0) return `Nothing was written to ${folder}/, because access was taken back first.`;
  return `Access was taken back while writing, so ${folder}/ has only ${n} of the app's ${total} files. Nothing more was written there.`;
}

/** Where "Open in Library" goes: Builder's own page in the Library, at what it can reach. It only opens the page. */
export function libraryTarget(now = Date.now()) {
  // `n` makes each press a new opening, so pressing again after closing the page opens it again.
  return { app: "core", view: "library", params: { appId: "dev.mini.builder", section: "granted", n: now } };
}
