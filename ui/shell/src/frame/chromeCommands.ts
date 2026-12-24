// Chrome on demand in the palette (labs.chromeond, state/chromeOnDemand.ts). Spread into frame/commands.ts. Listed only while the
// lab is on; run by name while it is off (a stale menu or shortcut), each does nothing.
import { labChromeOnDemand } from "../state/labSignals";
import { bandSettled, bringBandBack, chromePrefs } from "../state/chromeOnDemand";
import { afterFor, SETTLE_CHOICES, settleLabel, type SettleAfter } from "../state/chromeOnDemandModel";
import { focused, paletteOpen } from "../state/store";
import { choosePace } from "./ChromeMenu";

export const CHROME_BACK = "chromeond.back";
const paceName = (a: SettleAfter) => `chromeond.after${a}`;

const gated = (run: () => void) => () => { if (!labChromeOnDemand.peek()) return; paletteOpen.value = false; run(); };
const pace = (a: SettleAfter) => gated(() => { const f = focused.peek(); if (f) choosePace(f, a); });

export const CHROME_COMMANDS: Record<string, () => void> = {
  [CHROME_BACK]: gated(() => bringBandBack("command")),
  ...Object.fromEntries(SETTLE_CHOICES.map((a) => [paceName(a), pace(a)])),
};

const WORDS = ["band", "band steps aside", "top bar", "chrome", "hide the top bar", "steps aside", "seam", "compact", "distraction free", "labs"];

export const CHROME_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: CHROME_BACK, title: "Show the top bar", sub: "Bring the top bar back (also F6, the grip, or the pointer at the top edge)", keywords: [...WORDS, "show", "back", "bring back"], icon: "window", available: () => labChromeOnDemand.value && bandSettled.value },
  ...SETTLE_CHOICES.map((a) => ({
    name: paceName(a),
    title: a === 0 ? "Keep the top bar in this pane" : `Hide the top bar in this pane: ${settleLabel(a).toLowerCase()}`,
    sub: a === 0 ? "Never hide it while this pane has focus" : "Of typing or reading here; the window's buttons stay in a corner tab",
    keywords: [...WORDS, "this pane", "pace", a === 0 ? "never" : settleLabel(a).toLowerCase()],
    icon: "window",
    available: () => labChromeOnDemand.value && !!focused.value && afterFor(chromePrefs.value, focused.value.id) !== a,
  })),
];
