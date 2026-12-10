// "Change it by pointing" inside app frames, changed in place (docs/design/mini-vision/settings.html#point: "only that part's settings
// open, in place"). A part an app named (pointFrame.ts) maps to one of the app's own settings. When that setting is a plain choice (a
// switch, or one of a list), the part's panel draws it as a live control: the person's press saves it through the same host route the
// app's settings page saves with (`PUT /api/v1/apps/{id}/settings`, one key), the host tells the app (`app.settings`, pushed to its
// frames as `settings`), so the app shows it at once, and Undo (the panel's button, or ⌘Z while it is open) saves the value before.
//
// Not live, so they still only open the app's settings on their row: numbers, text and secrets (they need typing and checking), every
// setting of the Agent, whose settings decide what it may do on its own (Default mode can give it full access), and any other app's
// setting that decides what is asked, sent, kept or shared, or turns on a lab (`heldReason`). Nothing here runs without a press in the
// open panel, and Undo first reads what is saved now: a value changed somewhere else since is left as it is, and the panel says so.
import { signal } from "@preact/signals";
import { api } from "../../api/client";
import { announce } from "../../state/announce";
import { labPointLive } from "../../state/labSignals";
import { pointPhase, pointUndo, type PointChange } from "./point";
import type { AppSettingInfo } from "./pointFrame";

/** Apps whose settings never change from the panel: they open on their row in the app's settings, as before. */
export const NOT_LIVE_APPS: ReadonlySet<string> = new Set(["dev.mini.agent"]);

/**
 * Settings of Mini's own apps that are a plain choice but decide what is asked, sent, kept or shown to others. Named here as well as
 * caught by their words (`GUARD_WORDS`), so a reworded description cannot make one live. The host passes a manifest's settings with a
 * fixed shape, so an app cannot mark them itself yet.
 */
export const HELD_SETTINGS: Readonly<Record<string, readonly string[]>> = {
  // searchEngine: which company every search typed in the address bar is sent to.
  "dev.mini.browser": ["blockThirdPartyCookies", "askBeforeEngineSwitch", "searchEngine"],
  "dev.mini.dashboard": ["inlineApprovals"],
  // copyOnSelect: whether a selection reaches the clipboard, where any app can read it.
  "dev.mini.terminal": ["pasteGuard", "persistHistory", "copyOnSelect"],
  // showTopbarActivities: whether what the top bar shows is also shown on a paired phone.
  "dev.mini.remote": ["requestDetails", "showTopbarActivities"],
  // noiseGate: when the microphone counts the person as talking.
  "dev.mini.voice": ["autoSend", "wake", "afterReply", "noiseGate"],
};

/**
 * Words in a setting's title or description that mark it as deciding what an app may ask, send, keep, share or reach. Any app, ours or
 * not: a setting worded with one of these only opens the app's settings, where it is read in full. A false match only costs a link.
 */
export const GUARD_WORDS = /\b(ask|asks|asked|asking|confirm\w*|approv\w*|allow\w*|block\w*|permission\w*|send\w*|sent|shar\w*|everyone|remember\w*|keep|keeps|kept|privacy|private|cookies?|agents?|bots?|passwords?|secrets?|history|requests?|listen\w*|microphone|camera|location|delete\w*|forget\w*|upload\w*|sync\w*|organi[sz]ation\w*|access)\b/i;

/** Mini's own apps: their settings were read one by one for this lab (`HELD_SETTINGS`). No other app's were. */
export const isMiniApp = (appId: string): boolean => appId.startsWith("dev.mini.");

/**
 * Why an app's plain choice still only opens its settings: the Agent's, a Labs switch, one that guards what leaves or is kept, or one
 * of an app that is not Mini's own ("theirs"). Such an app writes its own titles, so "Tidy mode" may share a board and no word list
 * would know; its settings change on its settings page, where the whole page is read.
 */
export type HeldReason = "agent" | "labs" | "guard" | "theirs";

type SettingWords = Partial<Pick<AppSettingInfo, "key" | "title" | "description">>;

/** Why this setting is held back from changing in place, or undefined when nothing holds it. */
export function heldReason(appId: string, s: SettingWords): HeldReason | undefined {
  if (NOT_LIVE_APPS.has(appId)) return "agent";
  if (s.key && /^labs[A-Z]/.test(s.key)) return "labs";
  if (s.key && HELD_SETTINGS[appId]?.includes(s.key)) return "guard";
  if (GUARD_WORDS.test(`${s.title ?? ""} ${s.description ?? ""}`)) return "guard";
  if (!isMiniApp(appId)) return "theirs";
  return undefined;
}

/** The panel's line for a held setting: where it changes, and why only there. */
export function heldWords(reason: HeldReason, app: string): string {
  if (reason === "agent") return `Changes only in ${app} settings, because it decides what the Agent may do.`;
  if (reason === "labs") return `A Labs switch changes only in ${app} settings or Settings › Labs, where it says what it does.`;
  if (reason === "theirs") return `Changes only in ${app} settings, because Mini cannot tell from its name alone what it decides.`;
  return `Changes only in ${app} settings, because it decides what is asked, sent, kept or shared.`;
}

/** How the panel draws a live app setting: a switch for a boolean, a list for one of several. */
export type AppControlKind = "switch" | "select";

/** The live control for an app's setting, or undefined when it only opens the app's settings. */
export function appControlKind(appId: string, s: Pick<AppSettingInfo, "type" | "options"> & SettingWords): AppControlKind | undefined {
  if (!labPointLive.value || heldReason(appId, s)) return undefined;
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

/** The open panel's app, its current values (as the host reports them), the key being saved now, and a line about the last Undo. */
export interface AppPartValues { appId: string; values: Record<string, unknown>; saving: string | null; note?: string }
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
    const top = stack.at(-1);
    const set = top?.key === key ? setByUndo.get(top) : undefined;
    if (set) set.now = v;
    else {
      const mine = { now: v };
      const step: PointChange = { key, title: s.title, was: valueWords(was), restore: () => undoAppSetting(appId, appName, s, was, mine) };
      setByUndo.set(step, mine);
      pointUndo.value = [...stack, step];
    }
  }
  announce(`${s.title}: ${valueWords(v)}.`, { key: "point" });
  return true;
}

/** For each Undo step, the value the panel saved last on its row: Undo puts the old value back only while that is still what is saved. */
const setByUndo = new WeakMap<PointChange, { now: boolean | string }>();

/** Say something about the last Undo on the open panel (shown under its row) and to screen readers. */
function note(appId: string, line: string): void {
  const cur = appPartValues.peek();
  if (cur?.appId === appId) appPartValues.value = { ...cur, note: line };
  announce(line, { key: "point" });
}

/**
 * Undo one app setting: read what the host holds now first. Still the value the panel saved: put back the one before. Already back:
 * nothing to save. Anything else (changed in the app's settings, by the app, or on another device since): leave it and say so. A read
 * or a save that fails changes nothing. Resolves true when the setting is back to the value before.
 */
async function undoAppSetting(appId: string, appName: string, s: AppSettingInfo, was: boolean | string, mine: { now: boolean | string }): Promise<boolean> {
  const cur = appPartValues.peek();
  if (cur?.appId === appId) appPartValues.value = { ...cur, saving: s.key, note: undefined };
  let fresh: Record<string, unknown>;
  try {
    const got = await api.settings(appId);
    fresh = got && typeof got === "object" && !Array.isArray(got) ? (got as Record<string, unknown>) : {};
  } catch {
    const after = appPartValues.peek();
    if (after?.appId === appId) appPartValues.value = { ...after, saving: null };
    note(appId, `Could not undo ${s.title} in ${appName}. Nothing changed.`);
    return false;
  }
  const after = appPartValues.peek();
  if (after?.appId === appId) appPartValues.value = { appId, values: fresh, saving: null };
  const now = controlValue(s, fresh[s.key]);
  if (now === was) return true;
  if (now !== mine.now) {
    note(appId, `${s.title} was changed somewhere else since, so Undo left it at ${valueWords(now)}.`);
    return false;
  }
  if (await save(appId, s.key, was)) return true;
  note(appId, `Could not undo ${s.title} in ${appName}. Nothing changed.`);
  return false;
}

/** Test hook. */
export function resetPointAppControlsForTests(): void { forgetAppPartValues(); }
