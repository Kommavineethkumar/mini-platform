import { computed, signal } from "@preact/signals";
import type { MadeTask } from "../core/boardTask";
import type { KeptPage } from "../core/walkKept";
import { settings } from "../state";
import type { WalkthroughInvite } from "../walkthroughRoom";

/** Lightweight signal tracking whether a Live Walkthrough session is active without eagerly importing Walkthrough.tsx. */
export const walkthroughActive = signal(false);

export const walkthroughOn = (): boolean => walkthroughActive.value;

// ---------------------------------------------------------------- keep what a walkthrough showed (../walkKept.ts)

/** The Browser app's own Labs switch (manifest setting `labsWalkNotes`, off by default). */
export const walkNotesOn = computed(() => settings.value.labsWalkNotes === true);

/** The pages of the last walkthrough. In memory only: gone when Mini closes, when the person puts it away, or when the presenter took them off. */
export interface WalkKept {
  id: string;
  /** The account, workspace and project it was in. It is shown nowhere else. */
  at: string;
  began: number;
  /** Who presented, when known. */
  by: string;
  pages: readonly KeptPage[];
  /** Addresses the person unticked. */
  off: ReadonlySet<string>;
  /** The walkthrough ended, or the person left it. */
  over: boolean;
  /** What was kept so far, in words. */
  said?: string;
  /** The task that was added, and the pages in it. */
  task?: { of: string; made?: MadeTask };
}
export const walkKept = signal<WalkKept | null>(null);
/** The dialog with them is open. */
export const walkKeptOpen = signal(false);

/** The walkthrough as Mini's shared item, from the presenter's press on "Invite a teammate…" until the walkthrough is over. */
export const walkItem = signal<{ key: string; title: string } | null>(null);

/** Join from anywhere in the Browser. The walkthrough's own code loads only now. */
export const joinWalkthrough = (invite: WalkthroughInvite): Promise<void> => import("./Walkthrough").then((m) => m.join(invite));
