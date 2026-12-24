// What this person muted in the inbox: kept in the core settings (inboxMuteLogic.ts has the rules), so every window has it. No
// import of the inbox here: the inbox reads this.
import { signal } from "@preact/signals";
import type { MiniEvent } from "@mini/types";
import { api } from "../api/client";
import { MUTES_KEY, muteKey, parseMutes, withMute, withoutMute, type Mute } from "./inboxMuteLogic";
import { eventTaps, failToast, readSetting, toast } from "./store";

export const mutes = signal<Mute[]>([]);

let changes = 0;
async function load(): Promise<void> {
  const at = changes;
  try {
    const kept = parseMutes(readSetting<unknown>(await api.coreSettings() as Record<string, unknown>, MUTES_KEY, []));
    if (at === changes) mutes.value = kept; // a choice made while this was read is newer
  } catch { /* offline: keep what is there */ }
}

/** Changes the list, and puts it back when it could not be kept. */
async function save(next: Mute[]): Promise<boolean> {
  const was = mutes.peek(), at = ++changes;
  mutes.value = next;
  try { await api.saveCoreSettings({ [MUTES_KEY]: next }); return true; }
  catch (e) {
    if (at === changes) mutes.value = was;
    failToast(e, { lead: "Could not change what is muted. " });
    return false;
  }
}

export const isMuted = (m: Mute | null): boolean => !!m && mutes.value.some((x) => muteKey(x) === muteKey(m));

export async function mute(m: Mute): Promise<void> {
  if (!await save(withMute(mutes.peek(), m))) return;
  toast(`Muted ${m.title}. What is given to you still shows.`, { icon: "mute", action: "Undo", undo: true, onAction: () => { void unmute(muteKey(m)); } });
}

export const unmute = (key: string): Promise<boolean> => save(withoutMute(mutes.peek(), key));

let wired = false;
/** Follow the setting, in this window and from others. Safe to call again. */
export function wireMutes(): void {
  if (wired) return;
  wired = true;
  void load();
  eventTaps.add((ev: MiniEvent) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.includes(MUTES_KEY)) void load();
  });
}
