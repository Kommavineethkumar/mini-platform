// Small pure pieces shared by the controller, the provider and Voice's own view: the closing countdown (VOI-02) and the history rows'
// Replay and Stop (VOI-06). Kept apart so the view does not pull the controller in.

/** The last stretch of the 90 s of silence that ends a session, counted down where the person can see it ("Closing in N s"). */
export const CLOSING_WARN_MS = 15_000;
/** Seconds left at which the countdown is said again to a screen reader (besides once when it starts): not every second. */
export const CLOSING_SAY_AT: readonly number[] = [10, 5];

/** What a screen reader hears at `left` seconds: the start of the countdown, a few marks on the way, else nothing new. */
export function closingAnnouncement(left: number, first: boolean): string | null {
  if (first) return `Voice closes in ${left} seconds of silence. Choose Keep listening to stay.`;
  return CLOSING_SAY_AT.includes(left) ? `Closing in ${left} seconds.` : null;
}

/** The history row of session `n` (the provider names rows by the session that asked). */
export const historyId = (n: number) => `h${n}`;

/** What Replay says happened, from the `say` call's answer (undefined when Voice did not answer). */
export function replayMessage(r: { spoken?: boolean; reason?: string } | undefined): string {
  if (!r) return "Voice did not answer. Try again.";
  if (r.spoken) return "Replaying the answer.";
  switch (r.reason) {
    case "busy": return "Voice is listening. Replay when it has finished.";
    case "replies_off": return "Speak replies is off, so the answer is shown instead.";
    case "unsupported": return "This device has no voice to read it, so the answer is shown instead.";
    case "empty": return "There is nothing to replay.";
    default: return "The answer could not be replayed.";
  }
}

// ---------------------------------------------------------------- Keep in Notes
// Voice keeps no transcript beyond the last 5 it keeps for its widget while "Keep my last 5 transcripts" is on (core/recent.ts).
// "Keep in Notes" on a history row is the person's own choice to keep one transcription:
// Notes' "Save to Notes" sheet opens with it as a transcript, and nothing is saved until they press Save there. Only the words
// heard go along: no recording, no answer, no session or device.

export const KEEP_LABEL = "Keep in Notes";
/** The most of a transcription the sheet keeps as text (apps/notes/src/capture/capture.ts MAX_PAGE_TEXT). */
const KEEP_MAX = 100_000;

/** The sheet to open for what was heard, or null when there is nothing to keep. Pure. */
export function keepView(heard: string) {
  const text = heard.trim().slice(0, KEEP_MAX);
  if (!text) return null;
  return { app: "dev.mini.notes", view: "capture", slot: "pane", params: { capture: { title: "Said to Voice", text, app: "Voice", kind: "transcript", prefer: "page" } } } as const;
}

// ---------------------------------------------------------------- Send to…

/** What "Send to…" hands over for something said to Voice: the words, and what Mini (or a bot) answered. The first words are its name. */
export function wordsToSend(said: string, answer: string, who = "Mini"): { title: string; text: string } | null {
  const words = said.trim(), back = answer.trim();
  if (!words) return null;
  const first = words.replace(/\s+/g, " ");
  return { title: first.length > 80 ? `${first.slice(0, 79).replace(/\s+\S*$/, "")}…` : first, text: back ? `${words}\n\n${who} answered: ${back}` : words };
}

// ---------------------------------------------------------------- listening timer

/** How long the person has been talking, as a clock ("0:07", "1:23"); never below zero. Pure. */
export function talkClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// ---------------------------------------------------------------- Copy words

export const FIX_LABEL = "Fix and send again";

export const MORE_LABEL = "Ask more";
export const CHAT_LABEL = "Open this chat";
export const OFTEN_LABEL = "Keep under Ask often";
export const OFTEN_KEPT = "Kept under Ask often. Press it there to ask it again.";
export const COPY_LABEL = "Copy words";
export const COPIED = "Copied what you said.";
export const COPIED_START = "Copied the start of what you said. Voice keeps only its first 200 characters.";
export const REMOVE_LABEL = "Remove from Recent";
export const REMOVE_FAILED = "It could not be removed. Try again.";
export const PUT_BACK_FAILED = "It could not be put back.";
export const COPY_FAILED = "Could not copy: the clipboard is not available here.";

/** Puts what was heard on the clipboard; false when neither the Clipboard API nor the older copy command worked. */
export async function copyWords(heard: string): Promise<boolean> {
  const text = heard.trim();
  if (!text) return false;
  try { await navigator.clipboard.writeText(text); return true; } catch { /* the frame may block it: try the older way */ }
  if (typeof document === "undefined") return false;
  const area = document.createElement("textarea");
  area.value = text; area.setAttribute("readonly", ""); area.style.position = "fixed"; area.style.opacity = "0";
  document.body.append(area); area.select();
  try { return document.execCommand("copy"); } catch { return false; } finally { area.remove(); }
}

// ---------------------------------------------------------------- word count

/** A row carries the first part of what was said, at most this many characters (session/provider.ts `snapshot`). */
export const ROW_TEXT_MAX = 200;
/** The row may not hold everything that was said. */
export const mayBeCut = (text: string): boolean => text.length >= ROW_TEXT_MAX;

/** "1 word", "12 words", or "" when nothing was heard or the row holds only the start of it. Pure. */
export function wordsLabel(text: string): string {
  if (mayBeCut(text)) return "";
  const n = text.trim() ? text.trim().split(/\s+/).length : 0;
  return n === 0 ? "" : n === 1 ? "1 word" : `${n} words`;
}
