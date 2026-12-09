// "Change it by pointing" inside app frames, changed in place (docs/design/mini-vision/settings.html#point: "only that part's settings
// open, in place"). A part an app named (pointFrame.ts) maps to one of the app's own settings. When that setting is a plain choice (a
// switch, or one of a list), the part's panel draws it as a live control: the person's press saves it through the same host route the
// app's settings page saves with (`PUT /api/v1/apps/{id}/settings`, one key), the host tells the app (`app.settings`, pushed to its
// frames as `settings`), so the app shows it at once, and Undo (the panel's button, or ⌘Z while it is open) saves the value before.
//
// Not live, so they still only open the app's settings on their row: numbers, text and secrets (they need typing and checking), and
// every setting of the Agent, whose settings decide what it may do on its own (Default mode can give it full access). Nothing here
// runs without a press in the open panel.
import { signal } from "@preact/signals";
import { api } from "../../api/client";
import { announce } from "../../state/announce";
import { labPointLive } from "../../state/labSignals";
import { pointPhase, pointUndo } from "./point";
import type { AppSettingInfo } from "./pointFrame";

/** Apps whose settings never change from the panel: they open on their row in the app's settings, as before. */
export const NOT_LIVE_APPS: ReadonlySet<string> = new Set(["dev.mini.agent"]);

/** How the panel draws a live app setting: a switch for a boolean, a list for one of several. */
export type AppControlKind = "switch" | "select";

/** The live control for an app's setting, or undefined when it only opens the app's settings. */
export function appControlKind(appId: string, s: Pick<AppSettingInfo, "type" | "options">): AppControlKind | undefined {
  if (!labPointLive.value || NOT_LIVE_APPS.has(appId)) return undefined;
  if (s.type === "boolean") return "switch";
  if (s.type === "enum" && (s.options?.length ?? 0) >= 2) return "select";
  return undefined;
}

/** A value as the control holds it: a boolean for a switch, the option for a list (the default when nothing is saved). */
export function controlValue(s: Pick<AppSettingInfo, "type" | "options" | "default">, raw: unknown): boolean | string {
  const v = raw === undefined || raw === null ? s.default : raw;
  if (s.type === "boolean") return v === true;
  const str = typeof v === "string" ? v : "";
  return s.options?.includes(str) ? str : (s.options?.[0] ?? "");
}

/** A value's words, for Undo and what is said: On or Off, or the option as the app's settings page shows it. */
export const valueWords = (v: boolean | string): string => (typeof v === "boolean" ? (v ? "On" : "Off") : v);

/** The open panel's app, its current values (as the host reports them), and the key being saved now. */
export interface AppPartValues { appId: string; values: Record<string, unknown>; saving: string | null }
export const appPartValues = signal<AppPartValues | null>(null);

let loadSeq = 0;
/** Read the app's current settings for the panel that just opened. Until they arrive the row stays a link. */
export function loadAppPartValues(appId: string): Promise<void> {
  const n = ++loadSeq;
  appPartValues.value = null;
  return api.settings(appId).then(
    (values) => { if (n === loadSeq && values && typeof values === "object") appPartValues.value = { appId, values, saving: null }; },
    () => { /* the row stays a link that opens the app's settings */ },
  );
}

/** The panel closed: forget the values (a later panel reads them again). */
export function forgetAppPartValues(): void { loadSeq++; appPartValues.value = null; }

/** Save one key and take the host's answer as the values now. False (and nothing changes) when the host refused. */
async function save(appId: string, key: string, v: boolean | string): Promise<boolean> {
  const cur = appPartValues.peek();
  if (cur?.appId === appId) appPartValues.value = { ...cur, saving: key };
  try {
    const now = await api.saveSettings(appId, { [key]: v });
    const after = appPartValues.peek();
    if (after?.appId === appId) {
      const values = now && typeof now === "object" && !Array.isArray(now) ? (now as Record<string, unknown>) : { ...after.values, [key]: v };
      appPartValues.value = { appId, values, saving: null };
    }
    return true;
  } catch {
    const after = appPartValues.peek();
    if (after?.appId === appId) appPartValues.value = { ...after, saving: null };
    return false;
  }
}

/**
 * The person changed an app's setting in the open panel. Saved through the app's own settings route; a second change to the same row
 * while the panel is open is the same Undo step, back to the value before the first. Resolves true when it was saved.
 */
export async function changeAppPartSetting(appId: string, appName: string, s: AppSettingInfo, v: boolean | string): Promise<boolean> {
  const cur = appPartValues.peek();
  if (pointPhase.peek() !== "open" || cur?.appId !== appId || cur.saving || !appControlKind(appId, s)) return false;
  const was = controlValue(s, cur.values[s.key]);
  if (was === v) return false;
  if (!(await save(appId, s.key, v))) {
    announce(`${appName} did not take ${s.title}. Nothing changed.`, { key: "point" });
    return false;
  }
  const key = `app:${appId}/${s.key}`;
  // Only while the same panel is still open: Undo belongs to the panel.
  if (pointPhase.peek() === "open" && appPartValues.peek()?.appId === appId) {
    const stack = pointUndo.peek();
    if (stack.at(-1)?.key !== key) {
      pointUndo.value = [...stack, {
        key, title: s.title, was: valueWords(was),
        restore: () => { void save(appId, s.key, was).then((ok) => { if (!ok) announce(`Could not undo ${s.title} in ${appName}.`, { key: "point" }); }); },
      }];
    }
  }
  announce(`${s.title}: ${valueWords(v)}.`, { key: "point" });
  return true;
}

/** Test hook. */
export function resetPointAppControlsForTests(): void { forgetAppPartValues(); }
