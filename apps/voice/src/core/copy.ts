// The words on the island for each face. Pure, so the states can be checked without a browser.
import type { Face, Session, Wake } from "./types";

export interface Copy {
  /** Small label above or beside the words. */
  status: string;
  /** The words themselves. */
  text: string;
  /** Placeholder wording (shown softer). */
  soft: boolean;
  /** The one button the face offers besides Mute and Done. */
  action: null | { id: "retry" | "settings"; label: string };
  /** The mute button's label in this face. */
  muteLabel: "Mute" | "Unmute";
}

/** A label with a name in it, at most 40 characters: a long name ends in "…" instead of stopping in the middle of a word. */
const named = (words: string): string => (words.length <= 40 ? words : `${words.slice(0, 39).trimEnd()}…`);

export function copyFor(s: Session, f: Face, wake: Wake): Copy {
  const muteLabel = s.muted ? "Unmute" : "Mute";
  const call = s.call;
  if (call && f === "starting") return { status: named(`Calling ${call.title}`), text: "Getting the voice ready…", soft: true, action: null, muteLabel };
  if (call && f === "ready") return { status: "On a call", text: "I didn't catch that. Tap the microphone to talk again.", soft: true, action: null, muteLabel };
  if (s.leaving && f === "listening") return { status: named(`Message for ${s.leaving.title}`), text: s.interim || "Say your message, then press Send.", soft: !s.interim, action: null, muteLabel };
  if (s.dictating && f === "listening") return { status: "Listening", text: s.interim || "Say it. You read the words before they go anywhere.", soft: !s.interim, action: null, muteLabel };
  if (s.follow && !s.muted && f === "listening") return { status: "Listening", text: s.interim || "Go ahead. Mini remembers what you asked before.", soft: !s.interim, action: null, muteLabel };
  switch (f) {
    case "off": return { status: "", text: "", soft: true, action: null, muteLabel };
    case "starting": return { status: "Starting", text: "Getting ready…", soft: true, action: null, muteLabel };
    case "ready": return { status: "Ready", text: wake === "tap" ? "Tap the microphone when you want to talk." : "Tap the microphone to talk.", soft: true, action: null, muteLabel };
    case "muted": return { status: "Muted", text: "The microphone is off. Unmute to talk.", soft: true, action: null, muteLabel };
    case "listening": return { status: "Listening", text: s.interim || "Go ahead, I'm listening.", soft: !s.interim, action: null, muteLabel };
    case "thinking": return { status: s.heard ? "Sending" : "Thinking", text: s.heard || "Working out what you said…", soft: !s.heard, action: null, muteLabel };
    case "answering": return { status: call ? named(call.title) : s.replyKind === "confirm" ? "Sent" : "Mini", text: s.reply, soft: false, action: null, muteLabel };
    case "error": {
      const kind = s.error?.kind;
      // `retry` on a missing microphone grant opens the permission and tries again (controller.retry), so every presenter gets the action.
      return { status: "Needs attention", text: s.error?.message ?? "Something went wrong.", soft: false, action: kind === "setup" || kind === "transcribe" ? { id: "settings", label: "Settings" } : kind === "mic_grant" ? { id: "retry", label: "Allow microphone" } : { id: "retry", label: "Try again" }, muteLabel };
    }
  }
}

/** The last `max` characters' worth of whole words, for the one-line bar. */
export function tailWords(text: string, max: number): string {
  if (text.length <= max) return text;
  const words = text.split(/\s+/);
  let out = "";
  for (let i = words.length - 1; i >= 0; i--) {
    const next = out ? `${words[i]} ${out}` : words[i]!;
    if (next.length > max && out) break;
    out = next;
  }
  return out.length > max ? out.slice(out.length - max) : out;
}

/** Index of the first word of the tail that fits in `max` characters (so words keep their index as the tail slides). */
export function tailStart(words: string[], max: number): number {
  let len = 0, i = words.length;
  while (i > 0) {
    const add = words[i - 1]!.length + (len ? 1 : 0);
    if (len + add > max && len > 0) break;
    len += add; i--;
  }
  return i;
}
