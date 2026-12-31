// Pre-mended in Editor (Labs, core setting `labs.premended`; design hub settings.html#premended, STA-17 storage full or
// write failed: "note names path and reason → Retry or choose another folder"). With the lab on, a save that failed is drawn
// as the three-part card (what happened, what is safe, one thing to do) instead of "Could not save notes.md: <raw words>".
// This file only decides the words and which one button the card may have; App.tsx draws it. Pure, so it is tested alone.
//
// Honesty about the file on disk. The host's write (crates/mini-caps fs.rs "write") checks access, size and the path, then
// writes the new version to a hidden file beside the old one and swaps it in (fs/replace.rs). Every refusal it names with a
// code (forbidden, not_found, invalid_input, capability_*) comes before that, so the file is untouched. On a full disk the old
// version is still whole. A few files cannot be swapped (one with a second name, one in a folder that takes no new files):
// those are written in place and put back when that fails, which can fail too. The error does not say which of the two it was,
// so App.tsx reads the file again after a full disk (`still`), and the card calls it safe only when it is as it was. An error
// Editor cannot place (a lost connection, an unknown internal error) claims nothing about the disk.
//
// The one button only does what its label says, and only on a press: Try again runs the same save the person asked for, Save
// a copy opens Editor's own "Save a copy" dialog (a new name, never replacing a file). Nothing widens what Editor or the Agent
// may do: a missing write permission is named and left to the person in Library › Installed.

export type SaveFailureKind = "full" | "readonly" | "readonlyDisk" | "appReadOnly" | "tooBig" | "gone" | "host" | "other";
/** The card's one button: run the save again, or open Editor's "Save a copy" dialog. */
export type SaveFailureAction = "retry" | "copy";

export interface SaveFailureInput {
  /** The file's name as its tab shows it. */
  name: string;
  /** What the host (or Editor's own check) threw. */
  error: unknown;
  /** Whether the write itself was asked for (false: the check before it failed, so nothing was written). */
  wrote: boolean;
  /** Whether the file, read again after a full disk, is still as it was before the save. */
  still?: boolean;
  /** Whether Editor holds the edits as a draft on this device right now (drafts.ts), checked after the failure. */
  kept: boolean;
}

export interface SaveFailureCard {
  kind: SaveFailureKind;
  title: string;
  happened: string;
  /** Only what is true for this failure. */
  safe: string;
  todo: string;
  action?: SaveFailureAction;
  /** The host's own words, behind Details. */
  details: string;
}

type HostError = { code?: unknown; message?: unknown };
const codeOf = (e: unknown): string => { const c = (e as HostError | null)?.code; return typeof c === "string" ? c : ""; };
const messageOf = (e: unknown): string => {
  const m = (e as HostError | null)?.message;
  return typeof m === "string" ? m : e == null ? "" : String(e);
};

// The operating system's own words, as Rust's io::Error prints them, on macOS, Linux and Windows.
// Matched by their words only: the same number means different things on different systems.
export const FULL = /no space left on device|not enough space on the disk|dis[ck] quota exceeded/i;
export const READ_ONLY_DISK = /read-only file system|media is write protected/i;

/** Which kind of save failure this is. */
export function saveFailureKind(error: unknown): SaveFailureKind {
  const code = codeOf(error), msg = messageOf(error);
  if (code === "capability_not_granted" || code === "capability_not_declared") return "appReadOnly";
  if (code === "forbidden") {
    if (/only has read access/i.test(msg)) return "appReadOnly";
    if (/permission denied/i.test(msg)) return "readonly";
    return "other";
  }
  if (code === "invalid_input" && /larger than/i.test(msg)) return "tooBig";
  if (code === "not_found") return "gone";
  if (code === "network_error" || code === "not_ready" || code === "timeout") return "host";
  if (FULL.test(msg)) return "full";
  if (READ_ONLY_DISK.test(msg)) return "readonlyDisk";
  return "other";
}

/** Whether the file on disk is known to be as it was: the failure came before the host opened the file for writing. */
export function diskUntouched(kind: SaveFailureKind, error: unknown, wrote: boolean): boolean {
  if (!wrote) return true;
  if (kind === "readonlyDisk") return true; // the open itself is refused on a read-only disk
  const code = codeOf(error);
  return code === "forbidden" || code === "not_found" || code === "invalid_input" || code === "capability_not_granted" || code === "capability_not_declared";
}

/** The three-part card for a failed save of `name`. */
export function saveFailureCard({ name, error, wrote, kept, still }: SaveFailureInput): SaveFailureCard {
  const kind = saveFailureKind(error);
  const untouched = diskUntouched(kind, error, wrote);
  const open = kept
    ? "Your edits are still open in this tab, and Editor keeps a copy of them on this device."
    : "Your edits are still open in this tab.";
  const safe = untouched ? `${open} ${name} on disk was not changed.` : kind === "full" && still ? `${open} The last saved version of ${name} is still on the disk.` : open;
  const title = `Editor could not save ${name}`;
  const details = messageOf(error) || "No details were given.";
  const card = (happened: string, todo: string, action?: SaveFailureAction): SaveFailureCard =>
    ({ kind, title, happened, safe, todo, ...(action ? { action } : {}), details });
  switch (kind) {
    case "full":
      return card(
        untouched || still
          ? `This computer's disk is full, so ${name} could not be written.`
          : `This computer's disk is full, so Mini stopped writing ${name} part way. The file on disk may now be incomplete.`,
        "Free some space on this disk, then press Try again.", "retry");
    case "readonly":
      return card(`The operating system did not let Mini write to ${name}. The file or its folder may be read-only.`,
        "Save a copy under another name, or make the file writable and save again.", "copy");
    case "readonlyDisk":
      return card(`${name} is on a disk that is read-only, so Mini cannot write there.`,
        "Copy your edits into a file on another disk, or ask whoever manages this disk to make it writable.");
    case "appReadOnly":
      return card("Editor has read-only access to your workspace folder, so it cannot save.",
        "To save from Editor, allow “Open and save files in your workspace folder” for Editor in Library › Installed.");
    case "tooBig":
      return card(`${name} is larger than the 10 MB Mini can save at once.`,
        "Make the file smaller, or split it into parts, then save again.");
    case "gone":
      return card(`${name} or its folder is no longer in your workspace, so there was nothing to save into.`,
        "Save a copy to keep your edits in a new file.", "copy");
    case "host":
      return card(`Editor could not reach Mini to save ${name}.`,
        "Check that Mini is still running, then press Try again.", "retry");
    default:
      return card(`Mini could not save ${name}. The reason is under Details.`, "Press Try again.", "retry");
  }
}
