// Quiet hour's shared state as plain signals (labs.quiet; state/quietHour.ts), with no store imports, so the store can leave held
// requests out of the island and the toast stack can leave them out of its notices without an import cycle.
import { signal } from "@preact/signals";

/** Requests that arrived during a running quiet hour and can wait: still pending and unanswered, just not raised. */
export const quietHeldRequests = signal<ReadonlySet<string>>(new Set());
/** A quiet hour is running now (the lab is on and the hour has not ended). */
export const quietActive = signal(false);
