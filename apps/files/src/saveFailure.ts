// Pre-mended in Files (Labs, core setting `labs.premended`; design hub settings.html#premended, STA-17 storage full or write
// failed: "note names path and reason → Retry or choose another folder"). With the lab on, a save of an edited file that
// failed is drawn as the three-part card (what happened, what is safe, one thing to do) instead of the bare red line with the
// raw words. This file only decides the words and which one button the card may have; App.tsx draws it. Pure, so it is tested
// alone.
//
// Honesty about the file on disk. Files saves through its own worker (worker.ts "files.write.v1"), which in order: refuses a
// text over MAX_FILE_BYTES, refuses a path that is not a regular file, checks the file is still the version the person opened (else
// "The file changed since you opened it"), keeps a checkpoint of the file as it is (refusing a file over 1 MB, which is too
// large for one), checks the version once more, and only then asks the host to write. Every refusal before that last step
// leaves the file untouched. The host's own write (crates/mini-caps fs.rs "write") refuses with a code (forbidden, not_found,
// invalid_input, capability_*) before it opens the file, and a read-only disk refuses the open itself, so those are untouched
// too. A lost connection, a timeout or an error Files cannot place claims nothing about the disk.
//
// A full disk. The host writes the new version to a hidden file beside the old one and swaps it in, so the old one is still
// whole (crates/mini-caps fs/replace.rs). A few files cannot be swapped (one with a second name, one in a folder that takes no
// new files): those are written in place and put back when that fails, which can fail too. The error does not say which of the
// two it was, so App.tsx reads the file again after the failure (`disk`), and only what it found is said.
//
// The checkpoint. When the card cannot vouch for the disk, it says Files has a checkpoint of the file as it was opened only
// when App.tsx has just read the checkpoints and found one for this path with exactly the opened version's hash.
//
// The one button only does what its label says, and only on a press: Try again runs the same save the person asked for,
// Compare with disk opens Files' read-only comparison, Save a copy opens Files' own "Save a copy" dialog (a new name, never
// replacing a file), Copy your edits puts the draft on the clipboard. Nothing widens what Files or the Agent may do: a missing
// write permission is named and left to the person in Library › Installed.

import { formatBytes, MAX_FILE_BYTES } from "./core";

export type FilesSaveFailureKind =
  | "changed" | "unverified" | "tooBig" | "checkpointTooBig" | "notFile"
  | "full" | "readonly" | "readonlyDisk" | "appReadOnly" | "gone" | "host" | "other";
/** The card's one button. */
export type FilesSaveFailureAction = "retry" | "compare" | "copy" | "copyText";

export interface FilesSaveFailureInput {
  /** The file's name as the preview header shows it. */
  name: string;
  /** What the worker or the host threw, or Files' own check (see UNVERIFIED). */
  error: unknown;
  /** Whether App.tsx found a checkpoint of this file with exactly the version the person opened. */
  checkpoint: boolean;
  /** What App.tsx found when it read the file again after the failure: the version the person opened, not that (or no answer), no
   *  file any more, or not even its folder. Absent: not looked yet. */
  disk?: "same" | "unsure" | "gone" | "noFolder";
}

export interface FilesSaveFailureCard {
  kind: FilesSaveFailureKind;
  title: string;
  happened: string;
  /** Only what is true for this failure. */
  safe: string;
  todo: string;
  action?: FilesSaveFailureAction;
  /** The raw words, behind Details. */
  details: string;
}

/** Files' own refusal before it asks the worker at all: the opened version is not known (App.tsx `saveEdit`). */
export const UNVERIFIED_SAVE = "Files could not verify the opened file version. Your draft is still here; copy it before reopening the file.";

/** Said for `checkpointTooBig`, where the save itself is still possible: beside it stands the press that saves all the same (App.tsx). */
export const tooBigToKeep = (name: string) => `${name} is too large for Files to keep its earlier version, so it is not saved yet. If you save anyway, you can’t go back to how it was.`;

type HostError = { code?: unknown; message?: unknown };
const codeOf = (e: unknown): string => { const c = (e as HostError | null)?.code; return typeof c === "string" ? c : ""; };
const messageOf = (e: unknown): string => {
  const m = (e as HostError | null)?.message;
  return typeof m === "string" ? m : e == null ? "" : String(e);
};

// The worker's own words (worker.ts), matched by their start so a later tweak to the tail still matches.
const CHANGED = /^The file changed since you opened it/;
const TOO_BIG = /^Writes are limited to /;
const CHECKPOINT_TOO_BIG = /^This file is too large to checkpoint/;
const NOT_FILE = /is not a regular file and cannot be written here/;
// The operating system's own words, as Rust's io::Error prints them, on macOS, Linux and Windows.
// Matched by their words only: the same number means different things on different systems.
const FULL = /no space left on device|not enough space on the disk|dis[ck] quota exceeded/i;
const READ_ONLY_DISK = /read-only file system|media is write protected/i;

/** Which kind of save failure this is. */
export function filesSaveFailureKind(error: unknown): FilesSaveFailureKind {
  const code = codeOf(error), msg = messageOf(error);
  if (msg === UNVERIFIED_SAVE) return "unverified";
  if (code === "capability_not_granted" || code === "capability_not_declared") return "appReadOnly";
  if (code === "forbidden") {
    if (/only has read access/i.test(msg)) return "appReadOnly";
    if (/permission denied/i.test(msg)) return "readonly";
    return "other";
  }
  if (code === "not_found") return "gone";
  if (code === "network_error" || code === "not_ready" || code === "timeout") return "host";
  // The worker's plain refusals reach the UI as worker_error with the worker's message (a guarded save's refusal as conflict).
  if (CHANGED.test(msg)) return "changed";
  if (TOO_BIG.test(msg)) return "tooBig";
  if (CHECKPOINT_TOO_BIG.test(msg)) return "checkpointTooBig";
  if (NOT_FILE.test(msg)) return "notFile";
  if (code === "invalid_input" && /larger than/i.test(msg)) return "tooBig";
  if (FULL.test(msg)) return "full";
  if (READ_ONLY_DISK.test(msg)) return "readonlyDisk";
  return "other";
}

/** Whether the file on disk is known to be as it was: the failure came before anything opened it for writing. */
export function filesDiskUntouched(kind: FilesSaveFailureKind, error: unknown): boolean {
  switch (kind) {
    case "changed": case "unverified": case "tooBig": case "checkpointTooBig": case "notFile":
    case "readonly": case "readonlyDisk": case "appReadOnly": case "gone":
      return true;
    case "full": case "host":
      return false;
    default: {
      const code = codeOf(error);
      return code === "forbidden" || code === "invalid_input";
    }
  }
}

/** The three-part card for a failed save of `name` in Files. */
export function filesSaveFailureCard({ name, error, checkpoint, disk }: FilesSaveFailureInput): FilesSaveFailureCard {
  const said = filesSaveFailureKind(error);
  const kind = disk === "gone" || disk === "noFolder" ? "gone" : said;
  const untouched = filesDiskUntouched(kind, error);
  const open = "Your edits are still open here.";
  const safe = untouched
    ? `${open} Files did not write anything to ${name}.`
    : kind === "full" && disk === "same" ? `${open} The version of ${name} you opened is still on the disk.`
    : checkpoint ? `${open} Files has a checkpoint of ${name} as you opened it, under Checkpoints.` : open;
  const title = `Files could not save ${name}`;
  const details = messageOf(error) || "No details were given.";
  const card = (happened: string, todo: string, action?: FilesSaveFailureAction): FilesSaveFailureCard =>
    ({ kind, title, happened, safe, todo, ...(action ? { action } : {}), details });
  switch (kind) {
    case "changed":
      return card(`${name} changed on disk, or was moved or removed, since you opened it, so Files did not save over it.`,
        "Compare your edits with the file on disk, then save a copy if you want to keep both.", "compare");
    case "unverified":
      return card(`Files could not tell which version of ${name} you opened, so it did not save over it.`,
        "Save a copy to keep your edits in a new file.", "copy");
    case "tooBig":
      return card(`Your edits make ${name} larger than the ${formatBytes(MAX_FILE_BYTES)} Files can save at once.`,
        "Make the text shorter, then save again.");
    case "checkpointTooBig":
      return card(`Files keeps a checkpoint of a file before it saves over it, and ${name} is too large for one (over 1 MB).`,
        "Save a copy to keep your edits in a new file.", "copy");
    case "notFile":
      return card(`${name} is no longer a regular file, so Files cannot write to it.`,
        "Copy your edits, then paste them into a new file.", "copyText");
    case "full":
      return disk === "unsure"
        ? card(`The disk is full. Files could not finish saving ${name}, and the file on disk may now be incomplete.`,
          "Compare with disk before deciding how to recover. Your draft stays open.", "compare")
        : card(`The disk is full, so Files could not save ${name}.`, "Free some space on this disk, then press Try again.", "retry");
    case "readonly":
      return card(`The operating system did not let Mini write to ${name}. The file or its folder may be read-only.`,
        "Save a copy under another name, or make the file writable and save again.", "copy");
    case "readonlyDisk":
      return card(`${name} is on a disk that is read-only, so Mini cannot write there.`,
        "Copy your edits into a file on another disk, or ask whoever manages this disk to make it writable.", "copyText");
    case "appReadOnly":
      return card("Files does not have permission to change files in your workspace folder, so it cannot save.",
        "To save from Files, allow it to edit files in your workspace in Library › Installed.");
    case "gone":
      if (disk === "gone") return card(`${name} was moved, renamed or removed, so there was nothing to save into.`,
        "Save a copy to keep your edits in a new file.", "copy");
      return card(`${name} or its folder is no longer in your workspace, so there was nothing to save into.`,
        "Copy your edits, then paste them into a new file.", "copyText");
    case "host":
      return card(`Files could not reach Mini to save ${name}, so it cannot tell whether the save happened.`,
        "Check that Mini is still running, then press Try again.", "retry");
    default:
      return card(`Mini could not save ${name}. The reason is under Details.`, "Press Try again.", "retry");
  }
}
