// Settings › Menu bar (flow VOI-13): what the menu bar popover (the tray on Windows and Linux) shows besides requests and running
// activities: widgets, quick actions, and which apps' activities and status items appear. The popover's "Customize…" opens this
// section in the main window. The controls are the ones the Customize dialog had (frame/MenubarCustomize.tsx); changes apply at once.
import { Button, Kbd } from "@mini/kit";
import { onLinux } from "../../state/desktopWords";
import { MenubarCustomizeBody, MenubarReset } from "../../frame/MenubarCustomize";
import "../../frame/topbarActions.css";
import "../../frame/menubarCustomize.css";
import { menubarKey } from "../../state/menubarKey";
import { isDesktop } from "../../state/popWindows";
import { shortcutOs } from "../../state/shortcuts";
import { chordKeys, MENUBAR_COMMAND, spokenChord } from "../../state/shortcutsModel";
import type { PageProps } from "../common/shell";
import { SectionHead, Setting, SettingGroup } from "./SettingsUi";

/** The key that opens the window from any app, what the system made of it, and the way to change it (Settings › Shortcuts). */
function KeyRow({ navigate }: Pick<PageProps, "navigate">) {
  const { chord, state, reason } = menubarKey.value;
  const sub = !chord ? "No key opens it now." : state === "refused" ? `It works only inside Mini.${reason ? ` ${reason}` : ""}` : "Press it again to close the window.";
  return (
    <Setting id="menubar-key" title="Open it from any app" sub={sub}
      control={
        <span class="mbc-key">
          {chord && <span role="img" aria-label={spokenChord(chord, shortcutOs)}>{chordKeys(chord, shortcutOs).map((k) => <Kbd key={k}>{k}</Kbd>)}</span>}
          <Button size="sm" onClick={() => navigate("settings", { section: "shortcuts", row: `key.${MENUBAR_COMMAND}` })}>{chord ? "Change" : "Set a key"}</Button>
        </span>
      } />
  );
}

export function MenuBarSettings({ navigate }: PageProps) {
  return (
    <>
      <SectionHead title={onLinux("System tray", "Menu bar")} sub={onLinux("The panel under Mini's tray icon shows its box, what waits for you, what is running, your recent chats, and what you choose below. The actions are in its control panel too.", "The window shows its box, what waits for you, what is running, your recent chats, and what you choose below. The actions are in its control panel too. The notch island shows the same activities.")} right={<MenubarReset />} />
      {isDesktop() && <SettingGroup id="menubar-open"><KeyRow navigate={navigate} /></SettingGroup>}
      <SettingGroup id="menubar">
        <div class="mbc-page"><MenubarCustomizeBody /></div>
      </SettingGroup>
    </>
  );
}
