// Who looks after a shared app (docs/design/builder-share.md, "Who looks after an app"): the window that hands it over, answers
// somebody who asks, or retires it. The Library, the inbox and the Share window all open the same one (pages/library/KeepApp.tsx).
import { signal } from "@preact/signals";

export interface KeepRequest {
  account: string;
  /** The Portal's own id of the organisation. */
  org: string;
  packageId: string;
  /** What to call the app until the Portal has answered. */
  name: string;
  /** Open there, when the person may do that. */
  start?: "handOver" | "retire";
}
export const keepRequest = signal<KeepRequest | null>(null);
/** Goes up after each change made there, so that what shows the app reads it again. */
export const keepChanged = signal(0);
