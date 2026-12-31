// The settings a person can change in the launcher itself, one entry each (the type is `SettingEntry`, settingWords.ts). An
// entry reads the same signal and calls the same setter as its row in Settings, so the two can never disagree; the tests
// (settingRows.ui.test.ts) press both and compare what is kept.
//
// Not here on purpose, since they always open their page: the lock, the vault, permissions, rules and what agents may do,
// tokens, remote access, and anything Settings asks a question about first.
import { TEXT_SIZES, setTextSize, type MotionPref, type TextSize } from "@mini/kit";
import { FINISHED_SOUND_KEY, finishedSound, setFinishedSound } from "../../state/agentAttention";
import { ACCENTS, ACCENT_KEY, CONTRAST_KEY, DENSITIES, DENSITY_KEY, TRANSPARENCY_KEY, accentPref, contrastPref, densityPref, setAccent, setContrast, setDensity, setReduceTransparency, setTransparency, transparencyPref, type Accent, type Contrast, type Density, type Transparency } from "../../state/appearance";
import { presenting, setPresenting } from "../../state/audience";
import { PRESENTING_KEY } from "../../state/audienceModel";
import { ISLAND_KEY, KEEP_KEY, LOGIN_KEY, islandView, keepView, loginView, patchFor, type BackgroundInfo, type BackgroundKey, type ToggleView } from "../../state/backgroundLogic";
import { CLIP_KEEP_KEY } from "../../state/clipKeep";
import { setKeepClipboard } from "../../state/clipKeepStore";
import { clipboardKeep } from "../../state/desktopBridge";
import { rowHere } from "../../state/desktopWords";
import { reduceTransparency, transparencyReduced } from "../../state/glass";
import { chooseMotion, textSizePref } from "../../state/looks";
import { ENABLED_KEY } from "../../state/notificationsLogic";
import { NEXT_UP_OFF_KEY, nextUpOn, showNextUp } from "../../state/nextUp";
import { OPENED_OFF_KEY, keepOpened, openedOn } from "../../state/openedLately";
import { isDesktop } from "../../state/popWindows";
import { dnd, dndEnds, dndNow, setDnd, setDndUntil } from "../../state/proactive";
import { DND_KEY, dndChoices, dndEndText, type DndChoiceId } from "../../state/proactiveModel";
import { setSidebarLayout, sidebarLayout } from "../../state/sidebar";
import { LAYOUTS, type SidebarLayout } from "../../state/sidebarModel";
import { startOptions } from "../../state/startPage";
import { launchable, motionPref, resolvedTheme, setSidebarCollapsed, sidebarCollapsed, sidebarHidden, sidebarHoverReveal, themePref, topbarRelayChip, topbarSearchEntry, topbarVoiceButton, type ThemePref } from "../../state/store";
import { packById, themePackPref } from "../../state/themePack";
import { switchTheme } from "../../state/themeWipeShell";
import { frameHasTopBar, frameSupports, type SidebarOption } from "../frames/capabilities";
import { dndTyped } from "./dndTyped";
import { backgroundNow, coreNow as core, coreRead as read, keepBackground, keepCore, keepFailed } from "./settingFacts";
import type { Kept, SettingEntry, SettingOption } from "./settingWords";

const ON = ["on", "yes", "enabled"], OFF = ["off", "no", "disabled"];
type OnOff = Omit<SettingEntry, "value" | "options" | "set" | "toggle"> & { on: () => boolean; turn: (on: boolean) => Kept; shows?: boolean; /** Null until it is read. */ read?: () => boolean; off?: Partial<SettingOption> };

/** A setting that is on or off and nothing else. */
function onOff({ on, turn, shows, read, off, ...e }: OnOff): SettingEntry {
  return {
    ...e,
    toggle: { on, turn, ...(shows ? { shows } : {}) },
    value: () => (read && !read() ? null : on() ? "on" : "off"),
    options: () => [
      { value: "on", label: shows ? "Shown" : "On", words: shows ? [...ON, "show", "visible"] : ON },
      { value: "off", label: shows ? "Hidden" : "Off", words: shows ? [...OFF, "hide"] : OFF, ...off },
    ],
    set: (v) => turn(v === "on"),
  };
}

const frame = () => packById(themePackPref.value)?.frame ?? "classic";
const sidebarHas = (o: SidebarOption) => () => frameSupports(frame(), o);
const topBar = () => frameHasTopBar(frame());

const START = "general.startPage", REOPEN = "general.reopenWindowsAndTabs";
const startChoices = () => startOptions(launchable.value.map((a) => ({ id: a.id, name: a.manifest.name })));

const ACCENT_WORDS: Partial<Record<Accent, readonly string[]>> = { system: ["default", "match the system", "automatic"], violet: ["purple"], graphite: ["grey", "gray"] };
const SIZE_WORDS: Record<TextSize, Pick<SettingOption, "words" | "alone">> = {
  small: { words: ["smaller"], alone: ["small text"] },
  default: { words: ["normal", "medium", "regular"], alone: ["normal text"] },
  large: { words: ["big"], alone: ["large text", "big text"] },
  larger: { words: ["largest", "biggest", "huge", "extra large"], alone: ["larger text", "largest text"] },
};
const DND_WORDS: Record<DndChoiceId, readonly string[]> = { "1h": ["an hour"], evening: ["this evening", "tonight", "evening"], tomorrow: ["tomorrow", "until morning", "tomorrow morning"], on: ["on", "always"] };

/** One of the switches of General › Background: what is in force comes from the host, which also says what the organisation locked. */
const background = (e: Omit<OnOff, "on" | "turn" | "stored" | "here">, key: BackgroundKey, view: (i: BackgroundInfo) => ToggleView | undefined): SettingEntry => {
  const now = () => { const i = backgroundNow.value; return i ? view(i) : undefined; };
  return onOff({
    ...e, stored: { core: key },
    here: () => { const v = now(); return !!v && (v.locked || !v.disabled); },
    locked: () => now()?.locked === true,
    on: () => now()?.on === true,
    turn: (on) => keepBackground(patchFor(key, on)),
  });
};

const ALL: readonly SettingEntry[] = [
  // ------------------------------------------------------------ look
  {
    id: "command:toggleTheme", title: "Dark mode", icon: "sunmoon", names: ["dark", "theme", "light or dark", "appearance", "dark theme", "night mode", "toggle theme", "toggle light or dark theme", "sweep to dark theme", "sweep to light theme", "wipe to dark theme", "wipe to light theme"],
    at: { section: "appearance", row: "theme" }, stored: { core: "appearance" }, covers: ["system:toggleTheme", "command:theme.wipe"],
    about: "Draws Mini in dark colours, or in light ones while it is off.",
    value: () => themePref.value,
    options: () => [
      { value: "dark", label: "On", words: ["dark", ...ON], said: "On" },
      { value: "light", label: "Off", words: ["light", ...OFF], alone: ["light mode", "light theme"], said: "Off" },
      { value: "system", label: "Match the system", words: ["system", "auto", "automatic", "match system", "like the system"], alone: ["match the system", "follow the system"], said: "It matches the system" },
    ],
    set: (v) => switchTheme(v as ThemePref),
    toggle: { on: () => resolvedTheme.value === "dark", turn: (on) => switchTheme(on ? "dark" : "light") },
    now: () => `${resolvedTheme.value === "dark" ? "On" : "Off"}${themePref.value === "system" ? ", like your system" : ""}`,
  },
  {
    id: "command:setting.accent", title: "Accent colour", icon: "sun", names: ["accent", "accent color", "highlight colour"],
    at: { section: "appearance", row: "accent" }, stored: { core: ACCENT_KEY }, about: "The colour of buttons, the selection and focus rings.",
    value: () => accentPref.value,
    options: () => ACCENTS.map((a) => ({ value: a.id, label: a.label, ...(ACCENT_WORDS[a.id] ? { words: ACCENT_WORDS[a.id] } : {}) })),
    set: (v) => setAccent(v as Accent),
  },
  {
    id: "command:setting.text-size", title: "Text size", icon: "eye", names: ["font size", "bigger text", "smaller text"],
    at: { section: "appearance", row: "text-size" }, stored: { device: "mini.textSize" }, about: "How large Mini's text is on this device. Rows and buttons grow with it.",
    value: () => textSizePref.value,
    options: () => TEXT_SIZES.map((s) => ({ value: s.id, label: s.label, ...SIZE_WORDS[s.id] })),
    set: (v) => setTextSize(v as TextSize),
  },
  {
    id: "command:setting.density", title: "Density", icon: "list", names: ["spacing", "compact mode"],
    at: { section: "appearance", row: "density" }, stored: { core: DENSITY_KEY }, about: "Compact makes buttons, rows and fields a little smaller.",
    value: () => densityPref.value,
    options: () => DENSITIES.map((d) => ({ value: d.id, label: d.label, words: d.id === "compact" ? ["tight", "small", "on"] : ["normal", "default", "roomy", "off"] })),
    set: (v) => setDensity(v as Density),
  },
  {
    id: "command:setting.motion", title: "Motion", icon: "play", names: ["animation", "animations", "reduce motion", "reduced motion"],
    at: { section: "appearance", row: "motion" }, stored: { core: "general.motion" }, about: "How much Mini moves. Reduced keeps fades and drops movement; Off makes every change at once.",
    value: () => motionPref.value,
    options: () => [
      { value: "system", label: "Match the system", words: ["system", "auto", "automatic"], alone: ["reduce motion off", "reduced motion off", "turn off reduce motion", "turn off reduced motion"] },
      { value: "full", label: "Full", words: ["on", "normal"] },
      { value: "reduced", label: "Reduced", words: ["reduce", "less"], alone: ["reduce motion", "reduced motion", "reduce motion on", "reduced motion on", "turn on reduce motion", "turn on reduced motion", "less motion"] },
      { value: "off", label: "Off", words: ["none"], alone: ["no motion", "no animations", "no animation"] },
    ],
    set: (v) => chooseMotion(v as MotionPref),
  },
  {
    id: "command:setting.transparency", title: "Reduce transparency", icon: "eye", names: ["reduced transparency"],
    at: { section: "appearance", row: "transparency" }, stored: { core: TRANSPARENCY_KEY }, about: "Turns menus, the command bar and glass solid.",
    value: () => transparencyPref.value,
    options: () => [{ value: "reduced", label: "On", words: ON }, { value: "full", label: "Off", words: OFF }, { value: "system", label: "Match the system", words: ["system", "auto"], said: "It matches the system" }],
    set: (v) => setTransparency(v as Transparency),
    // Off goes back to what it was before; where the system itself asks for solid surfaces, only "Off" turns them back to glass.
    toggle: { on: () => transparencyReduced.value, turn: (on) => (on ? setReduceTransparency(true) : reduceTransparency.peek() ? setTransparency("full") : setReduceTransparency(false)) },
    now: () => `${transparencyReduced.value ? "On" : "Off"}${transparencyPref.value === "system" ? ", like your system" : ""}`,
  },
  {
    id: "command:setting.contrast", title: "Increase contrast", icon: "eye", names: ["contrast", "high contrast", "more contrast"],
    at: { section: "appearance", row: "contrast" }, stored: { core: CONTRAST_KEY }, about: "Stronger borders and secondary text, and solid surfaces.",
    value: () => contrastPref.value,
    options: () => [{ value: "more", label: "On", words: [...ON, "high", "more"] }, { value: "system", label: "Match the system", words: ["system", "normal", ...OFF], said: "It matches the system" }],
    set: (v) => setContrast(v as Contrast),
    toggle: { on: () => contrastPref.value === "more", turn: (on) => setContrast(on ? "more" : "system") },
    now: () => (contrastPref.value === "more" ? "On" : "Matches your system"),
  },
  // ------------------------------------------------------------ sidebar and top bar: each window's own, so only the main one changes them
  onOff({
    id: "command:toggleSidebar", title: "Sidebar", icon: "sidebar", names: ["side bar"], shows: true, mainOnly: true, here: sidebarHas("collapse"),
    at: { section: "appearance", row: "sidebar" }, stored: { device: "mini.sidebarHidden" }, about: "Hidden, it leaves more room for what you have open.",
    on: () => !(sidebarCollapsed.value || sidebarHidden.value), turn: (on) => setSidebarCollapsed(!on),
  }),
  {
    id: "command:setting.sidebar-layout", title: "Sidebar layout", icon: "sidebar", names: [], mainOnly: true, here: sidebarHas("layout"),
    at: { section: "appearance", row: "sidebar-layout" }, stored: { core: "sidebar.layout" }, about: "How the sidebar lists your apps, tabs and day.",
    value: () => sidebarLayout.value,
    options: () => LAYOUTS.map((l) => ({ value: l.id, label: l.label, ...(l.aka?.length ? { words: l.aka } : {}) })),
    set: (v) => setSidebarLayout(v as SidebarLayout, "default"),
  },
  onOff({
    id: "command:setting.sidebar-hover", title: "Sidebar on hover", icon: "sidebar", names: ["sidebar hover", "sidebar hover reveal"], mainOnly: true, here: sidebarHas("hoverReveal"),
    at: { section: "appearance", row: "sidebar-hover" }, stored: { device: "mini.sidebarHoverReveal" }, about: "Shows a hidden sidebar when the pointer rests at the edge.",
    on: () => sidebarHoverReveal.value, turn: (on) => { sidebarHoverReveal.value = on; },
  }),
  onOff({
    id: "command:setting.topbar-search", title: "Search in the top bar", icon: "search", names: ["top bar search", "search entry"], shows: true, mainOnly: true, here: topBar,
    at: { section: "appearance", row: "topbar-search" }, stored: { device: "mini.topbar.search" }, about: "A search button in the top bar that opens the command bar.",
    on: () => topbarSearchEntry.value, turn: (on) => { topbarSearchEntry.value = on; },
  }),
  onOff({
    id: "command:setting.topbar-relay", title: "Remote sessions in the top bar", icon: "link", names: ["relay chip", "remote chip"], shows: true, mainOnly: true, here: topBar,
    at: { section: "appearance", row: "topbar-relay" }, stored: { device: "mini.topbar.relay" }, about: "Shows which other devices are connected to Mini now. It does not connect or disconnect any.",
    on: () => topbarRelayChip.value, turn: (on) => { topbarRelayChip.value = on; },
  }),
  onOff({
    id: "command:setting.topbar-voice", title: "Voice button in the top bar", icon: "mic", names: ["voice button"], shows: true, mainOnly: true, here: topBar,
    at: { section: "appearance", row: "topbar-voice" }, stored: { device: "mini.topbar.voice" }, about: "Hidden, the talk shortcut still starts Voice.",
    on: () => topbarVoiceButton.value, turn: (on) => { topbarVoiceButton.value = on; },
  }),
  // ------------------------------------------------------------ notifications
  {
    id: "command:setting.dnd", title: "Do Not Disturb", icon: "bell", names: ["dnd", "mute notifications", "silence notifications", "stop notifications", "no notifications"],
    at: { section: "notifications", row: "dnd" }, stored: { core: DND_KEY }, about: "Only urgent alerts come through until it ends.",
    value: () => (dnd.value ? "now" : "off"),
    options: () => {
      const choices = dndChoices(Date.now()).map((c): SettingOption => ({ value: c.id, label: c.label, words: DND_WORDS[c.id] ?? [], ...(c.id === "on" ? { said: "On until you turn it off" } : { said: `On ${c.label.charAt(0).toLowerCase()}${c.label.slice(1)}` }) }));
      const off: SettingOption = { value: "off", label: "Off", words: OFF };
      return dnd.value ? [{ value: "now", label: `On ${dndEndText(dndEnds.value, dndNow.value)}` }, ...choices, off] : [off, ...choices];
    },
    set: async (v) => {
      if (v === "now") return true;
      if (v === "off") await setDnd(false);
      else if (v.startsWith("ms:")) await setDnd(true, Number(v.slice(3)));
      else await setDndUntil(v.startsWith("until:") ? Number(v.slice(6)) : dndChoices(Date.now()).find((c) => c.id === v)?.until);
      return dnd.peek() === (v !== "off");
    },
    now: () => (dnd.value ? `On ${dndEndText(dndEnds.value, dndNow.value)}` : "Off"),
    typed: dndTyped,
  },
  onOff({
    id: "command:setting.notifications", title: "Show notifications", icon: "bell", names: ["notifications on this computer", "system notifications"], here: isDesktop, read,
    at: { section: "notifications", row: "show-notifications" }, stored: { core: ENABLED_KEY }, about: "Tells you about requests and finished tasks when Mini is not in front.",
    on: () => core<unknown>(ENABLED_KEY, false) === true, turn: (on) => keepCore(ENABLED_KEY, on),
  }),
  onOff({
    id: "command:setting.agent-sound", title: "Sound when an agent finishes", icon: "bell", names: ["finished sound", "agent sound", "notification sound", "notifications sound", "play a sound when an agent finishes"],
    at: { section: "notifications", row: "agent-finished-sound" }, stored: { core: FINISHED_SOUND_KEY }, about: "A soft chime when an agent's run ends.",
    on: () => finishedSound.value, turn: async (on) => { try { await setFinishedSound(on); return true; } catch (e) { return keepFailed(e); } },
  }),
  background({
    id: "command:setting.island", title: "Island at the notch", icon: "laptop", names: ["island", "notch"],
    at: { section: "general", row: "island-notch" }, about: "Shows live activity and requests at the notch.",
  }, ISLAND_KEY, islandView),
  // ------------------------------------------------------------ privacy
  onOff({
    id: "command:setting.presenting", title: "Presenting", icon: "eye", names: ["presenting mode", "presentation mode", "present", "screen sharing"],
    at: { section: "privacy", row: "presenting" }, stored: { core: PRESENTING_KEY }, about: "Hides private details in widgets while you share your screen.",
    on: () => presenting.value, turn: setPresenting,
  }),
  onOff({
    id: "command:setting.clipboard", title: "Keep clipboard history", icon: "copy", names: ["clipboard history"], here: isDesktop, loses: true, read: () => clipboardKeep.value !== null,
    at: { section: "privacy", row: "clipboard-keep" }, stored: { core: CLIP_KEEP_KEY }, about: "Keeps your last copies on this computer. Turning it off clears them and what is copied now.",
    on: () => clipboardKeep.value?.keep !== false, turn: setKeepClipboard, off: { label: "Off, and clear what is kept", said: "Off. The history is cleared" },
  }),
  // ------------------------------------------------------------ start and the launcher
  {
    id: "command:setting.start-page", title: "Start page", icon: "sun", names: ["when mini opens", "open mini on"],
    at: { section: "general", row: "start-page" }, stored: { core: "general.startPage" }, about: "What Mini shows when it opens.",
    value: () => { const v = core<unknown>(START, "restore"); return !read() ? null : startChoices().some((o) => o.value === v) ? String(v) : "restore"; },
    options: startChoices,
    set: (v) => keepCore(START, v),
    locked: () => core<unknown>("general.startPageLocked", false) === true,
  },
  onOff({
    id: "command:setting.reopen", title: "Reopen windows and tabs", icon: "window", names: ["reopen tabs", "restore tabs"], read,
    at: { section: "general", row: "reopen-windows" }, stored: { core: REOPEN }, about: "Brings back what was open when you last closed Mini.",
    on: () => core<unknown>(REOPEN, true) !== false, turn: (on) => keepCore(REOPEN, on),
  }),
  background({
    id: "command:setting.login", title: "Start Mini at login", icon: "laptop", names: ["open at login", "start at login"],
    at: { section: "general", row: "login-start" }, about: "Mini starts when you sign in to this computer.",
  }, LOGIN_KEY, loginView),
  background({
    id: "command:setting.keep-running", title: "Keep Mini running", icon: "laptop", names: ["run in the background", "keep running in the background"],
    at: { section: "general", row: "keep-running" }, about: "Mini keeps working when its last window is closed.",
  }, KEEP_KEY, keepView),
  onOff({
    id: "command:setting.pick-up", title: "Pick up again", icon: "history", names: ["recent things in the command bar"], loses: true,
    at: { section: "general", row: "launcher-pick-up" }, stored: { device: OPENED_OFF_KEY }, about: "Before you type, the command bar shows the last few things you opened from it. Turning it off empties the list.",
    on: () => openedOn.value, turn: keepOpened, off: { label: "Off, and empty the list", said: "Off. The list is empty" },
  }),
  onOff({
    id: "command:setting.next-up", title: "Show what is next", icon: "clock", names: ["next event in the command bar", "missed reminders"],
    at: { section: "general", row: "launcher-next-up" }, stored: { device: NEXT_UP_OFF_KEY }, about: "Before you type, the command bar shows an event that is about to start, or a reminder you have not answered.",
    on: () => nextUpOn.value, turn: showNextUp,
  }),
];

/** Those that have a row in Settings on this kind of computer. */
export const SETTINGS: readonly SettingEntry[] = ALL.filter((e) => rowHere(e.at.section, e.at.row));
