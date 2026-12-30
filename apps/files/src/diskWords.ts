// What the computer says when a disk or a folder refuses, in words a person can act on.
const FULL = /no space left|not enough space|disk quota|os error (?:28|39|112|122)\b/i, SHUT = /read-only file system|permission denied|access is denied|os error (?:5|13|30)\b/i;
export const OTHER_DISK = /on a different drive|cross-device|os error (?:17|18)\b/i;

export const diskWords = (message: string): string =>
  FULL.test(message) ? "There is no space left on the disk." : SHUT.test(message) ? "This folder can’t be changed." : message;

/** Which of the two it was, as a code: an action that fails for it hands this on in its error's `detail.reason`. */
export const diskReason = (words: string): "disk_full" | "read_only" | undefined => (words === diskWords("no space left") ? "disk_full" : words === diskWords("read-only file system") ? "read_only" : undefined);

/** The host's or the system's own words for what went wrong, as a sentence for the person; any other message as it is. */
export function plainError(message: string): string {
  if (FULL.test(message)) return "There is no space left on the disk.";
  if (/read-only file system|write protected|os error 30\b/i.test(message)) return "This disk can only be read, so Files can’t change anything on it.";
  if (OTHER_DISK.test(message)) return "That is on another disk, and Files moves things on one disk only. Copy it there instead.";
  // Mini's own words when it cuts an action off (crates/mini-host).
  if (/^files\.[\w.]+ took longer than \d+ s\.?$/.test(message)) return "This took too long, so it was stopped before it was done.";
  if (/file ?name too long|os error (?:36|63|206)\b/i.test(message)) return "This name is too long for the disk.";
  if (/^(?:file|folder|path): permission denied\b/i.test(message)) return "This computer does not let Files do that here.";
  if (/^(?:file|folder|path): not found$/i.test(message)) return "It is no longer there.";
  if (/^(?:file|folder|path): already exists$|^something already exists at the destination\b/i.test(message)) return "Something else has this name there.";
  if (/^(?:file|folder|path): .*\bos error \d+/i.test(message)) return "The disk did not answer as it should. If it is an external or a network disk, check that it is connected, then try again.";
  return message;
}
