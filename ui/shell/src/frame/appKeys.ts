// The apps' own keys a person moved in Settings › General › Shortcuts, told to the app's frames. A frame hears its list in `init`
// (`appKeysFor`, frame/AppFrame.tsx) and again whenever it changes (`shell.appkeys`), so a change works in an open app at once; its
// SDK runtime does the rest (sdk/js/src/appKeys.ts). Only the moved keys travel, and only to the app they belong to.
import { effect } from "@preact/signals";
import type { AppKeyMove } from "@mini/types/appKeyMoves";
import { shortcutOs, shortcutPrefs } from "../state/shortcuts";
import { appKeyMoves, type Overrides } from "../state/shortcutsModel";
import { allFrames, post } from "./bridge";

export const appKeysFor = (appId: string, overrides: Overrides = shortcutPrefs.peek().overrides): AppKeyMove[] => appKeyMoves(overrides, appId, shortcutOs);

let dispose: (() => void) | null = null;
/** Keep every open frame told. Idempotent; called by Frame.tsx and PopWindow.tsx. */
export function wireAppKeys(): () => void {
  if (dispose) return dispose;
  let before = shortcutPrefs.peek().overrides;
  const off = effect(() => {
    const now = shortcutPrefs.value.overrides, prev = before;
    before = now;
    if (now === prev) return;
    for (const c of allFrames()) {
      if (!c.ready) continue;
      const moves = appKeysFor(c.appId, now);
      if (JSON.stringify(moves) !== JSON.stringify(appKeysFor(c.appId, prev))) post(c, { type: "shell.appkeys", moves });
    }
  });
  dispose = () => { off(); dispose = null; };
  return dispose;
}
