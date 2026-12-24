// Moving between the apps you have open, by key and from the command bar (state/openApps.ts; docs/design/open-apps.md). Back to
// the last app is Ctrl+` (Settings › Shortcuts can move it); the next and the previous one in the sidebar's order have no key of
// their own but can be given one. Listed only while there is another open app to go to. "Go to something open" is the launcher on
// the list of every open view (palette/openNow.ts); its key is on the Hyper layer, and any other can be given to it: every plain
// chord that would suit it belongs to an app. Spread into frame/commands.ts.
import { canSwitch, goToLastApp, openRows, stepOpenApp } from "../state/openApps";
import { lastApp } from "../state/openAppsModel";
import { GO_TO_OPEN, LAST_APP, NEXT_APP, PREV_APP } from "../state/shortcutsModel";
import { layout, openWorkspaceSearch, paletteOpen, peerWindows } from "../state/store";

/** What "Go to something open" types in the launcher, which a person may type too (palette/openNow.ts reads it). */
export const GO_TO_WORDS = "go to ";

const run = (go: () => boolean) => () => { paletteOpen.value = false; go(); };
const others = (): number => openRows.value.filter((r) => !r.front).length;

export const OPEN_APPS_COMMANDS: Record<string, () => void> = {
  [LAST_APP]: run(goToLastApp),
  [NEXT_APP]: run(() => stepOpenApp(1)),
  [PREV_APP]: run(() => stepOpenApp(-1)),
  [GO_TO_OPEN]: () => openWorkspaceSearch(GO_TO_WORDS),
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
  // Handled by the palette itself when it is open: it puts the words in its field and lists what is open.
  { name: GO_TO_OPEN, title: "Go to something open…", sub: "Every open view, the one used last first", keywords: [...words, "go to", "switch", "open views", "switcher"], icon: "layers", available: () => canSwitch.value || layout.value.items.length > 1 || peerWindows.value.length > 0 },
  // With two apps open these are the row above again.
  { name: NEXT_APP, title: "Next open app", sub: "In the sidebar's order", keywords: words, icon: "right", available: () => canSwitch.value && others() > 1 },
  { name: PREV_APP, title: "Previous open app", sub: "In the sidebar's order", keywords: words, icon: "left", available: () => canSwitch.value && others() > 1 },
];
