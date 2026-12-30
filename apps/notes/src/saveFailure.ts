// Pre-mended in Notes (Labs, core setting `labs.premended`; design hub settings.html#premended, STA-17 storage full or write
// failed: "note names path and reason → Retry or choose another folder"). With the lab on, a save of a note on this device that
// failed is drawn as the three-part card (what happened, what is safe, one thing to do) instead of "Not saved: <raw words>".
// This file only decides the words and which one button the card may have; App.tsx draws it. Pure, so it is tested alone.
//
// Honesty about the saved note. A save is `notes.update.v1` (or `notes.create.v1` for a new note) in worker.ts. The worker
// reads the note, checks it, sets the old text aside in History (a failure there is logged and does not fail the save), then
// writes the note with one `storage.kv` set, which the host's store runs as one SQLite statement: it lands whole or not at all.
// So a refusal with a known cause (too long, over 1 MB, no storage permission, the note gone or in Trash, a full or read-only
// store) left the saved note as it was, and a new note was not made. A lost connection or a timeout may have landed after all,
// and an error Notes cannot place claims nothing, so those cards say only that the text is still open.
//
// The one button only does what its label says, and only on a press: Try again runs the same save again, Copy the text puts
// the text that is open onto the clipboard. Nothing widens what Notes or the Agent may do: a missing storage permission is
// named and left to the person in Library › Installed.

export type NoteSaveFailureKind = "full" | "readonly" | "tooLong" | "tooBig" | "noStorage" | "gone" | "trashed" | "host" | "other";
/** The card's one button: run the save again, or copy the open text to the clipboard. */
export type NoteSaveFailureAction = "retry" | "copy";

export interface NoteSaveFailureInput {
  /** What the worker or the host threw. */
  error: unknown;
  /** Whether the save was the first one of a new note (`notes.create.v1`), not a change to a saved note. */
  isNew: boolean;
}

export interface NoteSaveFailureCard {
  kind: NoteSaveFailureKind;
  title: string;
  happened: string;
  /** Only what is true for this failure. */
  safe: string;
  todo: string;
  action?: NoteSaveFailureAction;
  /** The host's or worker's own words, behind Details. */
  details: string;
}

type HostError = { code?: unknown; message?: unknown };
const codeOf = (e: unknown): string => { const c = (e as HostError | null)?.code; return typeof c === "string" ? c : ""; };
const messageOf = (e: unknown): string => {
  const m = (e as HostError | null)?.message;
  return typeof m === "string" ? m : e == null ? "" : String(e);
};

// The store's plain words for a full or read-only disk (`db_err` in crates/mini-store), then SQLite's and the operating system's own.
const FULL = /(?:the|database or) disk is full|no space left on device|not enough space on the disk|dis[ck] quota exceeded/i;
const READ_ONLY = /data folder is read-only|readonly database|read-only file system|media is write protected/i;
// The worker's own refusals (worker.ts, core.ts requireText).
const TOO_LONG = /"text" is too long/;
const GONE = /^No note with id /;
const TRASHED = /^That note is in Trash\b/;

/** Which kind of save failure this is. */
export function noteSaveFailureKind(error: unknown): NoteSaveFailureKind {
  const code = codeOf(error), msg = messageOf(error);
  if (code === "capability_not_granted" || code === "capability_not_declared") return "noStorage";
  if (code === "network_error" || code === "not_ready" || code === "timeout") return "host";
  if (code === "invalid_input" && /larger than 1 MB/i.test(msg)) return "tooBig";
  if (TOO_LONG.test(msg)) return "tooLong";
  if (GONE.test(msg)) return "gone";
  if (TRASHED.test(msg)) return "trashed";
  if (FULL.test(msg)) return "full";
  if (READ_ONLY.test(msg)) return "readonly";
  return "other";
}

/** The note is not among the notes any more: it is in Trash, or gone for good. By the codes the worker gives; null for any other failure. */
export function wentMeanwhile(error: unknown): "trashed" | "gone" | null {
  // Mini hands on what a worker threw with its own detail around the worker's (crates/mini-runtime).
  const e = error as { code?: unknown; detail?: { reason?: unknown; detail?: { reason?: unknown } | null } | null } | null;
  return e?.code === "not_found" ? "gone" : e?.code === "conflict" && (e.detail?.reason ?? e.detail?.detail?.reason) === "in_trash" ? "trashed" : null;
}

/** Whether the saved note is known to be as it was (and a new note known not to have been made). */
export function savedNoteUntouched(kind: NoteSaveFailureKind): boolean {
  return kind !== "host" && kind !== "other";
}

/** The three-part card for a failed save of the note that is open. */
export function noteSaveFailureCard({ error, isNew }: NoteSaveFailureInput): NoteSaveFailureCard {
  const kind = noteSaveFailureKind(error);
  const open = "Your text is still open here.";
  const kept = !savedNoteUntouched(kind) || kind === "gone" || kind === "trashed" ? ""
    : isNew ? " No note was made, so nothing else changed." : " The note as it was last saved is unchanged.";
  const safe = open + kept;
  const title = isNew ? "Notes could not save this new note" : "Notes could not save your changes";
  const details = [codeOf(error), messageOf(error)].filter(Boolean).join(": ") || "No details were given.";
  const card = (happened: string, todo: string, action?: NoteSaveFailureAction): NoteSaveFailureCard =>
    ({ kind, title, happened, safe, todo, ...(action ? { action } : {}), details });
  switch (kind) {
    case "full":
      return card("This computer's disk is full, so Mini could not store the note.",
        "Free some space on this computer, then press Try again.", "retry");
    case "readonly":
      return card("The place Mini keeps its data on this computer is read-only, so the note could not be stored.",
        "Make that disk writable, then press Try again.", "retry");
    case "tooLong":
      return card("This note is longer than the 200,000 characters Notes can save.",
        "Make it shorter, for example by moving part of it into another note. Notes saves again as you type.");
    case "tooBig":
      return card("This note is larger than the 1 MB Notes can save at once.",
        "Make it shorter, for example by moving part of it into another note. Notes saves again as you type.");
    case "noStorage":
      return card("Notes is not allowed to store data, so it could not save.",
        "To save notes, allow storage for Notes in Library › Installed.");
    case "gone":
      return card("This note was deleted after you opened it, so there was nothing to save into.",
        "Copy the text, then paste it into a new note to keep it.", "copy");
    case "trashed":
      return card("This note was moved to Trash after you opened it, and a note in Trash cannot be changed.",
        "Copy the text, then restore the note from Trash or paste the text into a new note.", "copy");
    case "host":
      return card("Notes could not reach Mini to save, so the save may not have landed.",
        isNew && codeOf(error) === "timeout" ? "Check that Mini is still running, then press Try again." : "Leave this open: Notes saves it once it can reach Mini again. You can also press Try again.", "retry");
    default:
      return card("Mini could not save the note. The reason is under Details.", "Press Try again.", "retry");
  }
}
