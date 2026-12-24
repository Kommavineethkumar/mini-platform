// The shell's global shortcuts from inside an app frame. Keyboard focus in an app frame means the shell's own keydown
// listener never sees a key, so ⌘K (Ctrl+K elsewhere) would not open the command palette. The runtime matches the press
// against the shell's table (@mini/types/shellKeys, the same function the shell's handler uses) and posts only the
// combo's name: `shell.key {combo}`. Nothing else about any key press leaves the frame.
//
// The app keeps first claim: the listener is on the window in the bubble phase, so the app's own element and document
// listeners run first, and a key the app took (`defaultPrevented`) is left alone, as the native menu leaves it alone in
// the macOS window. A forwarded key is `preventDefault`ed, which also keeps the native menu from running it a second time.
import { ALT_TAP_MS, CHROME_TICK_MS, TOAST_EVENT, chromeActOfKey, hyperCodeOf, isGlideChord, isRecentAct, labKeyOf, runChordMatches, runKeyOf, shellKeyOf, type LabKey, type RunChord, type RunKey } from "@mini/types/shellKeys";
import type { ShellKeyPoint } from "@mini/types/pointParts";

export interface ShellKeysTransport { post(type: string, payload: Record<string, unknown>): void }

const isMacPlatform = (doc: Document): boolean => {
  const nav = doc.defaultView?.navigator as (Navigator & { userAgentData?: { platform?: string } }) | undefined;
  const p = nav?.userAgentData?.platform || nav?.platform || nav?.userAgent || "";
  return /mac|iphone|ipad|ipod/i.test(p);
};

/**
 * Forward the shell's reserved shortcuts pressed in `doc` to the shell. Returns a function that stops. `pointHere` (pointParts.ts):
 * with ⌘, an app that named its parts adds whether the pointer points here and the named part under it, so the shell can open that
 * part's panel ("Change it by pointing"); the position itself stays in the frame.
 */
export function installShellKeys(t: ShellKeysTransport, doc: Document, opts: { mac?: boolean; pointHere?: () => ShellKeyPoint | undefined } = {}): () => void {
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
    if (combo) {
      const point = combo === "Mod+," ? opts.pointHere?.() : undefined;
      t.post("shell.key", point ? { combo, point } : { combo });
    }
    else t.post("shell.hyper", { code: hyper });
  };
  win.addEventListener("keydown", onKey);
  return () => win.removeEventListener("keydown", onKey);
}

/**
 * The shell's lab keys (@mini/types/shellKeys `LAB_KEYS`: ⌘⇧G for the cue sheet, ⌘⇧H for the Commons, ⌘⇧D for the desk), only `keys`, the ones
 * the shell said it keeps in this frame (`shell.keys`). Installed only while that list has something in it and replaced when it
 * changes, so with every such lab off, or in an app that keeps the key for itself, nothing here listens for it.
 *
 * The app keeps first claim, as with the reserved combos: the listener is on the window in the bubble phase, and a key the app
 * took (`defaultPrevented`) is left alone. Only the key's name leaves the frame: `shell.labkey {combo}`.
 */
export function installLabKeys(t: ShellKeysTransport, doc: Document, keys: readonly LabKey[], opts: { mac?: boolean } = {}): () => void {
  const win = doc.defaultView;
  if (!win || !keys.length) return () => {};
  const mac = opts.mac ?? isMacPlatform(doc);
  const kept = new Set<LabKey>(keys);
  const onKey = (e: KeyboardEvent) => {
    if (!e.isTrusted || e.defaultPrevented || e.isComposing) return;
    const combo = labKeyOf(e, mac);
    if (!combo || !kept.has(combo)) return;
    e.preventDefault();
    // A held key repeats: one press, one action.
    if (e.repeat) return;
    t.post("shell.labkey", { combo });
  };
  win.addEventListener("keydown", onKey);
  return () => win.removeEventListener("keydown", onKey);
}

/**
 * The shell's run keys (a workspace jump, Make a stack, full screen) pressed while this frame has the keyboard. Installed for
 * exactly the list the shell kept (`shell.runkeys`), so with none kept, or in a shell that never sends it, they are the app's own.
 * Same manners as the lab keys: bubble phase, the app keeps first claim, a held key is one press. Only the key's name leaves:
 * `shell.run {key}`. A key the person moved comes as a chord in `opts.chords` and goes the same way.
 */
export function installRunKeys(t: ShellKeysTransport, doc: Document, keys: readonly RunKey[], opts: { mac?: boolean; chords?: readonly RunChord[] } = {}): () => void {
  const win = doc.defaultView;
  const chords = opts.chords ?? [];
  if (!win || (!keys.length && !chords.length)) return () => {};
  const mac = opts.mac ?? isMacPlatform(doc);
  const kept = new Set<RunKey>(keys);
  const onKey = (e: KeyboardEvent) => {
    if (!e.isTrusted || e.defaultPrevented || e.isComposing) return;
    // AltGr types a character on many keyboards (Windows reports it as Ctrl+Alt).
    if (e.getModifierState?.("AltGraph")) return;
    const named = runKeyOf(e, mac);
    const chord = named && kept.has(named) ? undefined : chords.find((c) => runChordMatches(e, c));
    const key = chord?.key ?? named;
    if (!key || (!chord && !kept.has(key as RunKey))) return;
    e.preventDefault();
    if (e.repeat) return;
    // An app that shows a notification of its own has the nearer one: the shell hears of the key only when there is none here.
    if (chord?.toast && !win.dispatchEvent(new (win as Window & typeof globalThis).CustomEvent(TOAST_EVENT, { cancelable: true }))) return;
    t.post("shell.run", { key });
  };
  win.addEventListener("keydown", onKey);
  return () => win.removeEventListener("keydown", onKey);
}

/**
 * `shell.recents {act}`: replay what the person did to the Browser's recent-tabs list as the key events it already reads
 * (Ctrl+Tab, Control coming up, Escape), on this frame's window. The frame decides what they mean; a frame with no such
 * list ignores them. Returns the handler (`run`) the runtime calls for each message; an unknown act does nothing.
 */
export function installRecentsListener(doc: Document): { run(act: unknown): void } {
  const win = doc.defaultView as (Window & typeof globalThis) | null;
  return {
    run(act: unknown) {
      if (!win || !isRecentAct(act)) return;
      const KE = win.KeyboardEvent;
      const send = (type: "keydown" | "keyup", key: string, ctrlKey: boolean, shiftKey = false) =>
        win.dispatchEvent(new KE(type, { key, code: key === "Tab" ? "Tab" : key === "Escape" ? "Escape" : "ControlLeft", ctrlKey, shiftKey, bubbles: true, cancelable: true }));
      if (act === "next") send("keydown", "Tab", true);
      else if (act === "back") send("keydown", "Tab", true, true);
      else if (act === "release") send("keyup", "Control", false);
      else send("keydown", "Escape", true);
    },
  };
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

/**
 * A note of the shell's that goes "on Escape or any press elsewhere" (@mini/types/shellKeys `DismissBy`). Installed only
 * while the shell says such a note is up (`shell.chords {dismiss: true}`) and removed when it says otherwise, so the rest
 * of the time nothing here listens and nothing is sent.
 *
 * Only the kind leaves the frame, as `shell.dismiss {by}`: `escape` for a press of Escape on its own, `press` for a
 * pointer press on the page. Never a position, a target or another key. Both listeners are passive and in the capture
 * phase: nothing is prevented or stopped, so the app's control still gets the press and the app still gets its Escape.
 */
export function installDismissWatch(t: ShellKeysTransport, doc: Document): () => void {
  const win = doc.defaultView;
  if (!win) return () => {};
  const onDown = (e: KeyboardEvent) => {
    if (!e.isTrusted || e.isComposing || e.repeat || e.key !== "Escape" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    t.post("shell.dismiss", { by: "escape" });
  };
  const onPress = (e: Event) => { if (e.isTrusted) t.post("shell.dismiss", { by: "press" }); };
  const opts = { capture: true, passive: true };
  win.addEventListener("keydown", onDown, opts);
  win.addEventListener("pointerdown", onPress, opts);
  return () => {
    win.removeEventListener("keydown", onDown, opts);
    win.removeEventListener("pointerdown", onPress, opts);
  };
}

/** A text field: what a key press there types. */
const inTextField = (t: EventTarget | null): boolean => {
  const el = t as (Element & { isContentEditable?: boolean; type?: string }) | null;
  if (!el || typeof el.tagName !== "string") return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName.toUpperCase();
  if (tag === "TEXTAREA") return true;
  return tag === "INPUT" && !/^(button|checkbox|radio|range|color|file|submit|reset|image)$/i.test(el.type ?? "");
};

/**
 * Chrome on demand (the shell's lab `labs.chromeond`): tell the shell that the person is typing or reading in this frame,
 * so the band can step aside after a while of it. Installed only while the shell says the lab is on
 * (`shell.chrome {watch: true}`) and removed when it says otherwise, so with the lab off nothing here listens.
 *
 * Only the kind leaves the frame, as `shell.busy {act}`: `type` or `read` at most once a second each (one message is one
 * second of activity), and `f6` or `alt` when one of the band's ways back is pressed here (F6, or Alt tapped on its own).
 * Never a key, a character, a position or anything on the page. Every listener is passive: nothing is prevented or
 * stopped, so the app keeps every key and every scroll.
 */
export function installChromeWatch(t: ShellKeysTransport, doc: Document, now: () => number = Date.now): () => void {
  const win = doc.defaultView;
  if (!win) return () => {};
  const last: Record<"type" | "read", number> = { type: -Infinity, read: -Infinity };
  const tick = (act: "type" | "read") => {
    const at = now();
    if (at - last[act] < CHROME_TICK_MS) return;
    last[act] = at;
    t.post("shell.busy", { act });
  };
  /** When Alt went down on its own, until another key comes or it goes up. */
  let altAt: number | null = null;
  const onDown = (e: KeyboardEvent) => {
    if (!e.isTrusted) return;
    if (e.key === "Alt") { altAt = e.ctrlKey || e.metaKey || e.shiftKey || e.repeat ? null : now(); return; }
    altAt = null;
    if (e.key === "F6" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) { if (!e.repeat) t.post("shell.busy", { act: "f6" }); return; }
    const act = chromeActOfKey(e, inTextField(e.target));
    if (act) tick(act);
  };
  const onUp = (e: KeyboardEvent) => {
    if (e.key !== "Alt") return;
    const at = altAt;
    altAt = null;
    if (at !== null && now() - at <= ALT_TAP_MS) t.post("shell.busy", { act: "alt" });
  };
  const onScroll = () => tick("read");
  const onBlur = () => { altAt = null; };
  const opts = { capture: true, passive: true };
  win.addEventListener("keydown", onDown, opts);
  win.addEventListener("keyup", onUp, opts);
  // The person's own scrolling only (the wheel, a finger), never a page that scrolls itself as output streams in.
  win.addEventListener("wheel", onScroll, opts);
  win.addEventListener("touchmove", onScroll, opts);
  win.addEventListener("blur", onBlur);
  return () => {
    win.removeEventListener("keydown", onDown, opts);
    win.removeEventListener("keyup", onUp, opts);
    win.removeEventListener("wheel", onScroll, opts);
    win.removeEventListener("touchmove", onScroll, opts);
    win.removeEventListener("blur", onBlur);
  };
}
