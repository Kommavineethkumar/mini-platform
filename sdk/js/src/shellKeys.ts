// The shell's global shortcuts from inside an app frame. Keyboard focus in an app frame means the shell's own keydown
// listener never sees a key, so ⌘K (Ctrl+K elsewhere) would not open the command palette. The runtime matches the press
// against the shell's table (@mini/types/shellKeys, the same function the shell's handler uses) and posts only the
// combo's name: `shell.key {combo}`. Nothing else about any key press leaves the frame.
//
// The app keeps first claim: the listener is on the window in the bubble phase, so the app's own element and document
// listeners run first, and a key the app took (`defaultPrevented`) is left alone, as the native menu leaves it alone in
// the macOS window. A forwarded key is `preventDefault`ed, which also keeps the native menu from running it a second time.
import { hyperCodeOf, shellKeyOf } from "@mini/types/shellKeys";

export interface ShellKeysTransport { post(type: string, payload: Record<string, unknown>): void }

const isMacPlatform = (doc: Document): boolean => {
  const nav = doc.defaultView?.navigator as (Navigator & { userAgentData?: { platform?: string } }) | undefined;
  const p = nav?.userAgentData?.platform || nav?.platform || nav?.userAgent || "";
  return /mac|iphone|ipad|ipod/i.test(p);
};

/** Forward the shell's reserved shortcuts pressed in `doc` to the shell. Returns a function that stops. */
export function installShellKeys(t: ShellKeysTransport, doc: Document, opts: { mac?: boolean } = {}): () => void {
  const win = doc.defaultView;
  if (!win) return () => {};
  const mac = opts.mac ?? isMacPlatform(doc);
  const onKey = (e: KeyboardEvent) => {
    // A synthetic event (`isTrusted` false) is a script, not the person: the shell acts only on real presses.
    if (!e.isTrusted || e.defaultPrevented || e.isComposing) return;
    const combo = shellKeyOf(e, mac);
    // Hyper chords belong to the shell too (Settings › Shortcuts): without this they did nothing while an app had focus.
    const hyper = combo ? null : hyperCodeOf(e);
    if (!combo && !hyper) return;
    e.preventDefault();
    // A held key repeats: one press, one action.
    if (e.repeat) return;
    if (combo) t.post("shell.key", { combo });
    else t.post("shell.hyper", { code: hyper });
  };
  win.addEventListener("keydown", onKey);
  return () => win.removeEventListener("keydown", onKey);
}
