// A backup the person brought ("Bring something in", frame/bringIn/), on its way to Settings, Restore from a backup. Kept in memory and taken once.
import { signal } from "@preact/signals";
import type { MissingApp } from "../api/client";

export const broughtBackup = signal<File | null>(null);
/** The waiting backup, and then none. */
export function takeBackup(): File | null {
  const file = broughtBackup.peek();
  if (file) broughtBackup.value = null;
  return file;
}

/** What a restore did, in words, with what is left to do: the workspaces to switch to and the apps to add. */
export interface RestoreResult { text: string; workspaces: { id: string; name: string }[]; missing: MissingApp[] }
/** A restore made on the first screen of setup, on its way to the same place in Settings, which shows what is left. Taken once. */
export const restoredInSetup = signal<RestoreResult | null>(null);
