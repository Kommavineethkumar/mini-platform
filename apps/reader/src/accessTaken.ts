// What it can touch (Labs, core setting `labs.touch`), round one hundred and fifteen: the Reader's slices. The shell tells an
// app's open views when the person's own press on the map takes an area away or puts it back (`command access.changed`,
// fired by the SDK as `mini.on("access")`; the shell sends it only with that switch on, to every window). Files, the Editor,
// the Terminal, Voice, Builder, System Monitor and the Dashboard react to it, and round one hundred and nine made the widgets
// the shell draws stop asking. The Reader heard it and went on.
//
// The Reader reads PDFs from the workspace folder (`host.fs`, read only). A big one is read in 2 MiB slices as pdf.js asks
// for them (ranged.ts), so most of the file is read after it opened: the pages further on, the text being read in the
// background, the thumbnails. Taken back, the next slice was refused three times over, the open PDF was put away and the
// screen showed the host's raw words in its place; opening another PDF said "Reader needs permission" as an error.
//
// This module is what the Reader makes of the word, pure so it is tested without a host. It only follows what the person did
// on the map (or what the host's refusal says): it never asks for access, never grants it and never changes a grant. The one
// thing it offers is a way to the Reader's page in the Library, where the person can allow it again with their own press.
// Its own storage is automatic (the map cannot take it back), and the Portal is optional and has its own words, so neither is
// followed.

import {
  capBack,
  capLost,
  hhmm,
  libraryTargetFor,
  refusedAccess,
  whenWords,
  type AccessWord,
  type Taken,
  type TakenBy,
} from "@mini/sdk/access-taken";

export { hhmm, refusedAccess, whenWords, type AccessWord, type Taken, type TakenBy };

/** The Reader's reach into the workspace folder (manifest: "Open the PDFs in your workspace (read only)"). */
export const FOLDER_CAP = "host.fs";

/** True when `change` takes the folder away (and does not give it back in the same word). */
export const folderLost = (change: AccessWord): boolean => capLost(change, FOLDER_CAP);

/** True when `change` gives the folder back (and does not take it away in the same word). */
export const folderBack = (change: AccessWord): boolean => capBack(change, FOLDER_CAP);

/** What is on screen while the folder is taken: a PDF still being read in slices, one read whole, or none from the folder. */
export type OnScreen = "slices" | "whole" | "none";

export interface TakenBanner {
  title: string;
  /** Plain sentences: what stopped, what stays on screen, and where to allow it again. */
  body: string;
  /** Why the last open did nothing, when the person opened a PDF from the folder while it is taken. */
  held?: string;
}

/** Why opening a PDF from the folder did nothing while it is taken. */
export const heldOpenLine = (name: string): string => `${name} was not opened. It can be opened once access comes back.`;

/**
 * The one banner the Reader shows while it may not read the workspace folder. The pages already read stay on screen; only
 * reading more of the folder waits. A PDF picked from the computer, or a review, still opens.
 */
export function takenBanner(t: Taken, shown: OnScreen, now: number, heldName?: string | null): TakenBanner {
  const title = t.by === "word" ? "Reader can no longer read this workspace's folder" : "Reader is not allowed to read this workspace's folder";
  const stopped = t.by === "word" ? `You took it back ${whenWords(t.at, now)}, so it stopped reading.` : "Mini did not allow it, so it stopped reading.";
  const kept = shown === "slices"
    ? " The pages already read stay here; the rest of this PDF waits until access comes back."
    : shown === "whole" ? " The PDF open now stays here." : "";
  const looked = t.lookedAt ? ` It looked again at ${hhmm(t.lookedAt)} and it is still not allowed.` : "";
  const again = t.by === "word"
    ? " You can allow it again on Reader's page in the Library."
    : " You can allow it on Reader's page in the Library.";
  return { title, body: `${stopped}${kept}${looked}${again}`, ...(heldName ? { held: heldOpenLine(heldName) } : {}) };
}

/** What an agent's action that names a workspace PDF hears while the folder is taken, in place of the host's refusal. */
export const agentHeld = (): string =>
  "The person took back Reader's access to this workspace's folder, so it cannot open PDFs there now. They can allow it again on Reader's page in the Library.";

/**
 * Round one hundred and twenty-four: what an agent's action that needs pages of the open PDF not read yet (its text, an
 * outline built from it, a search, a citation) hears at once while the folder is taken, in place of waiting for the put-back.
 */
export function agentPagesHeld(name: string, by: TakenBy = "word"): string {
  const which = name.trim() || "this PDF";
  return by === "word"
    ? `The person took back Reader's access to this workspace's folder, so the rest of ${which} cannot be read now: its text waits until access comes back. They can allow it again on Reader's page in the Library.`
    : `Reader is not allowed to read this workspace's folder, so the rest of ${which} cannot be read now. The person can allow it on Reader's page in the Library.`;
}

/**
 * Round one hundred and twenty-four: the line a pinned PDF's sidebar row leads with while the folder is taken. The row keeps
 * what it last showed; its file is not checked until access comes back.
 */
export const pinsHeldLine = (by: TakenBy): string =>
  by === "word" ? "Not checked: access was taken back" : "Not checked: Reader is not allowed to read the folder";

/** What Save a copy says when the rest of a big PDF cannot be read while the folder is taken. */
export const copyHeld = (): string => "Could not save a copy: the rest of this PDF can be read once access comes back.";
/** The rest of a big PDF cannot be read for a copy, in words the person is to read. */
export class CopySourceError extends Error {
  constructor(state: "changed" | "unknown" | "held") {
    super(state === "changed" ? "This PDF was changed by another program. Show it as it is now, then save the copy."
      : state === "held" ? copyHeld() : "Could not verify this PDF on disk. Try again or reopen it.");
  }
}

/** Where "Open in Library" goes: the Reader's own page in the Library, at what it can reach. It only opens the page. */
export const libraryTarget = (now = Date.now()) => libraryTargetFor("dev.mini.reader", now);
