// Commands the shell can run by name: the native window's menu bar and shortcuts (`window.__MINI_SHELL__.command(name)`,
// evaluated by mini-desktop) and the palette. One list, so a command added here reaches both.
import { toggleSidebar } from "./TopBand";
import { startVoice, voiceAvailable } from "./voice/start";
import { paletteOpen, toggleAgentPanel } from "../state/store";

export const COMMANDS: Record<string, () => void> = {
  toggleSidebar,
  toggleAgent: toggleAgentPanel,
  openPalette: () => { paletteOpen.value = true; },
  /** Start a voice session (or open Voice; a toast says so when it is not installed). */
  voice: () => startVoice("native"),
};

/** Commands the palette lists (title, keywords), when they can work now. */
export const PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  { name: "voice", title: "Start voice", sub: "Talk to Mini", keywords: ["voice", "talk", "speak", "dictate", "microphone", "listen"], icon: "mic", available: voiceAvailable },
];

/** Run a command by name. Returns false for a name that is not one. */
export function runCommand(name: string): boolean {
  const run = Object.prototype.hasOwnProperty.call(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (run) run();
  return Boolean(run);
}
