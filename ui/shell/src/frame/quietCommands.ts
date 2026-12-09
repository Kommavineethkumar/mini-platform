// Quiet hour in the palette (labs.quiet, state/labs.ts). Spread into frame/commands.ts. Listed only while the lab is on; run by
// name while it is off (a stale menu or shortcut), it does nothing.
import { labQuiet } from "../state/labs";
import { endQuiet, quietAccount, quietRun, showQuietAccount, startQuiet } from "../state/quietHour";
import { paletteOpen } from "../state/store";

export const QUIET_START = "quiet.start";
export const QUIET_END = "quiet.end";
export const QUIET_ACCOUNT = "quiet.account";

export const QUIET_COMMANDS: Record<string, () => void> = {
  [QUIET_START]: () => { if (!labQuiet.peek()) return; paletteOpen.value = false; void startQuiet(); },
  [QUIET_END]: () => { if (!labQuiet.peek()) return; paletteOpen.value = false; void endQuiet("you"); },
  [QUIET_ACCOUNT]: () => { if (!labQuiet.peek()) return; paletteOpen.value = false; showQuietAccount(); },
};

const WORDS = ["quiet", "quiet hour", "focus", "do not disturb", "dnd", "hold", "notices", "notifications", "mute", "silence", "labs"];

export const QUIET_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: QUIET_START, title: "Start a quiet hour", sub: "Do Not Disturb for an hour; Mini holds notices and requests that can wait, then tells you what it held", keywords: [...WORDS, "start", "begin"], icon: "clock", available: () => labQuiet.value && !quietRun.value },
  { name: QUIET_END, title: "End the quiet hour now", sub: "Stop holding things back and see what was held, from whom, and what came through", keywords: [...WORDS, "end", "stop", "back"], icon: "clock", available: () => labQuiet.value && !!quietRun.value },
  { name: QUIET_ACCOUNT, title: "What the last quiet hour held", sub: "The account of the last quiet hour: what was held, from whom, and what came through and why", keywords: [...WORDS, "account", "digest", "what did i miss", "missed", "summary"], icon: "history", available: () => labQuiet.value && !quietRun.value && !!quietAccount.value },
];
