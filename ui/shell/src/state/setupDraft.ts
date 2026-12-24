import { signal } from "@preact/signals";

/** An app first-run setup has picked but not installed yet. The locked sidebar lists it with a download mark. */
export interface SetupApp {
  /** The catalog package id (a pending row is keyed by it). */
  id: string;
  name: string;
  /** An image URL for the icon, when the catalog carries one. */
  icon?: string;
  /** The kit glyph drawn when there is no image. */
  glyph?: string;
  /** `queued`: will download when setup finishes. `installing`: downloading now. Installed apps leave the draft. */
  state: "queued" | "installing";
}

/** What first-run setup has chosen so far, shown by the locked sidebar before any of it is applied. */
export interface SetupDraft {
  /** The personal workspace name as typed, before it is saved. Empty or missing: the saved name shows. */
  workspaceName?: string;
  /** Picked apps that are not installed yet, in sidebar order. */
  apps: SetupApp[];
}

/** Null outside first-run setup. Onboarding writes it; the sidebar only reads it. */
export const setupDraft = signal<SetupDraft | null>(null);

/** Merge a change into the draft (starting one when there is none). */
export function patchSetupDraft(patch: Partial<SetupDraft>): void {
  setupDraft.value = { apps: [], ...setupDraft.value, ...patch };
}

/** Drop the draft: setup finished, was skipped, or was left. */
export function clearSetupDraft(): void {
  setupDraft.value = null;
}

/** Setup's last screen, with the starter apps in: the sidebar beside it is a real one now, and opening something there is leaving setup. */
export const setupIsIn = signal(false);
