// The shell's announcer (docs/design/collaborative-sdk-and-accessibility.md § 6.3): the sidebar's live-region pattern,
// promoted. Two signals feed two always-mounted regions (polite `role="status"`, assertive `role="alert"`).
//
//  - Clear, then set in a microtask, so the same sentence twice is read twice.
//  - `key` + `coalesceMs`: messages with the same key inside the window replace each other and one sentence is spoken
//    when the window closes (snaps, presence, edits). A key with no window speaks at once and drops what was waiting.
import { signal, type Signal } from "@preact/signals";

export const politeText = signal("");
export const assertiveText = signal("");

export type AnnouncePriority = "polite" | "assertive";
export interface AnnounceOptions { priority?: AnnouncePriority; key?: string; coalesceMs?: number }

interface Pending { text: string; priority: AnnouncePriority; timer: ReturnType<typeof setTimeout> }
const pending = new Map<string, Pending>();
const regionOf = (p: AnnouncePriority): Signal<string> => (p === "assertive" ? assertiveText : politeText);

function speak(text: string, priority: AnnouncePriority) {
  const region = regionOf(priority);
  region.value = "";
  queueMicrotask(() => { region.value = text; });
}

/** Say `text` to screen readers. Empty text is ignored. */
export function announce(text: string, o: AnnounceOptions = {}): void {
  if (!text) return;
  const priority = o.priority ?? "polite";
  if (o.key === undefined) { speak(text, priority); return; }
  const key = o.key;
  const waiting = pending.get(key);
  const ms = o.coalesceMs ?? 0;
  if (ms <= 0) {
    if (waiting) { clearTimeout(waiting.timer); pending.delete(key); }
    speak(text, priority);
    return;
  }
  // Inside the window: the newest sentence wins, the window does not restart (so a stream of messages cannot starve it).
  if (waiting) { waiting.text = text; waiting.priority = priority; return; }
  const timer = setTimeout(() => {
    const p = pending.get(key);
    pending.delete(key);
    if (p) speak(p.text, p.priority);
  }, ms);
  pending.set(key, { text, priority, timer });
}

/** The sentence waiting under `key`, so a caller can batch ("Asha and 2 others joined."). */
export const pendingAnnouncement = (key: string): string | undefined => pending.get(key)?.text;

/** Drop everything waiting and empty both regions (tests, sign-out). */
export function resetAnnouncements(): void {
  for (const p of pending.values()) clearTimeout(p.timer);
  pending.clear();
  lastFrameSpeech.clear();
  politeText.value = "";
  assertiveText.value = "";
}

// ------------------------------------------------------------------ sentences from app frames (`announce`, § 4.5)

/** An app frame may speak once per this many ms; what arrives sooner is dropped, so a noisy frame cannot flood a screen reader. */
export const APP_ANNOUNCE_MS = 500;
export const APP_ANNOUNCE_MAX = 200;
const lastFrameSpeech = new Map<string, number>();

/** Speak for the frame `frame` (its view instance id). Returns false when the sentence was empty or came too soon. */
export function announceFromFrame(frame: string, text: string, priority: AnnouncePriority = "polite", now = Date.now()): boolean {
  const clean = text.replace(/\s+/g, " ").trim().slice(0, APP_ANNOUNCE_MAX);
  if (!clean) return false;
  const last = lastFrameSpeech.get(frame);
  if (last !== undefined && now - last < APP_ANNOUNCE_MS) return false;
  lastFrameSpeech.set(frame, now);
  announce(clean, { priority });
  return true;
}
export const forgetFrameAnnouncer = (frame: string): void => { lastFrameSpeech.delete(frame); };
