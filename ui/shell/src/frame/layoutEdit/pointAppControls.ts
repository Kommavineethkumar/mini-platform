// "Change it by pointing" inside app frames, changed in place (docs/design/mini-vision/settings.html#point: "only that part's settings
// open, in place"). A part an app named (pointFrame.ts) maps to one of the app's own settings. When that setting is a plain choice (a
// switch, or one of a list), the part's panel draws it as a live control: the person's press saves it through the same host route the
// app's settings page saves with (`PUT /api/v1/apps/{id}/settings`, one key), the host tells the app (`app.settings`, pushed to its
// frames as `settings`), so the app shows it at once, and Undo (the panel's button, or ⌘Z while it is open) saves the value before.
//
// A number changes in place only where Mini knows the range the app itself holds it to (`NUMBER_RANGES`: the Terminal's font size,
// the island's entries, Voice's speaking rate, the Browser's tab sleep): two buttons step it, one step a press, never past the app's
// own bounds, and the same Undo takes it back. Its value is also a field: a number typed there is saved only on Enter, held to the
// same bounds (the panel says when a bound held it), and Escape or leaving the field keeps the value as it was.
//
// Not live, so they still only open the app's settings on their row: other numbers, text and secrets (they need typing and checking), every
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
  if (reason === "labs") return `A Labs switch changes only in ${app} settings or Settings › Advanced › Labs, where it says what it does.`;
  if (reason === "theirs") return `Changes only in ${app} settings, because Mini cannot tell from its name alone what it decides.`;
  return `Changes only in ${app} settings, because it decides what is asked, sent, kept or shared.`;
}

/** How the panel draws a live app setting: a switch for a boolean, a list for one of several, a stepper for a number with a known range. */
export type AppControlKind = "switch" | "select" | "number";

/** A value the panel holds for an app's setting. */
export type AppValue = boolean | string | number;

/** The bounds an app holds a number to, and how far one press moves it. `max` is left out where the app sets no upper bound. */
export interface NumberRange { min: number; max?: number; step: number }

/**
 * Numbers of Mini's own apps that may step in place, with the bounds each app clamps to when it reads them. The host keeps no `min`
 * or `max` from a manifest, so they are named here, each from the app's own code; a number not listed stays a link.
 */
export const NUMBER_RANGES: Readonly<Record<string, Readonly<Record<string, NumberRange>>>> = {
  // apps/terminal/src/settings.ts FONT_MIN, FONT_MAX.
  "dev.mini.terminal": { fontSize: { min: 9, max: 32, step: 1 } },
  // apps/island/src/model/present.ts MAX_VISIBLE_LIMIT (clampVisible).
  "dev.mini.island": { maxVisible: { min: 1, max: 5, step: 1 } },
  // apps/voice/src/core/settings.ts: 0.5 to 2, 1 is normal speed.
  "dev.mini.voice": { rate: { min: 0.5, max: 2, step: 0.1 } },
  // apps/browser/src/state.ts: 0 or more minutes, 0 turns sleeping off.
  "dev.mini.browser": { sleepAfterMinutes: { min: 0, step: 1 } },
};

/** The range a number of this app steps within, or undefined when Mini does not know it. */
export function numberRange(appId: string, key: string | undefined): NumberRange | undefined {
  const byApp = Object.hasOwn(NUMBER_RANGES, appId) ? NUMBER_RANGES[appId] : undefined;
  return byApp && key && Object.hasOwn(byApp, key) ? byApp[key] : undefined;
}

/** Decimals a step needs, so 0.1 steps land on 1.1 and not 1.1000000000000001. */
const decimalsOf = (step: number): number => (String(step).split(".")[1] ?? "").length;

/** A number held to its range and rounded to its step's decimals. */
export function clampNumber(r: NumberRange, n: number): number {
  const lo = Math.max(r.min, n);
  const held = r.max === undefined ? lo : Math.min(r.max, lo);
  return Number(held.toFixed(decimalsOf(r.step)));
}

/** One press up (1) or down (-1) from `n`, never past the range. */
export const stepNumber = (r: NumberRange, n: number, dir: 1 | -1): number => clampNumber(r, n + dir * r.step);

/** A range in words: "9 to 32", or "0 or more" where the app sets no upper bound. */
export const rangeWords = (r: NumberRange): string => (r.max === undefined ? `${r.min} or more` : `${r.min} to ${r.max}`);

/**
 * What a typed number comes to: the value the app would hold it to (in its range, on its step's decimals), and which bound held it
 * when it was past one. Not a number at all (empty, letters, two numbers) is `ok: false` and nothing is saved.
 */
export type TypedNumber = { ok: true; value: number; held?: "min" | "max" } | { ok: false };

/** Read what the person typed into a number's field. A decimal comma is read as a point ("1,5" is 1.5). */
export function readTypedNumber(r: NumberRange, text: string): TypedNumber {
  const t = text.trim().replace(",", ".");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return { ok: false };
  const n = Number(t);
  if (!Number.isFinite(n)) return { ok: false };
  const value = clampNumber(r, n);
  if (n < r.min) return { ok: true, value, held: "min" };
  if (r.max !== undefined && n > r.max) return { ok: true, value, held: "max" };
  return { ok: true, value };
}

/** The line a typed number leaves under its row: why it was refused, or which bound held it. Empty when it went in as typed. */
export function typedWords(t: TypedNumber, r: NumberRange, title: string, app: string): string {
  if (!t.ok) return `${title} needs a number, ${rangeWords(r)}.`;
  if (t.held === "max") return `${app} takes ${title} up to ${t.value}, so it is ${t.value}.`;
  if (t.held === "min") return `${app} takes ${title} down to ${t.value}, so it is ${t.value}.`;
  return "";
}

/** The live control for an app's setting, or undefined when it only opens the app's settings. */
export function appControlKind(appId: string, s: Pick<AppSettingInfo, "type" | "options"> & SettingWords): AppControlKind | undefined {
  if (!labPointLive.value || heldReason(appId, s)) return undefined;
  if (s.type === "boolean") return "switch";
  if (s.type === "enum" && (s.options?.length ?? 0) >= 2) return "select";
  if (s.type === "number" && numberRange(appId, s.key)) return "number";
  return undefined;
}

/**
 * A value as the control holds it: a boolean for a switch, the option for a list (the default when nothing is saved), and a number
 * held to its range as the app reads it (the default when nothing usable is saved).
 */
export function controlValue(s: Pick<AppSettingInfo, "type" | "options" | "default">, raw: unknown, range?: NumberRange): AppValue {
  const v = raw === undefined || raw === null ? s.default : raw;
  if (s.type === "boolean") return v === true;
  if (s.type === "number") {
    const n = typeof v === "number" && Number.isFinite(v) ? v : typeof s.default === "number" ? s.default : (range?.min ?? 0);
    return range ? clampNumber(range, n) : n;
  }
  const str = typeof v === "string" ? v : "";
  return s.options?.includes(str) ? str : (s.options?.[0] ?? "");
}

/** The value an app's setting holds now, as its control shows it. */
export const appValueOf = (appId: string, s: AppSettingInfo, raw: unknown): AppValue => controlValue(s, raw, numberRange(appId, s.key));

/** A value's words, for Undo and what is said: On or Off, the option as the app's settings page shows it, or the number. */
export const valueWords = (v: AppValue): string => (typeof v === "boolean" ? (v ? "On" : "Off") : String(v));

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
async function save(appId: string, key: string, v: AppValue): Promise<boolean> {
  const panel = loadSeq;
  const cur = appPartValues.peek();
  if (cur?.appId === appId) appPartValues.value = { ...cur, saving: key };
  try {
    const now = await api.saveSettings(appId, { [key]: v });
    const after = appPartValues.peek();
    if (panel === loadSeq && after?.appId === appId) {
      const values = now && typeof now === "object" && !Array.isArray(now) ? (now as Record<string, unknown>) : { ...after.values, [key]: v };
      appPartValues.value = { appId, values, saving: null };
    }
    return true;
  } catch {
    const after = appPartValues.peek();
    if (panel === loadSeq && after?.appId === appId) appPartValues.value = { ...after, saving: null };
    return false;
  }
}

/**
 * The person changed an app's setting in the open panel. Saved through the app's own settings route; a second change to the same row
 * while the panel is open is the same Undo step, back to the value before the first. Resolves true when it was saved.
 */
export async function changeAppPartSetting(appId: string, appName: string, s: AppSettingInfo, v: AppValue): Promise<boolean> {
  const cur = appPartValues.peek();
  if (pointPhase.peek() !== "open" || cur?.appId !== appId || cur.saving || !appControlKind(appId, s)) return false;
  const was = appValueOf(appId, s, cur.values[s.key]);
  // A number is saved only as a value inside the app's own range, never one it would have to correct.
  const range = numberRange(appId, s.key);
  if (s.type === "number" && (typeof v !== "number" || !range || clampNumber(range, v) !== v)) return false;
  if (was === v) return false;
  // A save may outlive its panel. Reopening the same app starts a separate visit, including its Undo stack.
  const panel = loadSeq;
  const saved = await save(appId, s.key, v);
  if (panel !== loadSeq) return saved;
  if (!saved) {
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
const setByUndo = new WeakMap<PointChange, { now: AppValue }>();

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
async function undoAppSetting(appId: string, appName: string, s: AppSettingInfo, was: AppValue, mine: { now: AppValue }): Promise<boolean> {
  // A notice can start its own Undo after closing. Only use a read from the visit that requested it.
  const panel = loadSeq;
  const cur = appPartValues.peek();
  if (cur?.appId === appId) appPartValues.value = { ...cur, saving: s.key, note: undefined };
  let fresh: Record<string, unknown>;
  try {
    const got = await api.settings(appId);
    fresh = got && typeof got === "object" && !Array.isArray(got) ? (got as Record<string, unknown>) : {};
  } catch {
    if (panel !== loadSeq) return false;
    const after = appPartValues.peek();
    if (after?.appId === appId) appPartValues.value = { ...after, saving: null };
    note(appId, `Could not undo ${s.title} in ${appName}. Nothing changed.`);
    return false;
  }
  if (panel !== loadSeq) return false;
  const after = appPartValues.peek();
  if (after?.appId === appId) appPartValues.value = { appId, values: fresh, saving: null };
  const now = appValueOf(appId, s, fresh[s.key]);
  if (now === was) return true;
  if (now !== mine.now) {
    note(appId, `${s.title} was changed somewhere else since, so Undo left it at ${valueWords(now)}.`);
    return false;
  }
  if (await save(appId, s.key, was)) return true;
  if (panel === loadSeq) note(appId, `Could not undo ${s.title} in ${appName}. Nothing changed.`);
  return false;
}

/** Test hook. */
export function resetPointAppControlsForTests(): void { forgetAppPartValues(); }
