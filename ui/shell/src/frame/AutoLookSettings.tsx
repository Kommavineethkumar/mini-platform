// Settings › Appearance › Auto rules (docs/design/quick-style/DESIGN.md, "Auto rules"): the fuller version of the Look panel's
// "Auto" section, with rows Settings search jumps to (`auto-look`, `auto-rules`) and Move up/down for the precedence.
import { Segmented, formatShortcut } from "@mini/kit";
import { Setting, SettingGroup } from "../pages/settings/SettingsUi";
import { autoPref, setAutoEnabled } from "../state/autoLook";
import { AutoState, RuleList } from "./AutoLook";

export function AutoLookSettings() {
  return (
    <SettingGroup title="Auto rules">
      <Setting id="auto-look" title="Switch the Look automatically" sub={<AutoState idPrefix="set-auto" />}
        help={`Rules switch the theme or a Look by the time of day, the displays attached or the window's width. The first rule that applies wins. A change you make yourself pauses Auto until the next rule takes over. Display rules are best effort: Mini can only tell one display from several, and some systems do not report it at all. Also in the Look panel (${formatShortcut("Mod+Shift+L")}).`}
        control={<Segmented<"on" | "off"> kind="choice" label="Switch the Look automatically" value={autoPref.value.enabled ? "on" : "off"} onChange={(v) => setAutoEnabled(v === "on")} items={[{ value: "on", label: "On" }, { value: "off", label: "Off" }]} />} />
      <div class="set-row al-set-rules" data-setting="auto-rules">
        <RuleList idPrefix="set-auto" reorder />
      </div>
    </SettingGroup>
  );
}
