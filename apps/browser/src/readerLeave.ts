// A page opened at a passage shows the words on the page itself, so Reader mode over that tab steps aside (ui/Main.tsx keeps
// Reader's state and acts on this). Its own file: passageOpen.ts and Main share it without loading each other.
import { signal } from "@preact/signals";

/** The tab whose Reader mode should close, set once per ask. */
export const readerLeave = signal<{ tabId: string } | null>(null);
