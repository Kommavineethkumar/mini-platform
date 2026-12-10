// Clipboard history, the safe parts (flow SRC-10): reading and saving "Keep clipboard history" (core setting
// `clipboardHistory`, clipKeep.ts). The main window reads it at start and again on `settings.changed`; the floating
// palette, a window of its own, reads it afresh each time it is shown. Turning it off clears the history (and, as Clear
// does, what is copied now) and drops every push from then on; turning it back on starts from that moment.
import { api, invalidateCoreSettingsCache } from "../api/client";
import { CLIP_KEEP_DEFAULT, CLIP_KEEP_KEY, parseClipKeep, serializeClipKeep, type ClipKeep } from "./clipKeep";
import { applyClipboardKeep, clearClipboardHistory, clipboardKeep } from "./desktopBridge";
import { eventTaps, failToast, readSetting } from "./store";

let readSeq = 0;
/**
 * Read the saved choice and apply it. `fresh`: skip the short settings cache (the floating palette, which hears no
 * `settings.changed`). Offline or an older host: a window that has read nothing yet takes the default (on), as before.
 */
export async function loadClipKeep(fresh = false): Promise<void> {
  const mine = ++readSeq;
  if (fresh) invalidateCoreSettingsCache();
  try {
    const s = (await api.coreSettings()) as Record<string, unknown>;
    if (mine !== readSeq) return; // a newer read or a choice made here since: that one stands
    applyClipboardKeep(parseClipKeep(readSetting<unknown>(s, CLIP_KEEP_KEY, null)));
  } catch {
    if (mine === readSeq && clipboardKeep.peek() === null) applyClipboardKeep(CLIP_KEEP_DEFAULT);
  }
}

let wired = false;
/** Main window: read once, and again whenever another window changes the choice. */
export function wireClipKeep(): void {
  if (wired) return;
  wired = true;
  void loadClipKeep();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.includes(CLIP_KEEP_KEY)) void loadClipKeep();
  });
}

/**
 * The person's press on "Keep clipboard history" (Settings, or Turn on in the palette). Off: the history and what is copied
 * now are cleared, and nothing new is kept. On: copies from this moment on are kept. Says whether the choice was saved;
 * when it was not, the earlier choice comes back (what was cleared stays cleared).
 */
export async function setKeepClipboard(on: boolean, now = Date.now()): Promise<boolean> {
  readSeq++; // a read still in flight must not undo this press
  const before = clipboardKeep.peek();
  const next: ClipKeep = on ? { keep: true, from: now } : { keep: false, from: before?.from ?? 0 };
  applyClipboardKeep(next);
  if (!on) clearClipboardHistory();
  try {
    await api.saveCoreSettings({ [CLIP_KEEP_KEY]: serializeClipKeep(next) });
    return true;
  } catch (e) {
    applyClipboardKeep(before ?? CLIP_KEEP_DEFAULT);
    failToast(e, { lead: "Mini could not save the clipboard history choice." });
    return false;
  }
}

/** Tests: forget what this module holds. */
export function __resetClipKeepForTests(): void {
  wired = false;
  readSeq = 0;
  clipboardKeep.value = null;
}
