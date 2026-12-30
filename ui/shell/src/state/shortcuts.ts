// Settings › Shortcuts and the Hyper key, the live half (the pure half is shortcutsModel.ts): the person's keys (core
// setting `shortcuts`), the key dispatch the frame's handler asks first, Caps Lock as Hyper inside this window, and
// whether the Hyper map is lit. Only keys change here: a chord runs the same command the bar runs, under the same rules.
import { computed, effect, signal } from "@preact/signals";
import { platformKind } from "@mini/kit";
import { api } from "../api/client";
import { runCommandSoon } from "../frame/commandsLoader";
import { labHyper } from "./labSignals";
import { labSayIt, labWidgetGlance } from "./labs";
import {
  bindings, chordFromEvent, chordHints, dispatchFor, formatChord, EMPTY_PREFS, hyperHeld, isModifierKey, osOf, parsePrefs, serializePrefs, SHORTCUTS_KEY,
  bindingOf, canonical, platformKeys, isSpaceKey, REOPEN_PANE, SAY_COMMAND_KEY, WIDGET_GLANCE, type Binding, type Os, type ShortcutPrefs,
} from "./shortcutsModel";
import { spaceCount } from "./spaceCount";
import { protection, showsLock } from "./lock";
import { eventTaps, openView, pressLauncherRow, readSetting, failToast } from "./store";

export const shortcutOs: Os = osOf(platformKind());

export const shortcutPrefs = signal<ShortcutPrefs>(EMPTY_PREFS);
/** True once the saved keys are in `shortcutPrefs`: before that the defaults there may not be the person's. */
export const shortcutPrefsRead = signal(false);
/** True while the Shortcuts page records a chord: no key runs anything then. */
export const recordingChord = signal(false);
/** Caps Lock is down in this window (only counted while "Caps Lock is Hyper" is on). */
export const capsDown = signal(false);
/** Hyper is held (⌃⌥⇧⌘, or Caps Lock when it is Hyper) long enough to light the map. */
export const hyperHeldLit = signal(false);
/** A launcher row the person asked a key for from its Actions menu: Settings › Shortcuts lists it and records one. Taken once. */
export const rowWantsKey = signal<string | null>(null);
/** The page's "Hold Hyper" button is pressed. */
export const mapButtonHeld = signal(false);
/** The page's "Keep the map lit": the map stays on while the Shortcuts page is open. */
export const mapKeepLit = signal(false);

/** Every chord in use now. The keys of Widgets at a glance and of spoken commands are ones only while those are on, and those of the spaces while there are two: before that the press is the app's or the page's. */
export const activeBindings = computed<Binding[]>(() => {
  const all = bindings(shortcutPrefs.value.overrides, { os: shortcutOs, hyper: labHyper.value });
  const glance = labWidgetGlance.value, say = labSayIt.value, spaced = spaceCount.value > 1;
  return glance && say && spaced ? all : all.filter((b) => (glance || b.cmd !== WIDGET_GLANCE) && (say || b.cmd !== SAY_COMMAND_KEY) && (spaced || !isSpaceKey(b.cmd)));
});
/** Caps Lock counts as Hyper: the lab is on and the person turned the switch on. */
export const capsIsHyper = computed(() => labHyper.value && shortcutPrefs.value.capsHyper);
/** Draw the Hyper map over the window. */
export const hyperMapLit = computed(() => labHyper.value && (hyperHeldLit.value || mapButtonHeld.value || mapKeepLit.value));

export async function loadShortcutPrefs(): Promise<void> {
  const s = await api.coreSettings().catch(() => null);
  if (!s) return;
  const next = parsePrefs(readSetting<unknown>(s as Record<string, unknown>, SHORTCUTS_KEY, null));
  if (JSON.stringify(next) !== JSON.stringify(shortcutPrefs.peek())) shortcutPrefs.value = next;
  shortcutPrefsRead.value = true;
}

/** Keep `p` and store it under its own key; on failure the earlier keys come back and a toast says why. */
export async function saveShortcutPrefs(p: ShortcutPrefs): Promise<boolean> {
  const before = shortcutPrefs.peek();
  shortcutPrefs.value = p;
  try { await api.saveCoreSettings({ [SHORTCUTS_KEY]: serializePrefs(p) }); return true; }
  catch (e) { shortcutPrefs.value = before; failToast(e); return false; }
}

/** Told the command a key press ran (a moved key or a Hyper chord), after it runs: first-run hints retire on it (state/firstHints.ts). */
export const keyRunTaps = new Set<(cmd: string) => void>();
export const tapKeyRun = (cmd: string): void => { for (const t of keyRunTaps) t(cmd); };

/** Is `chord` the key Reopen closed pane comes with? The apps that have tabs use it for a tab (frame/runKeys.ts). */
export const isReopenKey = (chord: string | null): boolean => chord !== null && chord === canonical(platformKeys(shortcutOs)[REOPEN_PANE] ?? "", shortcutOs);

/** Run what a chord is bound to: a shell command, `open:<appId>` to open that app, or `row:<id>` to press that row of the launcher. */
export function runBinding(cmd: string): void {
  if (cmd.startsWith("open:")) { openView({ appId: cmd.slice(5) }); return; }
  if (cmd.startsWith("row:")) { if (!showsLock(protection.peek())) pressLauncherRow(cmd.slice(4)); return; }
  runCommandSoon(cmd);
}

/**
 * The frame asks this first for every key press. "run": a moved key or a Hyper chord ran (the press is the shell's now).
 * "pass": a default key whose action has moved away, so the shell leaves the press to the page. "default": the shell's
 * own handler decides, as before.
 * `tabs`: the Browser is in front, and Reopen on its own key is its tabs' there, as in other browsers.
 * `only`: the commands the asking window runs this way (a window of its own runs few); any other key is left as it was.
 */
export function shortcutKey(e: KeyboardEvent, only?: ReadonlySet<string>, tabs = false): "run" | "pass" | "default" {
  if (recordingChord.peek() || e.isComposing || e.defaultPrevented || isModifierKey(e)) return "default";
  // AltGr types a character on many keyboards (Windows reports it as Ctrl+Alt): never a chord, so the character is typed.
  if (e.getModifierState?.("AltGraph")) return "default";
  // Windows types a character from Alt and numpad digits (Alt+0233): `eventKey` reads those as the digit row, so without this
  // the Alt+1..9 jumps would run in the middle of typing one.
  if (e.altKey && /^Numpad\d$/.test(e.code ?? "")) return "default";
  const chord = chordFromEvent(e, shortcutOs, capsIsHyper.peek() && capsDown.peek());
  const d = dispatchFor(chord, activeBindings.peek(), shortcutOs);
  if (only && !(d.kind === "run" && only.has(d.cmd))) return "default";
  if (tabs && isReopenKey(chord) && d.kind === "run" && d.cmd === REOPEN_PANE) return "default";
  if (d.kind === "run") {
    e.preventDefault(); e.stopPropagation();
    if (!e.repeat) { runBinding(d.cmd); tapKeyRun(d.cmd); } // a held key repeats: one press, one action
    return "run";
  }
  return d.kind;
}

/** A Hyper chord an app frame forwarded (`shell.hyper`, the physical key's code): run what it is bound to, if anything. */
export function runForwardedHyper(code: string): boolean {
  if (!labHyper.peek() || recordingChord.peek()) return false;
  const chord = chordFromEvent({ key: "", code, ctrlKey: true, altKey: true, shiftKey: true, metaKey: true }, shortcutOs);
  const d = dispatchFor(chord, activeBindings.peek(), shortcutOs);
  if (d.kind !== "run") return false;
  runBinding(d.cmd);
  tapKeyRun(d.cmd);
  return true;
}

/** A reserved combo an app frame forwarded (`shell.key`): false when its action has moved to another key. */
export function shellKeyStillBound(combo: string): boolean {
  const chord = canonical(combo, shortcutOs);
  return !chord || dispatchFor(chord, activeBindings.peek(), shortcutOs).kind === "default";
}

/** Each command's chord as the person has it now; reading it in a render re-runs that render when a binding changes. */
export const activeChordHints = computed(() => chordHints(activeBindings.value));

/** A command's key as a hint beside its name ("⌃⌘N"), or undefined with none. Reading it in a render redraws it when a key is moved. */
export const chordLabel = (cmd: string): string | undefined => {
  const chord = activeChordHints.value.get(cmd);
  return chord ? formatChord(chord, shortcutOs) : undefined;
};

/** A command's key now (its "key" slot), or null when it has none. */
export const keyFor = (cmd: string): string | null => bindingOf(shortcutPrefs.peek().overrides, cmd, "key", { os: shortcutOs, hyper: labHyper.peek() });

/** `keyFor` for something drawn on screen: reading it in a render draws it again when the person moves the key. Undefined with none. */
export const keyShown = (cmd: string): string | undefined => bindingOf(shortcutPrefs.value.overrides, cmd, "key", { os: shortcutOs, hyper: labHyper.value }) ?? undefined;

// ---------------------------------------------------------------- holding Hyper

const LIGHT_AFTER_MS = 350;
let lightTimer: ReturnType<typeof setTimeout> | undefined;
function holding(on: boolean): void {
  if (!on) { clearTimeout(lightTimer); lightTimer = undefined; hyperHeldLit.value = false; return; }
  if (hyperHeldLit.peek() || lightTimer) return;
  // A short wait, so typing a Hyper chord quickly does not flash the map.
  lightTimer = setTimeout(() => { lightTimer = undefined; hyperHeldLit.value = true; }, LIGHT_AFTER_MS);
}

// Switching this Lab off retires a physical hold, even if no keyup reaches this window while it is off.
effect(() => { if (!labHyper.value) holding(false); });

/** Follow Caps Lock and the four modifiers on this window's keyboard. Exported for tests. */
export function onHyperKey(e: KeyboardEvent): void {
  if (e.code === "CapsLock" || e.key === "CapsLock") capsDown.value = e.type === "keydown";
  if (!labHyper.peek()) { holding(false); return; }
  const held = hyperHeld(e) || (capsIsHyper.peek() && capsDown.peek());
  // Holding ⌥ alone is never Hyper: it belongs to Copy as call.
  holding(held && (e.type === "keyup" || isModifierKey(e)));
}

let wired = false;
/** Load the keys, follow changes from other windows, and watch for Hyper. Idempotent. */
export function wireShortcuts(): void {
  if (wired) return;
  wired = true;
  void loadShortcutPrefs();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.some((k) => k === SHORTCUTS_KEY || (typeof k === "string" && k.startsWith(`${SHORTCUTS_KEY}.`)))) void loadShortcutPrefs();
  });
  if (typeof window === "undefined") return;
  window.addEventListener("keydown", onHyperKey, true);
  window.addEventListener("keyup", onHyperKey, true);
  // Leaving the window (or an app frame taking the keyboard) ends a hold: no keyup comes back here.
  window.addEventListener("blur", () => { capsDown.value = false; holding(false); });
}

/** Test hook. */
export function resetShortcutsForTest(): void {
  shortcutPrefs.value = EMPTY_PREFS;
  shortcutPrefsRead.value = false;
  recordingChord.value = false;
  rowWantsKey.value = null;
  capsDown.value = false;
  mapButtonHeld.value = false;
  mapKeepLit.value = false;
  holding(false);
}
