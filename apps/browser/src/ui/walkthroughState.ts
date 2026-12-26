import { signal } from "@preact/signals";
import type { WalkthroughInvite } from "../walkthroughRoom";

/** Lightweight signal tracking whether a Live Walkthrough session is active without eagerly importing Walkthrough.tsx. */
export const walkthroughActive = signal(false);

export const walkthroughOn = (): boolean => walkthroughActive.value;

/** The walkthrough as Mini's shared item, from the presenter's press on "Invite a teammate…" until the walkthrough is over. */
export const walkItem = signal<{ key: string; title: string } | null>(null);

/** Join from anywhere in the Browser. The walkthrough's own code loads only now. */
export const joinWalkthrough = (invite: WalkthroughInvite): Promise<void> => import("./Walkthrough").then((m) => m.join(invite));
