// Autosave (the Editor's `autosave` setting, off unless the person turns it on): the rules, with no imports.
// An autosave is the ordinary Save, run for the person a moment after they stop typing. It writes only what Save would
// write without asking anything: a file that is already in the folder, has unsaved edits, and has not changed on disk
// since the Editor loaded it. An untitled draft needs a name, and a file that changed or went away on disk needs a decision, so they
// wait for the person. Save itself reads the file again just before it writes and refuses when the text is not what was loaded.

/** How long after the last edit an autosave waits. */
export const AUTOSAVE_PAUSE_MS = 1500;

/** What autosave needs to know about a tab (App.tsx `Tab`). */
export interface AutosaveTab { kind: "text" | "binary" | "large"; dirty: boolean; draft?: boolean; unavailable?: boolean; external?: boolean; missing?: boolean }

export type AutosaveHold = "off" | "no-file" | "untitled" | "changed-on-disk" | "missing" | "failed" | "clean";

/**
 * Why `tab` is not autosaved now, or null when it may be. `failed`: the last autosave of this file did not work, so the
 * Editor does not try again (and show the same error again) after every pause; a Save that works clears it.
 */
export function autosaveHold(on: boolean, tab: AutosaveTab | undefined, failed: boolean): AutosaveHold | null {
  if (!on) return "off";
  if (tab?.kind !== "text" || tab.unavailable) return "no-file";
  if (tab.draft) return "untitled";
  if (tab.missing) return "missing";
  if (tab.external) return "changed-on-disk";
  if (failed) return "failed";
  if (!tab.dirty) return "clean";
  return null;
}

/** One wait per file: `touch` on every edit starts it again, and `run` is called once the edits pause. */
export class Autosaver {
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  constructor(private run: (path: string) => void, private pauseMs: number = AUTOSAVE_PAUSE_MS) {}

  touch(path: string): void {
    this.cancel(path);
    this.timers.set(path, setTimeout(() => { this.timers.delete(path); this.run(path); }, this.pauseMs));
  }
  cancel(path: string): void {
    const t = this.timers.get(path);
    if (t !== undefined) { clearTimeout(t); this.timers.delete(path); }
  }
  clear(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}
