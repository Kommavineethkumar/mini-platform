// A backup the person brought (pages/bring), on its way to Settings, Restore from a backup. Kept in memory and taken once.
import { signal } from "@preact/signals";

export const broughtBackup = signal<File | null>(null);
/** The waiting backup, and then none. */
export function takeBackup(): File | null {
  const file = broughtBackup.peek();
  if (file) broughtBackup.value = null;
  return file;
}
