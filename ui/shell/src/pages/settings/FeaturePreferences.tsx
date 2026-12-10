// Ordinary preferences that previously lived under Labs. Use the section's snapshot on first load and follow
// the shell's live values after boot, including changes in another window. Saving preserves the old stored keys.
import { useRef, useState } from "preact/hooks";
import { Toggle } from "@mini/kit";
import { FEATURE_SWITCHES, coreSwitchValue, labRowId, setLab, type FeatureSection, type Lab, type LabId } from "../../state/labs";
import { humanError } from "../common/errors";
import type { PageProps } from "../common/shell";
import type { useCoreSettings } from "./core";
import { Setting, SettingGroup } from "./SettingsUi";

const headings: Record<FeatureSection, string> = {
  general: "Tabs, commands and messages",
  appearance: "Adjusting the interface",
  privacy: "Permissions and stored data",
  notifications: "Notices inside Mini",
};

interface Props {
  section: FeatureSection;
  settings: ReturnType<typeof useCoreSettings>;
  toast: PageProps["toast"];
}

export function FeaturePreferences({ section, settings, toast }: Props) {
  const saving = useRef(false);
  const [failure, setFailure] = useState<{ id: LabId; text: string } | null>(null);
  const save = async (feature: Lab, on: boolean) => {
    if (saving.current) return;
    saving.current = true;
    setFailure(null);
    try {
      await setLab(feature, on, settings.save);
      toast(`${feature.name} is ${on ? "on" : "off"}.`);
    } catch (error) {
      setFailure({ id: feature.id, text: humanError(error) });
      await settings.reload();
    } finally {
      saving.current = false;
    }
  };

  return (
    <SettingGroup title={headings[section]}>
      {FEATURE_SWITCHES.filter((f) => f.section === section).map((feature) => {
        const value = coreSwitchValue(feature, settings.data);
        const detail = value === undefined
          ? settings.error ? "Mini could not read this setting." : "Reading this setting…"
          : feature.sentence;
        return (
          <Setting key={feature.id} id={labRowId(feature.id)} title={feature.name}
            sub={<>{detail}{failure?.id === feature.id && <div role="alert">{failure.text}</div>}</>}
            control={value !== undefined && <Toggle label={feature.name} on={value} onChange={(next) => void save(feature, next)} />} />
        );
      })}
    </SettingGroup>
  );
}
