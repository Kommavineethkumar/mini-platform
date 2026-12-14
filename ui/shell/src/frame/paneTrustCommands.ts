// Round two hundred and seventy-seven: the pane's Trust ledger sheet from the command bar (labs.touch, What it can touch). Spread
// into frame/commands.ts. Round two hundred and seventy-four found the sheet had no command-bar entry of its own: it opened only
// from the pane's View options, the leash beads and links to a line. This offers the same sheet for the focused pane, on exactly
// the terms the View options menu offers its row (`paneTrustOffered`: a split pane open, an installed app, and a line the headers
// already read that the sheet would list), so the bar never offers an empty sheet. It reads only what the shell already holds,
// listed only while the lab is on; run by name while it is off (a stale menu or shortcut), it does nothing. It only opens: nothing
// is struck, restored, granted or widened.
import { labTouch } from "../state/labSignals";
import { CORE } from "../state/layout";
import { apps, focused, paletteOpen } from "../state/store";
import { openPaneTrust, paneSplit, paneTrustLines, paneTrustOffered } from "./PaneTouch";

export const PANE_TRUST_OPEN = "touch.paneTrust";

/** The app of the focused pane whose Trust ledger sheet the pane's View options would offer, or undefined (the lab off, Mini's own
 *  page, no split, an app that is not installed, or no line the sheet would list). */
export function paneTrustTarget(): string | undefined {
  if (!labTouch.value) return undefined;
  const it = focused.value;
  if (!it || it.appId === CORE || !paneSplit(it)) return undefined;
  const a = apps.value.find((x) => x.id === it.appId);
  if (!a || !paneTrustOffered(paneTrustLines.value, a.id, a.manifest.actions ?? [])) return undefined;
  return a.id;
}

export const PANE_TRUST_COMMANDS: Record<string, () => void> = {
  [PANE_TRUST_OPEN]: () => {
    if (!labTouch.peek()) return;
    const app = paneTrustTarget();
    if (!app) return;
    paletteOpen.value = false;
    openPaneTrust(app);
  },
};

export const PANE_TRUST_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  {
    name: PANE_TRUST_OPEN, title: "Open the Trust ledger for this pane", sub: "The lasting yeses that reach the app in the focused pane, over that pane",
    keywords: ["trust", "trust ledger", "ledger", "lasting yes", "yeses", "strike a yes", "this pane", "pane", "what it can touch", "access", "permissions"],
    icon: "list", available: () => !!paneTrustTarget(),
  },
];
