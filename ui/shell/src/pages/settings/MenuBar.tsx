// Settings › Menu bar (flow VOI-13): what the menu bar popover (the tray on Windows and Linux) shows besides requests and running
// activities: widgets, quick actions, and which apps' activities and status items appear. The popover's "Customize…" opens this
// section in the main window. The controls are the ones the Customize dialog had (frame/MenubarCustomize.tsx); changes apply at once.
import { MenubarCustomizeBody, MenubarReset } from "../../frame/MenubarCustomize";
import "../../frame/topbarActions.css";
import "../../frame/menubarCustomize.css";
import { SectionHead, SettingGroup } from "./SettingsUi";

export function MenuBarSettings() {
  return (
    <>
      <SectionHead title="Menu bar" sub="The window shows its box, what waits for you, what is running, your recent chats, and what you choose below. The actions are in its control panel too. The notch island shows the same activities." right={<MenubarReset />} />
      <SettingGroup id="menubar">
        <div class="mbc-page"><MenubarCustomizeBody /></div>
      </SettingGroup>
    </>
  );
}
