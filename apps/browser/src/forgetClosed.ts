// Closed pages are history too: Clear history, a time of it, and clearing a project's profile (state.ts) take along the ones kept for
// a project (projectTabs.ts) and recently closed tabs with their Reopen. tabActions.ts keeps the latter and is built on state.ts, so it
// says here how to forget them.
import { forgetProjectTabs } from "./projectTabs";

/** What a deletion of history looks at in a closed page. */
export type ClosedPage = { url: string; title: string; closedAt: number; profile?: string };
type Forget = (gone: (r: ClosedPage) => boolean) => Promise<void>;

let forgetRing: Forget | undefined;
export const onForgetClosed = (fn: Forget): void => { forgetRing = fn; };
/** A failure here never says that history was not cleared. */
export const forgetClosed: Forget = async (gone) => { await Promise.all([forgetProjectTabs(gone), forgetRing?.(gone).catch(() => {})]); };
