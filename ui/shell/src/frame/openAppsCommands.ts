// Moving between the apps you have open, by key and from the command bar (state/openApps.ts; docs/design/open-apps.md). Back to
// the last app is Ctrl+` (Settings › Shortcuts can move it); the next and the previous one in the sidebar's order have no key of
// their own but can be given one. Listed only while there is another open app to go to. Spread into frame/commands.ts.
import { canSwitch, goToLastApp, openRows, stepOpenApp } from "../state/openApps";
import { lastApp } from "../state/openAppsModel";
import { LAST_APP, NEXT_APP, PREV_APP } from "../state/shortcutsModel";
import { paletteOpen } from "../state/store";

const run = (go: () => boolean) => () => { paletteOpen.value = false; go(); };
const others = (): number => openRows.value.filter((r) => !r.front).length;

export const OPEN_APPS_COMMANDS: Record<string, () => void> = {
  [LAST_APP]: run(goToLastApp),
  [NEXT_APP]: run(() => stepOpenApp(1)),
  [PREV_APP]: run(() => stepOpenApp(-1)),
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
  // With two apps open these are the row above again.
  { name: NEXT_APP, title: "Next open app", sub: "In the sidebar's order", keywords: words, icon: "right", available: () => canSwitch.value && others() > 1 },
  { name: PREV_APP, title: "Previous open app", sub: "In the sidebar's order", keywords: words, icon: "left", available: () => canSwitch.value && others() > 1 },
];
