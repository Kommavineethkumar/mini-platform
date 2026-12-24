// An open app that gets a new version is told to save before the new version takes its place (CONTRACT § 5, "Frame lifecycle": the
// same `lifecycle discarding` and the same 300 ms a hidden frame gets before it is dropped). It holds for every way a version
// changes under an open pane: the update icon, a review, an update made in another window, "Automatic when safe" and `mini app dev`.
// Nothing asks the person anything, and nothing waits longer than SAVE_MS. The rule is pure; frame/AppFrame.tsx runs it.
import type { ShellApp } from "../api/client";

/** How long an open pane has to save. */
export const SAVE_MS = 300;

/** What an open pane runs: a rebuild at the same version number is another build too. */
export const buildOf = (a: Pick<ShellApp, "version" | "sha256">): string => `${a.version}~${a.sha256 ?? ""}`;

export interface PaneBuild {
  /** The app and build in the pane now; undefined before the first one. */
  shown?: { id: string; build: string };
  next: { id: string; build: string };
  /** The build this pane has already saved for (or was let go for). */
  savedFor?: string;
  /** Something else keeps the pane as it is: a parked frame, or Molt's own hold (which tells the app to save itself). */
  held: boolean;
}

/** Whether the pane keeps its running document a moment longer, to save, before it changes to `next`. */
export const mustSaveFirst = (p: PaneBuild): boolean =>
  !p.held && !!p.shown && p.shown.id === p.next.id && p.shown.build !== p.next.build && p.savedFor !== p.next.build;
