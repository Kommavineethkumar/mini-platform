// An open app that gets a new version is told to save before the new version takes its place (CONTRACT § 5, "Frame lifecycle": the
// same `lifecycle discarding` and the same 300 ms a hidden frame gets before it is dropped). It holds for every way a version
// changes under an open pane: the update icon, a review, an update made in another window, "Automatic when safe" and `mini app dev`.
// Nothing waits longer than SAVE_MS, except for what the page could not save and for someone who is in the middle of typing. The rule is pure; frame/AppFrame.tsx runs it.
import { signal } from "@preact/signals";
import type { ShellApp } from "../api/client";

/** Views whose new version waits because someone is in the middle of typing, and those where they pressed Open now (frame/FrameUpdate.tsx). */
export const heldUpdates = signal<ReadonlySet<string>>(new Set());
export const openNow = signal<ReadonlySet<string>>(new Set());
const put = (of: typeof heldUpdates, id: string, on: boolean) => {
  if (of.peek().has(id) === on) return;
  const next = new Set(of.peek());
  if (on) next.add(id); else next.delete(id);
  of.value = next;
};
/** Waiting, or not any more. An Open now is for that one version. */
export const setHeldUpdate = (id: string, on: boolean): void => { put(heldUpdates, id, on); if (!on) put(openNow, id, false); };
export const setOpenNow = (id: string): void => put(openNow, id, true);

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
