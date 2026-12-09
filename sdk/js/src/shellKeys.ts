// The shell's global shortcuts from inside an app frame. Keyboard focus in an app frame means the shell's own keydown
// listener never sees a key, so ⌘K (Ctrl+K elsewhere) would not open the command palette. The runtime matches the press
// against the shell's table (@mini/types/shellKeys, the same function the shell's handler uses) and posts only the
// combo's name: `shell.key {combo}`. Nothing else about any key press leaves the frame.
//
// The app keeps first claim: the listener is on the window in the bubble phase, so the app's own element and document
// listeners run first, and a key the app took (`defaultPrevented`) is left alone, as the native menu leaves it alone in
// the macOS window. A forwarded key is `preventDefault`ed, which also keeps the native menu from running it a second time.
import { hyperCodeOf, isGlideChord, shellKeyOf } from "@mini/types/shellKeys";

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

/**
 * Glide's chord (the shell's lab `labs.glide`): hold Control and tap Tab. Installed only while the shell says the lab is
 * on (`shell.chords {glide: true}`) and removed when it says otherwise, so with the lab off there is no listener here
 * and Ctrl+Tab reaches the app untouched.
 *
 * Unlike the combos above, the shell keeps this chord while the lab is on: the listener is in the capture phase and
 * stops the event, because a terminal or an editor takes Tab for itself and would otherwise swallow the one key the lab
 * promises works from the app you are in. Only what happened leaves the frame: `shell.glide {act}` with `next` (Tab),
 * `back` (Shift+Tab) or `release`.
 *
 * `release` is Control coming up while this frame still has the keyboard. The shell takes the keyboard as Glide opens
 * and hears the keyup itself from then on, but a quick tap is over before that, and that keyup would otherwise be lost
 * and leave Glide open. Once this frame loses the keyboard the shell is the one listening, so nothing more is sent.
 */
export function installGlideKeys(t: ShellKeysTransport, doc: Document): () => void {
  const win = doc.defaultView;
  if (!win) return () => {};
  /** A Tab went to the shell, and Control has not come up (or the keyboard left) since. */
  let held = false;
  const onDown = (e: KeyboardEvent) => {
    if (!e.isTrusted || e.isComposing || !isGlideChord(e)) return;
    e.preventDefault();
    e.stopPropagation();
    // A held Tab repeats: one press, one move.
    if (e.repeat) return;
    held = true;
    t.post("shell.glide", { act: e.shiftKey ? "back" : "next" });
  };
  const onUp = (e: KeyboardEvent) => {
    if (!held || e.key !== "Control") return;
    held = false;
    t.post("shell.glide", { act: "release" });
  };
  const onBlur = () => { held = false; };
  win.addEventListener("keydown", onDown, true);
  win.addEventListener("keyup", onUp, true);
  win.addEventListener("blur", onBlur);
  return () => {
    win.removeEventListener("keydown", onDown, true);
    win.removeEventListener("keyup", onUp, true);
    win.removeEventListener("blur", onBlur);
  };
}
