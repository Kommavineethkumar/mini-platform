// How many spaces the sidebar has now (state/spaces.ts keeps it). In a file of its own, so the shortcuts can ask without the rest: the keys
// that switch spaces are keys only while there is a second one, and before that the press belongs to the app or the page.
import { signal } from "@preact/signals";

export const spaceCount = signal(1);
