// Commands the shell can run by name: the native window's menu bar and shortcuts (`window.__MINI_SHELL__.command(name)`,
// evaluated by mini-desktop) and the palette. One list, so a command added here reaches both.
import { toggleSidebar } from "./TopBand";
import { startVoice, voiceAvailable } from "./voice/start";
import { paletteOpen, toggleAgentPanel } from "../state/store";
import { launcherApps, openLauncher } from "../state/launcher";
import { apps } from "../state/store";
import { layoutMode, setLayoutMode } from "../state/layoutMode";
import { LAYOUT_MODES, surfaceAppFor, type LayoutMode } from "../state/layoutModeModel";

const modeCommand = (m: LayoutMode) => `layout.${m}`;

export const COMMANDS: Record<string, () => void> = {
  toggleSidebar,
  toggleAgent: toggleAgentPanel,
  openPalette: () => { paletteOpen.value = true; },
  /** The "All apps" launcher (⇧⌘A). */
  openLauncher,
  /** Start a voice session (or open Voice; a toast says so when it is not installed). */
  voice: () => startVoice("native"),
  // Single-surface layout modes (X8): `layout.shell`, `layout.browser`, `layout.harness`, `layout.ide`, `layout.terminal`.
  ...Object.fromEntries(LAYOUT_MODES.map((m) => [modeCommand(m.id), () => setLayoutMode(m.id)])),
};

/** Commands the palette lists (title, keywords), when they can work now. */
export const PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  // Handled by the palette itself (it switches to the Apps scope and stays open), not a window command.
  { name: "openApps", title: "Open app…", sub: "Every installed app, with search", keywords: ["apps", "app", "launch", "open", "launcher", "all apps", "application", "switch"], icon: "grid", available: () => launcherApps.value.length > 0 },
  { name: "voice", title: "Start voice", sub: "Talk to Mini", keywords: ["voice", "talk", "speak", "dictate", "microphone", "listen"], icon: "mic", available: voiceAvailable },
  ...LAYOUT_MODES.map((m) => ({
    name: modeCommand(m.id),
    title: m.id === "shell" ? "Show the full workspace" : `Switch to ${m.label} mode`,
    sub: m.hint,
    keywords: ["layout", "mode", "focus", "single surface", "distraction free", m.id, m.label.toLowerCase(), ...(m.id === "shell" ? ["workspace", "exit", "sidebar", "panes"] : [])],
    icon: m.icon,
    available: () => layoutMode.value !== m.id && (m.id === "shell" || !!surfaceAppFor(m.id, apps.value)),
  })),
];

/** Run a command by name. Returns false for a name that is not one. */
export function runCommand(name: string): boolean {
  const run = Object.prototype.hasOwnProperty.call(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (run) run();
  return Boolean(run);
}
