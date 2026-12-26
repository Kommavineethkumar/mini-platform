// Moving between the apps you have open, by key and from the command bar (state/openApps.ts; docs/design/open-apps.md). Back to
// the last app is Ctrl+` (Settings › Shortcuts can move it); the next and the previous one in the sidebar's order have no key of
// their own but can be given one. Listed only while there is another open app to go to. "Go to something open" is the launcher on
// the list of every open view (palette/openNow.ts); its key is on the Hyper layer, and any other can be given to it: every plain
// chord that would suit it belongs to an app. Spread into frame/commands.ts.
import { canSwitch, goToLastApp, openRows, stepOpenApp } from "../state/openApps";
import { lastApp } from "../state/openAppsModel";
import { canPair, keepPair, pairOnScreen, pairWith } from "../state/appPairs";
import { GO_TO_OPEN, LAST_APP, NEXT_APP, PREV_APP, SWITCH_APPS, TRAIL_BACK, TRAIL_FORWARD } from "../state/shortcutsModel";
import { layout, openWorkspaceSearch, paletteOpen, peerWindows, toast } from "../state/store";
import { closeSwitcher, openSwitcher, switcherKey } from "../state/switcher";
import { backWords, canGoBack, canGoForward, forwardWords, goBack, goForward } from "../state/trail";
import { focusFrontView } from "./focusReturn";

/** What "Go to something open" types in the launcher, which a person may type too (palette/openNow.ts reads it). */
export const GO_TO_WORDS = "go to ";

const run = (go: () => boolean) => () => { paletteOpen.value = false; go(); };
/** From the command bar it comes up once the bar has gone and given the keyboard back, so Escape returns to where the person was. */
const later = (go: () => void) => () => { if (paletteOpen.peek()) { paletteOpen.value = false; setTimeout(go, 0); } else go(); };
const walk = (go: () => boolean) => () => { paletteOpen.value = false; closeSwitcher(); if (go()) focusFrontView(); };

/** Keep the two apps on screen as a pair that opens in one press. */
export const KEEP_PAIR = "pairs.keep";
const unkeptPair = () => { const p = pairOnScreen.value; return p && !pairWith(p.left.appId, p.right.appId) ? p : null; };
function keepShown(): void {
  paletteOpen.value = false;
  const p = unkeptPair();
  const s = p && keepPair(p.left, p.right, p.share);
  if (s) toast(`${s.name} is kept as a pair.`, { icon: "check" });
}

const others = (): number => openRows.value.filter((r) => !r.front).length;

export const OPEN_APPS_COMMANDS: Record<string, () => void> = {
  [LAST_APP]: run(goToLastApp),
  [NEXT_APP]: run(() => stepOpenApp(1)),
  [PREV_APP]: run(() => stepOpenApp(-1)),
  [GO_TO_OPEN]: () => openWorkspaceSearch(GO_TO_WORDS),
  [SWITCH_APPS]: later(switcherKey),
  [TRAIL_BACK]: walk(goBack),
  [TRAIL_FORWARD]: walk(goForward),
  "pairs.choose": later(() => { openSwitcher(); }),
  [KEEP_PAIR]: keepShown,
};

/** The app "Back to the last app" goes to, by name. */
const lastName = (): string => {
  const rows = openRows.value;
  const id = lastApp(rows, rows.find((r) => r.front)?.appId);
  return rows.find((r) => r.appId === id)?.name ?? "";
};

const words = ["switch app", "open apps", "last app", "previous app", "go back", "alt tab", "recent"];
export const OPEN_APPS_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  { name: LAST_APP, title: "Back to the last app", get sub() { return lastName(); }, keywords: words, icon: "history", available: () => canSwitch.value },
  { name: SWITCH_APPS, title: "Switch apps", sub: "Every open app with a picture, and your pairs", keywords: [...words, "switcher", "app switcher", "overview", "previews", "pairs", "mission control"], icon: "layers", available: () => canSwitch.value },
  { name: TRAIL_BACK, title: "Back to where you were", get sub() { return backWords.value; }, keywords: ["back", "previous", "history", "where was I", "return"], icon: "left", available: () => canGoBack.value },
  { name: TRAIL_FORWARD, title: "Forward again", get sub() { return forwardWords.value; }, keywords: ["forward", "next", "history"], icon: "right", available: () => canGoForward.value },
  { name: "pairs.choose", title: "Open two apps side by side…", sub: "Choose both, and how wide each is", keywords: ["split", "split view", "side by side", "pair", "two apps", "beside", "compare"], icon: "beside", available: () => canPair.value },
  { name: KEEP_PAIR, title: "Keep these two apps as a pair", sub: "Opens both in one press", keywords: ["save pair", "pair", "split", "side by side", "keep"], icon: "pin", available: () => !!unkeptPair() },
  // Handled by the palette itself when it is open: it puts the words in its field and lists what is open.
  { name: GO_TO_OPEN, title: "Go to something open…", sub: "Every open view, the one used last first", keywords: [...words, "go to", "switch", "open views", "switcher"], icon: "layers", available: () => canSwitch.value || layout.value.items.length > 1 || peerWindows.value.length > 0 },
  // With two apps open these are the row above again.
  { name: NEXT_APP, title: "Next open app", sub: "In the sidebar's order", keywords: words, icon: "right", available: () => canSwitch.value && others() > 1 },
  { name: PREV_APP, title: "Previous open app", sub: "In the sidebar's order", keywords: words, icon: "left", available: () => canSwitch.value && others() > 1 },
];
