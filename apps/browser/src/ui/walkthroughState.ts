import { signal } from "@preact/signals";

/** Lightweight signal tracking whether a Live Walkthrough session is active without eagerly importing Walkthrough.tsx. */
export const walkthroughActive = signal(false);

export const walkthroughOn = (): boolean => walkthroughActive.value;
