// Recordings other apps keep in the workspace (`files.recording.keep.v1`) and read back (`files.recording.read.v1`): which kinds,
// how large, and what they are called. Pure, as pictures/keep.ts is.
import { NOT_IN_NAMES, WINDOWS_DEVICE } from "../pictures/keep";

/** Where kept recordings go: one folder at the top of the workspace, made the first time. */
export const RECORDINGS_FOLDER = "Recordings";

export type RecordingType = "audio/webm" | "audio/ogg" | "audio/mp4";
const KINDS: Record<RecordingType, string> = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a" };
export const isRecordingType = (type: unknown): type is RecordingType => typeof type === "string" && Object.hasOwn(KINDS, type);

/** What a file's first bytes say it is. Never its name, which can say anything. */
export function recordingTypeOf(head: readonly number[] | null): RecordingType | null {
  if (!head) return null;
  const text = String.fromCharCode(...head);
  if (text.startsWith("\x1aE\xdf\xa3")) return "audio/webm";
  if (text.startsWith("OggS")) return "audio/ogg";
  return text.slice(4, 8) === "ftyp" ? "audio/mp4" : null;
}

/** A file name made from what an app called the recording, with the right ending for its kind. */
export function recordingName(name: string, type: RecordingType): string {
  let stem = name.normalize("NFC").replace(NOT_IN_NAMES, " ").replace(/\s+/g, " ").trim().replace(/\.(webm|ogg|oga|opus|m4a|mp4|mp3|wav)$/i, "");
  stem = [...stem.replace(/^[.\s]+/, "")].slice(0, 100).join("").replace(/[.\s]+$/, "") || "Recording";
  return `${WINDOWS_DEVICE.test(stem) ? `${stem} recording` : stem}.${KINDS[type]}`;
}
