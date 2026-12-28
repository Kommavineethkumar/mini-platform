// Mini's own keys (Ctrl+K for its search, and the others in @mini/types/shellKeys) from inside an installed app. While the keyboard is
// in the app's page, Mini's window hears no key, so the page says which one was pressed, as the SDK does for Mini's own apps
// (sdk/js/src/shellKeys.ts). Only the key's name leaves the page. The app has first claim: a key that it took is left alone.
import { shellKeyOf } from "@mini/types/shellKeys";

/** Stringified into the page: nothing outside its own body may be used. */
export function listenForMiniKeys(keyOf: typeof shellKeyOf): void {
  if (parent === window) return;
  const mac = /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
  addEventListener("keydown", (e) => {
    if (!e.isTrusted || e.defaultPrevented || e.isComposing) return;
    const combo = keyOf(e, mac);
    if (!combo) return;
    e.preventDefault();
    if (!e.repeat) parent.postMessage({ mini: 1, type: "shell.key", combo }, "*");
  });
}

export const miniKeysSource = (): string => `(${listenForMiniKeys.toString()})(${shellKeyOf.toString()});`;
