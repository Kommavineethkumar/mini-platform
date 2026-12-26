// What the person chose for "Right now" (state/now.ts): what the top bar shows, and what they pinned. Apart from what is running, so the
// "In progress" page and its order (state/inProgress.ts) read the same pins without the rest.
import { signal } from "@preact/signals";
import { NOW_DEFAULT, hideApp, keepInBar, moveGroup, readPrefs, showGroup, type NowGroup, type NowPrefs } from "./nowModel";
import { PREVIEW } from "./packPreview";

export const NOW_KEY = "mini.now.v1";
export const keptPrefs = (raw: string | null): NowPrefs => { try { return readPrefs(raw ? JSON.parse(raw) : null); } catch { return readPrefs(null); } };
const stored = (): NowPrefs => { try { return keptPrefs(localStorage.getItem(NOW_KEY)); } catch { return readPrefs(null); } };
/** On this device, the same in every window of Mini. */
export const nowPrefs = signal<NowPrefs>(stored());
function save(next: NowPrefs): void {
  nowPrefs.value = next;
  if (PREVIEW) return;
  try { localStorage.setItem(NOW_KEY, JSON.stringify(next)); } catch { /* private mode: until this window closes */ }
}
export const setNow = (patch: Partial<Pick<NowPrefs, "most" | "icons" | "soon">>): void => save({ ...nowPrefs.peek(), ...patch });
export const setGroupShown = (g: NowGroup, on: boolean): void => save(showGroup(nowPrefs.peek(), g, on));
export const setGroupPlace = (g: NowGroup, to: number): void => save(moveGroup(nowPrefs.peek(), g, to));
export const setAppHidden = (appId: string, on: boolean): void => save(hideApp(nowPrefs.peek(), appId, on));
export const setKept = (key: string, on: boolean): void => save(keepInBar(nowPrefs.peek(), key, on));
export const resetNow = (): void => save({ ...NOW_DEFAULT, pins: nowPrefs.peek().pins });
