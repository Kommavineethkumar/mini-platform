import type { PtyApi, PtyKeepMode } from "@mini/sdk";

/** What syncing the Keep-terminals setting to the host came to. */
export type KeepSync = { ok: true; mode: PtyKeepMode; changed: boolean } | { ok: false; error: string };

/**
 * The setting lives in this app's settings, but whether shells outlive Mini is decided at quit time by the host, with
 * this app maybe closed. So the host keeps its own copy (the profile's `keep-shells` file), and this makes it match.
 * Nothing is written when it already matches, or when `MINI_KEEP_SHELLS=1` forces it on for this run.
 */
export async function syncKeepShells(pty: Pick<PtyApi, "keep" | "setKeep">, wanted: PtyKeepMode): Promise<KeepSync> {
  try {
    const now = await pty.keep();
    if (now.forcedByEnvironment || now.mode === wanted) return { ok: true, mode: now.mode, changed: false };
    if (wanted !== "off" && !now.available) return { ok: false, error: "Terminals cannot be kept after quitting on this system." };
    const set = await pty.setKeep(wanted);
    return { ok: true, mode: set.mode, changed: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
