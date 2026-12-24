// What the inbox keeps in the core settings for this person on this computer (what is muted, what is snoozed, what the bell counts), so
// every window has it. No import of the inbox here: the inbox reads these.
import { signal, type Signal } from "@preact/signals";
import type { MiniEvent } from "@mini/types";
import { api } from "../api/client";
import { eventTaps, failToast, readSetting } from "./store";

export interface Kept<T> {
  now: Signal<T>;
  /** Changes it, and puts it back when it could not be kept. */
  save(next: T): Promise<boolean>;
  /** Follow the setting, in this window and from others. Safe to call again. */
  wire(): void;
}

/** `parse` reads what is stored, and gives the value to start with for `undefined`. */
export function keptSetting<T>(key: string, parse: (raw: unknown) => T, failed: string): Kept<T> {
  const now = signal<T>(parse(undefined));
  let changes = 0, wired = false;
  const load = async (): Promise<void> => {
    const at = changes;
    try {
      const read = parse(readSetting<unknown>(await api.coreSettings() as Record<string, unknown>, key, undefined));
      if (at === changes) now.value = read; // a choice made while this was read is newer
    } catch { /* offline: keep what is there */ }
  };
  return {
    now,
    async save(next) {
      const was = now.peek(), at = ++changes;
      now.value = next;
      try { await api.saveCoreSettings({ [key]: next }); return true; }
      catch (e) {
        if (at === changes) now.value = was;
        failToast(e, { lead: failed });
        return false;
      }
    },
    wire() {
      if (wired) return;
      wired = true;
      void load();
      eventTaps.add((ev: MiniEvent) => {
        if (ev.type !== "settings.changed") return;
        const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
        if (!keys.length || keys.includes(key)) void load();
      });
    },
  };
}
