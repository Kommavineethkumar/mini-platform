// `editor.saved` 1.0.0 (docs/INTEGRATION.md): that a file was saved here, for Terminal's "Run again when you save" (Labs) and the Browser's "Refresh when files are saved". The state is
// how many saves this view has made, when the last one was, and the file's place in the workspace, left out when its name says it
// may hold passwords or keys. Never what is in it. Only those two are let in, and with nobody there nothing is told.
import { mini } from "@mini/sdk";
import type { LinkProvider } from "@mini/sdk/link";
import { maySecret } from "./gitchanges/secrets";

export const SAVED_LINK = "editor.saved";
export const SAVED_VERSION = "1.0.0";
/** Terminal repeats a command, the Browser refreshes a page this computer serves. */
const MAY_ASK: ReadonlySet<string> = new Set(["dev.mini.terminal", "dev.mini.browser"]);
export interface SavedState { count: number; at: number; path?: string }

let state: SavedState = { count: 0, at: 0 }, open = 0, link: LinkProvider | undefined;

/** A file was written by a Save or an autosave. */
export function noteSaved(path: string): void {
  state = { count: state.count + 1, at: Date.now(), ...(path.length > 1000 || maySecret(path) ? {} : { path }) };
  if (open) link?.publish(state);
}

/** Offer it while the Editor is open. */
export function provideSaved(): () => void {
  link = mini.link?.provide(SAVED_LINK, {
    version: SAVED_VERSION,
    onOpen: (from) => {
      if (!MAY_ASK.has(from.appId)) return false;
      open++;
      // Where the count stands, so the next one is a save. After the answer to this, which lets it through.
      setTimeout(() => { if (open) link?.publish({ count: state.count, at: state.at }); }, 0);
      return true;
    },
    onClose: () => { open = Math.max(0, open - 1); },
  });
  return () => { open = 0; link?.close(); link = undefined; };
}
