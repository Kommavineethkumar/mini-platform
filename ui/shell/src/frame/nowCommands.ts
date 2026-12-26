// "Right now" in the command bar (frame/NowBar.tsx). Commands, so a person can give each a key of their own in Settings.
import { lockedNow } from "../state/audience";
import { labQuiet } from "../state/labSignals";
import { openNow } from "../state/now";
import { isRuntimeWindow, paletteOpen } from "../state/store";

const go = (run: () => void) => (): void => { paletteOpen.value = false; run(); };
const available = (): boolean => !isRuntimeWindow && !lockedNow.value;

export const NOW_COMMANDS: Record<string, () => void> = { "now.open": go(() => openNow()), "now.choose": go(() => openNow({ choose: true })), "now.quiet": go(() => { if (labQuiet.peek()) openNow({ quiet: true }); }) };
export const NOW_PALETTE_COMMANDS = [
  { name: "now.open", title: "Right now", sub: "What is running, what needs you and what comes up next, in every app", keywords: ["now", "status", "running", "active", "activity", "timers", "downloads", "calls", "agents", "progress", "in progress", "what is happening", "next event", "coming up", "status centre", "status center"], icon: "pulse", available },
  { name: "now.choose", title: "Choose what the top bar shows", sub: "Which running things show in the bar, and in what order", keywords: ["top bar", "topbar", "customise", "customize", "status", "order", "reorder", "hide", "show", "bar"], icon: "sliders", available },
  { name: "now.quiet", title: "Quiet time…", sub: "Choose how long, and which apps still come through", keywords: ["quiet", "do not disturb", "dnd", "mute", "silence", "notices", "until tomorrow", "until the meeting ends", "come through", "allow"], icon: "moon", available: () => available() && labQuiet.value },
];
