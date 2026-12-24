// Whether the inbox's bell counts everything new, or only what waits on the person ("Waiting on you"). Off as Mini comes; the switch is
// in Settings › Notifications. `counted` in inbox.ts applies it to the count, to what is read out and to the catch-up.
import { keptSetting } from "./inboxKept";

/** The core setting it is kept in. */
export const BELL_KEY = "inbox.bellWaiting";
const kept = keptSetting(BELL_KEY, (raw) => raw === true, "Could not change what the bell counts. ");
export const bellWaiting = kept.now;
export const setBellWaiting = kept.save;
export const wireBell = kept.wire;
