// The keys a person moved for this app (Settings › General › Shortcuts, `shell.appkeys`). The app goes on listening for the keys it was
// written with: a press of the new key is turned into a press of the old one, on the same element, before anything in the app
// hears it. So every app follows a changed key, an editor or a terminal in it too, without a key table of its own.
//
// One listener, on the window in the capture phase and put on before the app starts, so nothing in the app hears the raw press
// first. With no key moved it looks at a list of length 0 and does nothing. Nothing about a press leaves the frame.
import { MOVED_KEYS, MOVED_KEYS_EVENT, type AppKeyMove } from "@mini/types/appKeyMoves";
import { runChordMatches, type RunChord } from "@mini/types/shellKeys";

/** What Shift types on the keys that are not letters, on a US keyboard: an app that compares `key` compares it with these. */
const SHIFTED: Record<string, string> = {
  Digit1: "!", Digit2: "@", Digit3: "#", Digit4: "$", Digit5: "%", Digit6: "^", Digit7: "&", Digit8: "*", Digit9: "(", Digit0: ")",
  Minus: "_", Equal: "+", BracketLeft: "{", BracketRight: "}", Backslash: "|", Semicolon: ":", Quote: "\"", Comma: "<", Period: ">", Slash: "?", Backquote: "~",
};
const PLAIN: Record<string, string> = {
  Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/", Backquote: "`", Space: " ",
};
const KEY_CODES: Record<string, number> = {
  Minus: 189, Equal: 187, BracketLeft: 219, BracketRight: 221, Backslash: 220, Semicolon: 186, Quote: 222, Comma: 188, Period: 190, Slash: 191, Backquote: 192,
  Space: 32, Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35, PageUp: 33, PageDown: 34,
};

/** What `KeyboardEvent.key` says for a press of `c`. */
export function keyTyped(c: Pick<RunChord, "code" | "shift">): string {
  const letter = /^Key([A-Z])$/.exec(c.code)?.[1];
  if (letter) return c.shift ? letter : letter.toLowerCase();
  const digit = /^Digit(\d)$/.exec(c.code)?.[1];
  if (c.shift && SHIFTED[c.code]) return SHIFTED[c.code]!;
  return digit ?? PLAIN[c.code] ?? c.code;
}

/** The old number of a key, which some editors still read. */
export function keyCodeOf(code: string): number {
  const one = /^(?:Key([A-Z])|Digit(\d))$/.exec(code);
  if (one) return (one[1] ?? one[2])!.charCodeAt(0);
  const f = /^F(\d{1,2})$/.exec(code)?.[1];
  return f ? 111 + Number(f) : KEY_CODES[code] ?? 0;
}

const typesAlone = (c: RunChord): boolean => !c.ctrl && !c.meta && !c.alt && !/^F\d+$/.test(c.code);

/** Is the press going into something a person types in? */
function inText(t: EventTarget | null): boolean {
  const el = t as (Element & { isContentEditable?: boolean; type?: string }) | null;
  if (!el || typeof el.tagName !== "string") return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName.toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  return tag === "INPUT" && !/^(button|checkbox|radio|range|color|file|submit|reset|image)$/i.test(el.type ?? "");
}

export interface AppKeysRuntime { set(moves: readonly AppKeyMove[]): void; stop(): void }

export function installAppKeys(doc: Document): AppKeysRuntime {
  const win = doc.defaultView as (Window & typeof globalThis) | null;
  let moves: readonly AppKeyMove[] = [];
  /** A press this file made: it is the app's, so it goes by. */
  let own: Event | null = null;
  const press = (e: KeyboardEvent, c: RunChord) => {
    const to = (e.composedPath?.()[0] ?? e.target) as EventTarget;
    const made = new win!.KeyboardEvent("keydown", {
      key: keyTyped(c), code: c.code, ctrlKey: c.ctrl, altKey: c.alt, shiftKey: c.shift, metaKey: c.meta, repeat: e.repeat, bubbles: true, cancelable: true, composed: true, view: win,
    });
    const n = keyCodeOf(c.code);
    for (const p of ["keyCode", "which"]) Object.defineProperty(made, p, { get: () => n });
    own = made;
    try { to.dispatchEvent(made); } finally { own = null; }
  };
  const onKey = (e: KeyboardEvent) => {
    if (!moves.length || e === own || !e.isTrusted || e.isComposing || e.getModifierState?.("AltGraph")) return;
    const target = e.composedPath?.()[0] ?? e.target;
    const now = moves.find((m) => m.to && runChordMatches(e, m.to));
    if (now) {
      if (typesAlone(now.to!) && inText(target)) return; // a letter in a field is typing
      e.preventDefault(); e.stopImmediatePropagation();
      press(e, now.from);
      return;
    }
    const was = moves.find((m) => runChordMatches(e, m.from));
    if (!was || (typesAlone(was.from) && inText(target))) return;
    // The key has moved away: neither the app nor the browser's own idea of it (Print, Bold) runs.
    e.preventDefault(); e.stopImmediatePropagation();
  };
  win?.addEventListener("keydown", onKey, true);
  return {
    set(next) {
      moves = next;
      if (!win) return;
      const g = win as unknown as Record<string, unknown>;
      if (next.length) g[MOVED_KEYS] = next.map((m) => [m.was, m.now]);
      else delete g[MOVED_KEYS];
      try { win.dispatchEvent(new win.Event(MOVED_KEYS_EVENT)); } catch { /* a stubbed window */ }
    },
    stop() { win?.removeEventListener("keydown", onKey, true); moves = []; },
  };
}
