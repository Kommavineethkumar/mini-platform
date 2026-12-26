// Settings › General › Changed from default: which settings differ from how Mini came, what each is now and was, and the setter that
// puts it back. Read and written through the same signals and setters as the settings' own rows, so nothing here keeps a copy.
// Only settings with one known default are here: NOT_LISTED says in plain words what is not.
import { SPOKEN_COMMANDS_KEY } from "../../state/labSignals";
import { voiceAvailable } from "../../frame/voice/start";
import { fontOptions, getTextFont, setTextFont, type TextFont } from "@mini/kit";
import { DEFAULT_SHORTCUT, detectPlatform, shortcutLabel } from "@mini/sdk/shortcut";
import { api } from "../../api/client";
import { backgroundNow, coreNow, coreRead, keepCore, loadSettingFacts } from "../../frame/palette/settingFacts";
import { SETTINGS } from "../../frame/palette/settingRows";
import type { SettingEntry } from "../../frame/palette/settingWords";
import { colorFilterPref, isColorFilter, setColorFilter, setIconPack, setTargets, targetsPref, type ColorFilter, type Targets } from "../../state/appearance";
import { rowHere } from "../../state/desktopWords";
import { loadCommands } from "../../frame/commandsLoader";
import { setTipsOff, tipsOff } from "../../state/firstHints";
import { gesturePrefs, saveGestures } from "../../state/gestures";
import { GESTURE_DEFAULTS, PRESSES, STEP_CHOICES, SWIPES, pressOf, setPress, setSwipe, swipeOf, type StepTarget } from "../../state/gesturesModel";
import { GLASS_DEFAULTS, lookPref, setLook, type Look } from "../../state/glass";
import { DEFAULT_ICON_PACK, ICON_PACKS, iconPack, type IconPack } from "../../state/iconPacks";
import { BELL_KEY } from "../../state/inboxBell";
import { LAYOUT_MODES, layoutMode, setLayoutMode, type LayoutMode } from "../../state/layoutMode";
import { DETAILS_KEY, DND_MIRROR_KEY } from "../../state/notificationsLogic";
import { isDesktop } from "../../state/popWindows";
import { labHyper } from "../../state/labs";
import { saveShortcutPrefs, shortcutOs, shortcutPrefs } from "../../state/shortcuts";
import { appEntries, bindable, bindingOf, buildCatalog, formatChord, parsePrefs, resetTo, type Overrides } from "../../state/shortcutsModel";
import { DEFAULT_LAYOUT, detachedSidebarScope, setDetachedSidebarScope, type DetachedSidebarScope } from "../../state/sidebar";
import { START_IN_STRIP_KEY } from "../../state/stageModeModel";
import { DASHBOARD_APP_ID, DASHBOARD_START } from "../../state/startPage";
import { appById, failToast, hideSidebarOnCollapse, isRuntimeWindow, setSidebarTint, sidebarTint, sidebarToggleStyle, type SidebarToggleStyle } from "../../state/store";
import { TIDY_OFFER_MIN, setTidyOfferMin, tidyOfferMin } from "../../state/tidyOffer";
import { setToolsSide, toolsSide, type ToolsSide } from "../../state/toolsPanel";
import { BROWSER_APP } from "./engineLogic";
import { STRIP_CHOICES, TAB_DEFAULTS, tabValues, type TabKey } from "./tabsModel";
import { VOICE_APP_ID, mergeVoiceSettings, readVoicePrefs, type VoicePrefs } from "./voiceModel";

export type Value = string | number | boolean;
export interface Known {
  id: string; section: string; row: string; title: string;
  /** Null while it is not known, or where this computer has no such row. */
  value: () => Value | null;
  dflt: () => Value;
  text: (v: Value) => string;
  /** False: not kept, and the person has been told why. */
  set: (v: Value) => unknown;
  /** Whether a value that came from somewhere else (a settings file) is one this setting can have. Left out: any yes or no, or any count, as the default is. */
  takes?: (v: Value) => boolean;
}
const among = (list: readonly { value: Value }[] | readonly Value[]) => (v: Value) => list.some((x) => (typeof x === "object" ? x.value : x) === v);

/** How Mini comes, for the settings the command bar can change too (settingRows.ts). A test holds the two lists together. */
export const ENTRY_DEFAULTS: Readonly<Record<string, string | (() => string)>> = {
  "command:toggleTheme": "system", "command:setting.accent": "system", "command:setting.text-size": "default", "command:setting.density": "comfortable",
  "command:setting.motion": "system", "command:setting.transparency": "system", "command:setting.contrast": "system",
  "command:setting.sidebar-layout": DEFAULT_LAYOUT, "command:setting.sidebar-hover": "on",
  "command:setting.topbar-search": "off", "command:setting.topbar-relay": "on", "command:setting.topbar-voice": "on",
  "command:setting.notifications": "off", "command:setting.agent-sound": "off", "command:setting.island": "off", "command:setting.clipboard": "on",
  // The host opens a new profile on the Dashboard where it is installed (api.rs `start_page`).
  "command:setting.start-page": () => (appById.value.get(DASHBOARD_APP_ID) && appById.value.get(DASHBOARD_APP_ID)?.enabled !== false ? DASHBOARD_START : "restore"),
  "command:setting.reopen": "on", "command:setting.login": "off", "command:setting.keep-running": "off", "command:setting.pick-up": "on", "command:setting.next-up": "on",
};
/** Turned on and off through the day, so being "changed" says nothing about them. */
export const PASSING: ReadonlySet<string> = new Set(["command:setting.dnd", "command:setting.presenting", "command:toggleSidebar"]);

const fromEntry = (e: SettingEntry): Known[] => {
  const dflt = ENTRY_DEFAULTS[e.id];
  if (dflt === undefined) return [];
  const theme = e.id === "command:toggleTheme";
  return [{
    id: e.id, section: e.at.section, row: e.at.row, title: theme ? "Theme" : e.title,
    value: () => (e.here?.() === false || e.locked?.() || (e.mainOnly && isRuntimeWindow) ? null : e.value()),
    dflt: () => (typeof dflt === "function" ? dflt() : dflt),
    text: (v) => (theme && v !== "system" ? (v === "dark" ? "Dark" : "Light") : e.options().find((o) => o.value === v)?.label.replace(/,.*$/, "") ?? String(v)),
    set: (v) => e.set(String(v)),
    takes: (v) => e.options().some((o) => o.value === v),
  }];
};

const onOff = (v: Value) => (v ? "On" : "Off");
const oneOf = (list: readonly { value: Value; label: string }[]) => (v: Value) => list.find((x) => x.value === v)?.label ?? String(v);
const named = (list: readonly { id: string; label?: string; name?: string }[]) => (v: Value) => { const x = list.find((y) => y.id === v); return x?.label ?? x?.name ?? String(v); };
const core = (id: string, section: string, title: string, key: string, dflt: boolean, here: () => boolean = () => true): Known =>
  ({ id, section, row: id, title, dflt: () => dflt, text: onOff, value: () => (coreRead() && here() ? coreNow<unknown>(key, dflt) === true : null), set: (v) => keepCore(key, v) });

const SHELL: readonly Known[] = [
  { id: "look", section: "appearance", row: "look", title: "Look", value: () => (rowHere("appearance", "look") ? lookPref.value : null), dflt: () => GLASS_DEFAULTS.look, text: (v) => (v === "liquid" ? "Liquid Glass" : "Classic"), set: (v) => setLook(v as Look), takes: among(["liquid", "classic"]) },
  { id: "font", section: "appearance", row: "font", title: "Font", value: getTextFont, dflt: () => "default", text: (v) => fontOptions(v as TextFont).find((o) => o.value === v)?.label.replace(" (Default)", "") ?? String(v), set: (v) => setTextFont(v as TextFont), takes: (v) => fontOptions(getTextFont()).some((o) => o.value === v) },
  { id: "icon-pack", section: "appearance", row: "icon-pack", title: "App icons", value: () => iconPack.value, dflt: () => DEFAULT_ICON_PACK, text: named(ICON_PACKS), set: (v) => setIconPack(v as IconPack), takes: (v) => ICON_PACKS.some((p) => p.id === v) },
  { id: "targets", section: "appearance", row: "targets", title: "Bigger targets", value: () => targetsPref.value, dflt: () => "default", text: (v) => onOff(v === "large"), set: (v) => setTargets(v as Targets), takes: among(["default", "large"]) },
  { id: "color-filter", section: "appearance", row: "color-filter", title: "Colour filter", value: () => colorFilterPref.value, dflt: () => "none", text: (v) => (v === "none" ? "Off" : "Greyscale"), set: (v) => setColorFilter(v as ColorFilter), takes: (v) => isColorFilter(v) },
  { id: "sidebar-collapse", section: "appearance", row: "sidebar-collapse", title: "Sidebar when hidden", value: () => hideSidebarOnCollapse.value, dflt: () => true, text: (v) => (v ? "Hide completely" : "Show icons"), set: (v) => { hideSidebarOnCollapse.value = v === true; } },
  { id: "sidebar-motion", section: "appearance", row: "sidebar-motion", title: "Sidebar toggle style", value: () => sidebarToggleStyle.value, dflt: () => "overlay", text: oneOf([{ value: "instant", label: "Instant" }, { value: "overlay", label: "Overlay" }, { value: "slide", label: "Slide" }]), set: (v) => { sidebarToggleStyle.value = v as SidebarToggleStyle; }, takes: among(["instant", "overlay", "slide"]) },
  { id: "side-panel", section: "appearance", row: "side-panel", title: "Side panel", value: () => toolsSide.value, dflt: () => "right", text: (v) => (v === "right" ? "Right of the window" : "Inside the sidebar"), set: (v) => setToolsSide(v as ToolsSide), takes: among(["right", "left"]) },
  { id: "sidebar-color", section: "appearance", row: "sidebar-color", title: "Sidebar colour", value: () => sidebarTint.value, dflt: () => "clear", text: (v) => `${String(v).charAt(0).toUpperCase()}${String(v).slice(1)}`, set: (v) => setSidebarTint(v as typeof sidebarTint.value), takes: among(["clear", "orange", "green", "blue"]) },
  { id: "detached-sidebar", section: "appearance", row: "detached-sidebar", title: "Sidebar in separate windows", value: () => detachedSidebarScope.value, dflt: () => "app", text: (v) => (v === "app" ? "Current app only" : "Full workspace"), set: (v) => setDetachedSidebarScope(v as DetachedSidebarScope), takes: among(["app", "workspace"]) },
  { id: "tips", section: "general", row: "tips", title: "Show tips", value: () => !tipsOff.value, dflt: () => true, text: onOff, set: (v) => setTipsOff(v !== true) },
  core("spoken-commands", "general", "Spoken commands", SPOKEN_COMMANDS_KEY, true, voiceAvailable),
  core("start-in-strip", "general", "Start with the sidebar only", START_IN_STRIP_KEY, false),
  { id: "layout-mode", section: "general", row: "layout-mode", title: "Layout mode", value: () => layoutMode.value, dflt: () => "shell", text: named(LAYOUT_MODES), set: (v) => setLayoutMode(v as LayoutMode), takes: (v) => LAYOUT_MODES.some((m) => m.id === v) },
  core("notification-details", "notifications", "Show details in notifications", DETAILS_KEY, false, isDesktop),
  core("follow-dnd", "notifications", "Follow Do Not Disturb", DND_MIRROR_KEY, true, isDesktop),
  core("inbox-waiting", "notifications", "Count only what waits on you", BELL_KEY, false),
  { id: "tab-tidy-offer", section: "tabs", row: "tab-tidy-offer", title: "Offer to tidy untouched tabs", value: () => tidyOfferMin.value, dflt: () => TIDY_OFFER_MIN, text: (v) => (v === 0 ? "Off" : `${v} tabs`), set: (v) => setTidyOfferMin(Number(v)) },
];

/** What the Browser and Voice keep for their pages in Settings; undefined where the app is not here, or could not be read. */
export interface AppFacts {
  browser?: Record<string, unknown>; voice?: Record<string, unknown>;
  /** What each action a key or a gesture runs is called. Read only when one of them was changed. */
  actions?: ReadonlyMap<string, string>;
}

const readActions = async (): Promise<ReadonlyMap<string, string> | undefined> => {
  if (!Object.keys(shortcutPrefs.peek().overrides).length && !Object.keys(gesturePrefs.peek().presses).length) return undefined;
  const m = await loadCommands().catch(() => undefined);
  const apps = [...appById.peek().values()].map((a) => ({ id: a.id, name: a.manifest.name }));
  const list = buildCatalog(m?.PALETTE_COMMANDS ?? [], (n) => !m || Object.hasOwn(m.COMMANDS, n), apps);
  return new Map([...list.map((e): [string, string] => [e.cmd, e.title]), ...appEntries(apps).map((e): [string, string] => [e.cmd, `${e.title} in ${e.group}`])]);
};

/** `section`: only what its rows need. */
export async function loadChangedFacts(section?: string): Promise<AppFacts> {
  const read = (id: string, at: string) => ((!section || section === at) && appById.peek().has(id) ? api.settings(id).catch(() => undefined) : undefined);
  const [browser, voice, actions] = await Promise.all([read(BROWSER_APP, "tabs"), read(VOICE_APP_ID, "voice"), !section || section === "shortcuts" ? readActions() : undefined, loadSettingFacts(false)]);
  return { browser, voice, actions };
}

const plural = (one: string) => (v: Value) => (v === 0 ? "Off" : `${v} ${v === 1 ? one : `${one}s`}`);
const TAB_ROWS: readonly [TabKey, string, string, (v: Value) => string][] = [
  ["tabStrip", "tab-layout", "Tab layout", oneOf(STRIP_CHOICES)],
  ["newTabsOnTop", "tab-new-top", "Open new tabs at the top", onOff],
  ["newTabsInGroup", "tab-new-group", "Open new tabs in the current group", onOff],
  ["sleepAfterMinutes", "tab-sleep", "Sleep idle tabs after", plural("minute")],
  ["tidyAfterDays", "tab-tidy-days", "Count tabs as inactive after", plural("day")],
  ["autoTidy", "tab-tidy-auto", "Tidy inactive tabs automatically", onOff],
  ["maxLiveTabs", "tab-memory", "Tabs kept awake", (v) => (v === 0 ? "No limit" : `${v} tabs`)],
];
const VOICE_ROWS: readonly [keyof VoicePrefs, string, string, (v: Value) => string][] = [
  ["shortcut", "voice-shortcut", "Talk shortcut", (v) => shortcutLabel(String(v || DEFAULT_SHORTCUT), detectPlatform())],
  ["autoSend", "voice-autosend", "Send after I stop talking", onOff],
  ["speakReplies", "voice-speak", "Speak replies", onOff],
  ["rate", "voice-rate", "Speaking rate", (v) => `${v}×`],
  ["narrate", "voice-narrate", "Say what it is doing", onOff],
  ["noiseGate", "voice-noise", "Ignore noise and echo", onOff],
  ["wake", "voice-wake", "When a session starts", (v) => (v === "tap" ? "Wait for a tap" : "Listen at once")],
  ["afterReply", "voice-after", "After Mini answers", (v) => (v === "listen" ? "Keep listening" : "Close")],
];
const VOICE_TAKES: Partial<Record<keyof VoicePrefs, (v: Value) => boolean>> = {
  shortcut: (v) => typeof v === "string" && /^[\x20-\x7e]{0,40}$/.test(v), rate: (v) => typeof v === "number" && v >= 0.5 && v <= 2, wake: among(["tap", "listen"]), afterReply: among(["listen", "close"]),
};
const keep = async (save: () => Promise<unknown>): Promise<boolean> => { try { await save(); return true; } catch (e) { failToast(e); return false; } };

function appRows(facts: AppFacts): Known[] {
  const tabs = facts.browser && tabValues(facts.browser), voice = facts.voice && readVoicePrefs(facts.voice), voiceDefaults = readVoicePrefs({});
  return [
    ...(tabs ? TAB_ROWS.map(([key, row, title, text]): Known => ({ id: row, section: "tabs", row, title, text, value: () => tabs[key], dflt: () => TAB_DEFAULTS[key], ...(key === "tabStrip" ? { takes: among(STRIP_CHOICES) } : {}), set: (v) => keep(() => api.saveSettings(BROWSER_APP, { [key]: v })) })) : []),
    ...(voice ? VOICE_ROWS.map(([key, row, title, text]): Known => ({ id: row, section: "voice", row, title, text, value: () => voice[key], dflt: () => voiceDefaults[key], takes: VOICE_TAKES[key],
      // Read again first, so a change made in Voice's own view meanwhile is not lost.
      set: (v) => keep(async () => api.saveSettings(VOICE_APP_ID, mergeVoiceSettings(await api.settings(VOICE_APP_ID), { [key]: v }))) })) : []),
  ];
}

const HYPER_CAPS: Known = { id: "hyper-caps", section: "shortcuts", row: "hyper-caps", title: "Caps Lock is Hyper", text: onOff, value: () => (labHyper.value ? shortcutPrefs.value.capsHyper : null), dflt: () => false,
  set: (v) => saveShortcutPrefs({ ...shortcutPrefs.peek(), capsHyper: v === true }) };
const NOTHING = "none";
const stepText = oneOf(STEP_CHOICES);
/** An action by its name; one that is gone now (its app was removed) is still a change that can be put back. */
const actionText = (facts: AppFacts, cmd: string) => facts.actions?.get(cmd) ?? (cmd.startsWith("row:") ? "Something in the command bar" : "An action that is not here now");
const gestureRows = (facts: AppFacts): Known[] => [
  ...SWIPES.map((g): Known => ({ id: `gesture-${g.id}`, section: "shortcuts", row: `gesture-${g.id}`, title: g.title, text: stepText, takes: among(STEP_CHOICES),
    value: () => swipeOf(gesturePrefs.value, g.id) ?? NOTHING, dflt: () => GESTURE_DEFAULTS.swipes[g.id] ?? NOTHING,
    set: (v) => saveGestures(setSwipe(gesturePrefs.peek(), g.id, v === NOTHING ? null : (v as StepTarget))) })),
  ...PRESSES.map((g): Known => ({ id: `gesture-${g.id}`, section: "shortcuts", row: `gesture-${g.id}`, title: g.title, text: (v) => (v === NOTHING ? "Do nothing" : actionText(facts, String(v))), takes: (v) => typeof v === "string" && (v === NOTHING || bindable(v)),
    value: () => pressOf(gesturePrefs.value, g.id) ?? NOTHING, dflt: () => GESTURE_DEFAULTS.presses[g.id] ?? NOTHING,
    set: (v) => saveGestures(setPress(gesturePrefs.peek(), g.id, v === NOTHING ? null : String(v))) })),
];

const KEY = "key:";
const keysText = (overrides: Overrides, cmd: string) =>
  (["key", "hyper"] as const).flatMap((slot) => { const c = bindingOf(overrides, cmd, slot, { os: shortcutOs, hyper: labHyper.value }); return c ? [formatChord(c, shortcutOs)] : []; }).join(" and ") || "No key";
/** One action whose key was changed. Its value is what the person set, written out, so Undo gives back exactly that; "" is the key it came with. */
const keyRow = (facts: AppFacts, cmd: string): Known => ({
  takes: (v) => { if (v === "") return true; try { return !!parsePrefs({ bindings: { [cmd]: JSON.parse(String(v)) } }).overrides[cmd]; } catch { return false; } },
  id: `${KEY}${cmd}`, section: "shortcuts", row: "shortcuts-list", title: actionText(facts, cmd), dflt: () => "",
  text: (v) => keysText(v ? { [cmd]: JSON.parse(String(v)) as Overrides[string] } : {}, cmd),
  // A change that shows nothing here (a Hyper key while that lab is off) is not listed.
  value: () => { const own = shortcutPrefs.value.overrides[cmd]; return own && keysText({ [cmd]: own }, cmd) !== keysText({}, cmd) ? JSON.stringify(own) : null; },
  set: (v) => { const p = shortcutPrefs.peek(), rest = resetTo(p.overrides, cmd); return saveShortcutPrefs({ ...p, overrides: v ? { ...rest, [cmd]: JSON.parse(String(v)) as Overrides[string] } : rest }); },
});

export interface ChangedSetting { id: string; section: string; row: string; title: string; now: string; dflt: string; value: Value; back: Value }

/** Sections in the order of the side list. */
export const ORDER: readonly string[] = ["general", "tabs", "shortcuts", "appearance", "notifications", "voice", "privacy"];
const all = (facts: AppFacts): Known[] => [...SETTINGS.flatMap(fromEntry), ...SHELL, ...appRows(facts), ...gestureRows(facts), HYPER_CAPS, ...Object.keys(shortcutPrefs.value.overrides).map((cmd) => keyRow(facts, cmd))].sort((a, b) => ORDER.indexOf(a.section) - ORDER.indexOf(b.section));

/** The settings that are not how Mini came, in the order of the side list. Read while drawing, it follows every change the shell hears. */
export function changedSettings(facts: AppFacts): ChangedSetting[] {
  void backgroundNow.value;
  return all(facts).flatMap((k) => {
    const value = k.value(), back = k.dflt();
    return value === null || value === back ? [] : [{ id: k.id, section: k.section, row: k.row, title: k.title, now: k.text(value), dflt: k.text(back), value, back }];
  });
}

/** What one setting is now, for a list that shows it away from its page (Settings search). `value` is as its setter takes it. */
export interface SettingNow { id: string; title: string; now: string; dflt: string; value: Value; changed: boolean }

/** Every setting whose value is known here, by "section row". A key somebody changed is not one: it has no row of its own. */
export function settingsNow(facts: AppFacts): ReadonlyMap<string, SettingNow> {
  void backgroundNow.value;
  return new Map(all(facts).flatMap((k) => {
    const value = k.value();
    return value === null || k.id.startsWith(KEY) ? [] : [[`${k.section} ${k.row}`, { id: k.id, title: k.title, now: k.text(value), dflt: k.text(k.dflt()), value, changed: value !== k.dflt() }] as const];
  }));
}

/** Every setting known here, and the keys somebody changed, for the history of changes (settingsHistory.ts). */
export function knownSettings(facts: AppFacts): readonly Known[] { void backgroundNow.value; return all(facts); }
/** One of them by its id: a key that is back to its own is no longer in the list, and still has a name and a setter. */
export const knownSetting = (id: string, facts: AppFacts): Known | undefined => (id.startsWith(KEY) ? keyRow(facts, id.slice(KEY.length)) : all(facts).find((k) => k.id === id));

/** A setting as a settings file keeps it: what it is now, and how to say, check and set another value for it. */
export interface SettingToKeep { id: string; section: string; title: string; value: Value; text: (v: Value) => string; takes: (v: Value) => boolean; set: (v: Value) => Promise<boolean> }
const COUNT_MOST = 100_000;
const kept = (k: Known, value: Value): SettingToKeep => {
  const like = k.dflt();
  return { id: k.id, section: k.section, title: k.title, value, text: k.text, set: async (v) => (await k.set(v)) !== false,
    takes: (v) => (k.takes ? k.takes(v) : typeof v === "boolean" ? typeof like === "boolean" : typeof v === "number" && typeof like === "number" && Number.isInteger(v) && v >= 0 && v <= COUNT_MOST) };
};
/** Every setting whose value is known here. `keys`: actions whose key may be set too, though it is the one it came with here. */
export function settingsToKeep(facts: AppFacts, keys: readonly string[] = []): SettingToKeep[] {
  const own = all(facts).flatMap((k) => { const v = k.value(); return v === null ? [] : [kept(k, v)]; }), have = new Set(own.map((k) => k.id));
  return [...own, ...keys.filter((cmd) => bindable(cmd) && !have.has(`${KEY}${cmd}`)).map((cmd) => kept(keyRow(facts, cmd), ""))];
}
/** The action whose key `id` sets, when it is one of those. */
export const keyOf = (id: string): string | undefined => (id.startsWith(KEY) ? id.slice(KEY.length) : undefined);

/** Sets one setting to `v` by its own setter. False: it was not kept. */
export async function putSetting(id: string, v: Value, facts: AppFacts): Promise<boolean> {
  const known = knownSetting(id, facts);
  return !!known && (await known.set(v)) !== false;
}

export const NOT_LISTED = "Not in this list: where you are, theme packs, Labs, models, rules and permissions, the lock, the vault, notifications for one app, anything your organisation set, and what other apps keep in their own settings. Change those on their own pages.";
