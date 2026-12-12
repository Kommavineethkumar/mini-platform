// The data receipt, the shell's side: opening it (the palette's "Show today's data receipt") and the quiet end-of-day note
// "Your data receipt is ready", which shows once a day after 6 pm while the window is in front, only when the person turned it
// on (core setting `receipt.dailyNote`, off by default) and the lab `labs.receipt` is on. The note reads nothing: it only
// offers to open the receipt.
import { effect, signal } from "@preact/signals";
import { api } from "../api/client";
import { labReceipt } from "./labs";
import { localDay, noteDue } from "./receipt";
import { eventTaps, isAuxiliaryWindow, isRuntimeWindow, openCore, paletteOpen, readSetting, toast } from "./store";

export const NOTE_SETTING = "receipt.dailyNote";
export const NOTE_DAY_KEY = "mini.receipt.noteDay";
export const NOTE_TICK_MS = 5 * 60_000;

/** "Your data receipt is ready" once a day. Off until the person turns it on. */
export const receiptDailyNote = signal(false);

/** Open Settings › Privacy and data on the receipt. */
export function showReceipt(): void {
  paletteOpen.value = false;
  openCore("settings", "privacy", { row: "receipt" });
}

const local = typeof localStorage === "undefined" ? undefined : localStorage;
const lastDay = () => { try { return local?.getItem(NOTE_DAY_KEY) ?? null; } catch { return null; } };

/** Show the note if it is due now. Returns whether it showed. */
export function maybeNote(now = Date.now()): boolean {
  if (!noteDue({ on: labReceipt.peek() && receiptDailyNote.peek(), now, lastShownDay: lastDay() })) return false;
  if (typeof document !== "undefined" && (document.visibilityState === "hidden" || !document.hasFocus())) return false;
  try { local?.setItem(NOTE_DAY_KEY, localDay(now)); } catch { /* shown again later, at most */ }
  toast("Your data receipt is ready.", { icon: "check", action: "Show", onAction: showReceipt, ttl: 12_000 });
  return true;
}

/** Turn the end-of-day note on or off (Settings › Privacy and data). */
export async function setReceiptDailyNote(on: boolean, saveCore: (key: string, value: unknown) => Promise<void>): Promise<void> {
  await saveCore(NOTE_SETTING, on);
  receiptDailyNote.value = on;
}

async function pull() {
  try { receiptDailyNote.value = readSetting<unknown>((await api.coreSettings()) as Record<string, unknown>, NOTE_SETTING, false) === true; }
  catch { /* offline or an older host: stays off */ }
}

let wired = false;
let stopTimers: (() => void) | undefined;
/** Follow the setting and check for the note now and then. Idempotent; main window only. */
export function wireReceiptNote(): void {
  if (wired || isAuxiliaryWindow || isRuntimeWindow) return;
  wired = true;
  void pull();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.some((k) => typeof k === "string" && (k === "receipt" || k.startsWith("receipt.")))) void pull();
  });
  if (typeof window === "undefined") return;
  // The timer and the focus listener live only while the lab is on.
  stopTimers = effect(() => {
    if (!labReceipt.value) return;
    const tick = setInterval(() => { maybeNote(); }, NOTE_TICK_MS);
    const onFocus = () => { maybeNote(); };
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(tick); window.removeEventListener("focus", onFocus); };
  });
}

/** Tests only. */
export function __resetReceiptNoteForTests(): void { stopTimers?.(); stopTimers = undefined; wired = false; receiptDailyNote.value = false; }
