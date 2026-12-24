// What "Fill in with my details" is open for, on its own so that a page of the Browser can open it without loading the rest.
import { signal } from "@preact/signals";

/** A tab's form, or (null) only the saved details. Null while the dialog is closed. */
export const detailsDialog = signal<{ tabId: string | null } | null>(null);
