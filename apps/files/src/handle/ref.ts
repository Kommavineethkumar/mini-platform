// A file's handle: a short random id for a file or folder, for a note, a task or an event that should lead back to it
// (docs/design/file-handles.md). A path would break when the file is renamed and would say how the person's folders are named, so
// with the switch on what leaves Files with a way back carries this instead. Pure.
import type { IntentBack } from "@mini/types";

export const MAKE_KEY = "labsMakeFrom";
export const FILE_REF = /^f_[0-9a-f]{16}$/;
/** `value` when it is a handle, else null. */
export const fileRef = (value: unknown): string | null => (typeof value === "string" && FILE_REF.test(value) ? value : null);
/** The way back an app keeps (CONTRACT § 3.8, `back`): it opens the file here, wherever it is by then. */
export const handleBack = (ref: string): IntentBack => ({ view: "main", params: { ref } });
